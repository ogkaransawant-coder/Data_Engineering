import path from 'node:path';
import { PartitionedTopicBroker } from '../queue/broker.js';
import { LocalBrokerAdapter } from '../queue/adapters.js';
import { StreamingConsumer } from '../queue/consumer.js';
import { SchemaRegistry } from '../schema/registry.js';
import { DeviceMetadataCatalog } from './enrichment.js';
import { DataQualityValidator } from './quality.js';
import { TelemetryTransformer } from './transformer.js';
import { SQLiteWarehouseSink } from '../sink/sqliteWarehouse.js';
import { JsonlLakehouseSink } from '../sink/lakehouseSink.js';
import { MicroBatchSink } from '../sink/microBatchSink.js';
import { PipelineMonitor } from '../monitoring/metricsAndAlerts.js';

/**
 * Coordinates the complete streaming ingestion pipeline:
 * Queue Adapter -> StreamingConsumer -> TelemetryTransformer (SchemaRegistry + Quality + Enrichment)
 * -> MicroBatchSink (SQLite Warehouse + Partitioned Lakehouse + DLQ + Offset Commits) -> Monitor.
 */
export class IngestionPipeline {
  /**
   * @param {object} config
   * @param {object} [overrides]
   */
  constructor(config, overrides = {}) {
    this.config = config;
    const baseDir = overrides.baseDir ?? process.cwd();

    const warehousePath =
      overrides.warehouseDbPath ??
      path.resolve(baseDir, config.sink.warehouseDbPath);
    const lakehouseDir =
      overrides.lakehouseDir ??
      path.resolve(baseDir, config.sink.lakehouseDir);
    const brokerDir =
      overrides.brokerDataDir ??
      path.resolve(baseDir, config.sink.brokerDataDir);
    const baselineSchemaPath = path.resolve(
      baseDir,
      config.schema.baselineSchemaPath
    );

    this.warehouse = overrides.warehouse ?? new SQLiteWarehouseSink(warehousePath);
    this.lakehouse = overrides.lakehouse ?? new JsonlLakehouseSink(lakehouseDir);
    this.broker =
      overrides.broker ??
      new PartitionedTopicBroker({
        dataDir: brokerDir,
        defaultPartitions: config.pipeline.partitions,
      });

    this.broker.ensureTopic(config.pipeline.topic, config.pipeline.partitions);
    this.broker.ensureTopic(config.pipeline.dlqTopic, 1);

    this.adapter =
      overrides.adapter ??
      new LocalBrokerAdapter({
        broker: this.broker,
        topic: config.pipeline.topic,
        consumerGroup: config.pipeline.consumerGroup,
      });

    this.monitor =
      overrides.monitor ??
      new PipelineMonitor({
        warehouse: this.warehouse,
        dlqRateAlertThreshold: config.monitoring.dlqRateAlertThreshold,
        minEventsForRateAlert: config.monitoring.minEventsForRateAlert,
        logAlertsToConsole: overrides.logAlertsToConsole ?? true,
      });

    this.schemaRegistry = new SchemaRegistry({
      compatibilityMode: config.schema.compatibilityMode,
      autoEvolveAdditiveFields: config.schema.autoEvolveAdditiveFields,
      store: this.warehouse,
    });
    this.schemaRegistry.hydrateFromStore(config.schema.subject);
    if (!this.schemaRegistry.getLatest(config.schema.subject)) {
      this.schemaRegistry.loadBaselineFromFile(baselineSchemaPath);
    }
    this.schemaRegistry.on('schemaRegistered', (evt) => {
      this.monitor.recordSchemaEvolution(evt);
    });

    this.deviceCatalog = new DeviceMetadataCatalog();
    this.warehouse.seedDevices(this.deviceCatalog.listAll());

    this.qualityValidator = new DataQualityValidator(config.quality);
    this.transformer = new TelemetryTransformer({
      subject: config.schema.subject,
      schemaRegistry: this.schemaRegistry,
      qualityValidator: this.qualityValidator,
      deviceCatalog: this.deviceCatalog,
    });

    this.consumer = new StreamingConsumer({
      adapter: this.adapter,
      pollIntervalMs: config.pipeline.pollIntervalMs,
      maxPollRecords: config.pipeline.maxPollRecords,
    });

    this.microBatchSink = new MicroBatchSink({
      warehouse: this.warehouse,
      lakehouse: this.lakehouse,
      batchSize: config.sink.batchSize,
      flushIntervalMs: config.sink.flushIntervalMs,
      onCommitOffsets: (offsets) => this.consumer.commitOffsets(offsets),
      onPublishDlq: async (dlqItems) => {
        if (!this.adapter.publish) return;
        await this.adapter.publish(
          config.pipeline.dlqTopic,
          dlqItems.map((item) => ({
            key: item.streamRecord.key,
            value: {
              recordId: item.streamRecord.recordId,
              stage: item.stage,
              errorCode: item.errorCode,
              reason: item.reason,
              quarantinedAt: item.ingestedAt,
              rawPayload: item.rawPayload,
            },
          }))
        );
      },
      onBatchFlushed: (summary) => this.monitor.recordBatchCommitted(summary),
    });
  }

  async _handleBatch(records) {
    for (const rec of records) {
      const outcome = this.transformer.transform(rec);
      this.monitor.recordOutcome(outcome);
      await this.microBatchSink.add(outcome);
    }
  }

  async start() {
    this.microBatchSink.startTimer();
    await this.consumer.start((records) => this._handleBatch(records));
  }

  async drainAll() {
    const processed = await this.consumer.drain((records) => this._handleBatch(records));
    await this.microBatchSink.flush();
    return processed;
  }

  async stop() {
    await this.consumer.stop();
    await this.microBatchSink.close();
    this.warehouse.close();
  }

  getStatus() {
    return {
      pipeline: this.config.pipeline.name,
      monitor: this.monitor.getSnapshot(),
      schemas: this.schemaRegistry.listVersions(this.config.schema.subject),
      evolutionHistory: this.schemaRegistry.evolutionHistory,
      warehouse: this.warehouse.getSummary(),
      lakehouse: this.lakehouse.getManifestStats(),
    };
  }
}
