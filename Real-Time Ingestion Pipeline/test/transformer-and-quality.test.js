import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createStreamRecord } from '../src/queue/types.js';
import { SchemaRegistry } from '../src/schema/registry.js';
import { DeviceMetadataCatalog } from '../src/pipeline/enrichment.js';
import { DataQualityValidator } from '../src/pipeline/quality.js';
import { TelemetryTransformer } from '../src/pipeline/transformer.js';

const BASELINE_PATH = path.resolve(process.cwd(), 'schemas/iot_telemetry.v1.json');

function createTransformer() {
  const schemaRegistry = new SchemaRegistry({ compatibilityMode: 'BACKWARD' });
  schemaRegistry.loadBaselineFromFile(BASELINE_PATH);
  return new TelemetryTransformer({
    subject: 'iot-telemetry',
    schemaRegistry,
    qualityValidator: new DataQualityValidator(),
    deviceCatalog: new DeviceMetadataCatalog(),
  });
}

describe('TelemetryTransformer, Enrichment & Data Quality', () => {
  it('normalizes, enriches, and preserves evolved extra attributes', () => {
    const transformer = createTransformer();
    const nowMs = Date.parse('2026-12-11T05:00:05.000Z');
    const streamRecord = createStreamRecord({
      topic: 'iot.telemetry.raw',
      partition: 1,
      offset: 42,
      key: 'sensor-wh-01',
      timestampMs: nowMs - 150,
      rawValue: {
        event_id: 'evt-100',
        device_id: 'sensor-wh-01',
        ts: '2026-12-11T05:00:00.000Z',
        temp_c: '22.5',
        humidity: 50,
        vibration_g: 0.04,
      },
    });

    const result = transformer.transform(streamRecord, nowMs);
    assert.equal(result.ok, true);
    assert.equal(result.record.site_id, 'warehouse-us-east-1');
    assert.equal(result.record.region, 'us-east');
    assert.equal(result.record.temperature_c, 22.5);
    assert.equal(result.record.temperature_f, 72.5);
    assert.equal(result.record.schema_version, 2);
    assert.equal(result.record.processing_latency_ms, 150);
    assert.deepEqual(JSON.parse(result.record.extra_attributes_json), { vibration_g: 0.04 });
  });

  it('routes out-of-range temperatures, duplicates, and malformed JSON to failure outcomes', () => {
    const transformer = createTransformer();
    const nowMs = Date.parse('2026-12-11T05:00:05.000Z');

    const malformed = transformer.transform(
      createStreamRecord({ topic: 't', partition: 0, offset: 0, rawValue: '{bad' }),
      nowMs
    );
    assert.equal(malformed.ok, false);
    assert.equal(malformed.errorCode, 'INVALID_JSON');

    const outOfRange = transformer.transform(
      createStreamRecord({
        topic: 't',
        partition: 0,
        offset: 1,
        rawValue: {
          event_id: 'evt-spike',
          device_id: 'sensor-wh-01',
          ts: '2026-12-11T05:00:00Z',
          temp_c: 999.9,
        },
      }),
      nowMs
    );
    assert.equal(outOfRange.ok, false);
    assert.equal(outOfRange.errorCode, 'RANGE_BOUNDS_CHECK');

    const validFirst = transformer.transform(
      createStreamRecord({
        topic: 't',
        partition: 0,
        offset: 2,
        rawValue: {
          event_id: 'evt-dup',
          device_id: 'sensor-wh-01',
          ts: '2026-12-11T05:00:00Z',
          temp_c: 21.0,
        },
      }),
      nowMs
    );
    assert.equal(validFirst.ok, true);

    const dupSecond = transformer.transform(
      createStreamRecord({
        topic: 't',
        partition: 0,
        offset: 3,
        rawValue: {
          event_id: 'evt-dup',
          device_id: 'sensor-wh-01',
          ts: '2026-12-11T05:00:00Z',
          temp_c: 21.0,
        },
      }),
      nowMs
    );
    assert.equal(dupSecond.ok, false);
    assert.equal(dupSecond.errorCode, 'DUPLICATE_EVENT');
  });
});
