import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PartitionedTopicBroker } from '../src/queue/broker.js';
import { KafkaQueueAdapter, KinesisQueueAdapter } from '../src/queue/adapters.js';
import { IngestionPipeline } from '../src/pipeline/orchestrator.js';
import { DashboardServer } from '../src/monitoring/dashboardServer.js';
import { buildPhaseMessages } from '../src/simulator/iotProducer.js';

function loadConfig() {
  return JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'config/pipeline.config.json'), 'utf8')
  );
}

describe('End-to-End Streaming Pipeline & Queue Adapters', () => {
  it('normalizes Kafka and Kinesis envelopes into unified StreamRecords', async () => {
    const kafkaAdapter = new KafkaQueueAdapter({
      topic: 'iot.telemetry',
      consumerGroup: 'cg-1',
    });
    kafkaAdapter.enqueueKafkaMessage({
      topic: 'iot.telemetry',
      partition: 2,
      message: {
        offset: '15',
        key: Buffer.from('sensor-wh-01'),
        value: Buffer.from(JSON.stringify({ device_id: 'sensor-wh-01', temp_c: 21 })),
        headers: { firmware: Buffer.from('2.1.0') },
        timestamp: '1765429200000',
      },
    });
    const kafkaPolled = await kafkaAdapter.poll(10);
    assert.equal(kafkaPolled.length, 1);
    assert.equal(kafkaPolled[0].sourceType, 'kafka');
    assert.equal(kafkaPolled[0].partition, 2);
    assert.equal(kafkaPolled[0].offset, 15);
    assert.equal(kafkaPolled[0].headers.firmware, '2.1.0');

    const kinesisAdapter = new KinesisQueueAdapter({
      streamName: 'iot-stream',
      consumerGroup: 'cg-1',
    });
    kinesisAdapter.enqueueKinesisRecord({
      streamName: 'iot-stream',
      shardId: 'shardId-000000000000',
      record: {
        SequenceNumber: '4963001',
        PartitionKey: 'sensor-fab-01',
        Data: Buffer.from(JSON.stringify({ device_id: 'sensor-fab-01', temp_c: 20 })),
      },
    });
    const kinesisPolled = await kinesisAdapter.poll(10);
    assert.equal(kinesisPolled.length, 1);
    assert.equal(kinesisPolled[0].sourceType, 'kinesis');
    assert.equal(kinesisPolled[0].partition, 'shardId-000000000000');
  });

  it('persists broker offsets across restarts without reprocessing committed messages', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iot-broker-'));
    try {
      const broker1 = new PartitionedTopicBroker({ dataDir: tmpDir, defaultPartitions: 2 });
      broker1.produce('iot.raw', [
        { key: 'dev-a', value: { seq: 1 } },
        { key: 'dev-b', value: { seq: 2 } },
      ]);
      const batch1 = broker1.poll('iot.raw', 'grp-1', 10);
      assert.equal(batch1.length, 2);

      const offsets = {};
      for (const r of batch1) {
        offsets[r.partition] = Math.max(offsets[r.partition] ?? 0, r.offset + 1);
      }
      broker1.commitOffsets('iot.raw', 'grp-1', offsets);

      // Simulate restart with fresh broker instance
      const broker2 = new PartitionedTopicBroker({ dataDir: tmpDir, defaultPartitions: 2 });
      assert.equal(broker2.poll('iot.raw', 'grp-1', 10).length, 0);

      broker2.produce('iot.raw', [{ key: 'dev-a', value: { seq: 3 } }]);
      const batch2 = broker2.poll('iot.raw', 'grp-1', 10);
      assert.equal(batch2.length, 1);
      assert.equal(JSON.parse(batch2[0].rawValue).seq, 3);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('processes 4 firmware drift phases end-to-end into warehouse, lakehouse, DLQ, and alerts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iot-e2e-'));
    const config = loadConfig();
    const pipeline = new IngestionPipeline(config, {
      warehouseDbPath: path.join(tmpDir, 'warehouse.sqlite'),
      lakehouseDir: path.join(tmpDir, 'lakehouse'),
      brokerDataDir: path.join(tmpDir, 'broker'),
      logAlertsToConsole: false,
    });

    const server = new DashboardServer({ pipeline, port: 0 });

    const invokeEndpoint = (reqUrl) => {
      let statusCode = 0;
      let headers = {};
      let body = '';
      server.handleRequest(
        { url: reqUrl },
        {
          writeHead(code, hdrs) {
            statusCode = code;
            headers = hdrs;
          },
          end(chunk) {
            body += chunk ?? '';
          },
        }
      );
      return { statusCode, headers, body };
    };

    try {
      const now = Date.now();
      pipeline.broker.produce(config.pipeline.topic, buildPhaseMessages(1, 6, now - 30000));
      pipeline.broker.produce(config.pipeline.topic, buildPhaseMessages(2, 6, now - 20000));
      pipeline.broker.produce(config.pipeline.topic, buildPhaseMessages(3, 6, now - 10000));
      pipeline.broker.produce(config.pipeline.topic, buildPhaseMessages(4, 6, now));

      const processed = await pipeline.drainAll();
      assert.equal(processed, 24);

      const status = pipeline.getStatus();
      // Phase 4 emits exactly 4 failures (indices 0,1,2,3) and 2 valid events (indices 4,5)
      assert.equal(status.monitor.counters.eventsConsumed, 24);
      assert.equal(status.monitor.counters.eventsSucceeded, 20);
      assert.equal(status.monitor.counters.eventsQuarantined, 4);
      assert.equal(status.warehouse.counts.telemetry_count, 20);
      assert.equal(status.warehouse.counts.dlq_count, 4);
      assert.ok(status.schemas.length >= 3, 'Expected schema to evolve across phases 1->2->3');
      assert.ok(status.monitor.counters.coercedRecords >= 6);
      assert.ok(status.monitor.counters.unitConvertedRecords >= 6);
      assert.equal(status.lakehouse.totalRecords, 20);
      assert.ok(status.warehouse.counts.alert_count >= 5);

      const brokerMetrics = pipeline.broker.getTopicMetrics(
        config.pipeline.topic,
        config.pipeline.consumerGroup
      );
      assert.equal(brokerMetrics.totalLag, 0);

      // Verify observability HTTP endpoints
      const healthRes = invokeEndpoint('/health');
      assert.equal(healthRes.statusCode, 200);
      assert.equal(JSON.parse(healthRes.body).status, 'ok');

      const metricsRes = invokeEndpoint('/metrics');
      assert.equal(metricsRes.statusCode, 200);
      assert.match(metricsRes.body, /iot_pipeline_events_succeeded_total 20/);

      const snapRes = invokeEndpoint('/api/snapshot');
      assert.equal(snapRes.statusCode, 200);
      assert.equal(JSON.parse(snapRes.body).warehouse.counts.telemetry_count, 20);
    } finally {
      await pipeline.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
