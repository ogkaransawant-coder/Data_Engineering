export { PartitionedTopicBroker } from './queue/broker.js';
export {
  LocalBrokerAdapter,
  KafkaQueueAdapter,
  KinesisQueueAdapter,
} from './queue/adapters.js';
export { StreamingConsumer } from './queue/consumer.js';
export { createStreamRecord, routePartition } from './queue/types.js';

export { SchemaRegistry, computeSchemaFingerprint } from './schema/registry.js';
export { checkSchemaCompatibility, COMPATIBILITY_MODES } from './schema/compatibility.js';
export { detectSchemaDrift, tryCoerceValue } from './schema/driftDetector.js';

export { DeviceMetadataCatalog } from './pipeline/enrichment.js';
export { DataQualityValidator } from './pipeline/quality.js';
export { TelemetryTransformer } from './pipeline/transformer.js';
export { IngestionPipeline } from './pipeline/orchestrator.js';

export { SQLiteWarehouseSink } from './sink/sqliteWarehouse.js';
export { JsonlLakehouseSink } from './sink/lakehouseSink.js';
export { MicroBatchSink } from './sink/microBatchSink.js';

export { PipelineMonitor } from './monitoring/metricsAndAlerts.js';
export { DashboardServer } from './monitoring/dashboardServer.js';
export { buildPhaseMessages } from './simulator/iotProducer.js';
