import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { checkSchemaCompatibility } from '../src/schema/compatibility.js';
import { detectSchemaDrift } from '../src/schema/driftDetector.js';
import { SchemaRegistry } from '../src/schema/registry.js';

const BASELINE_PATH = path.resolve(process.cwd(), 'schemas/iot_telemetry.v1.json');

describe('Schema Compatibility & Drift Detection', () => {
  it('enforces BACKWARD, FORWARD, FULL, and NONE compatibility modes', () => {
    const v1 = {
      subject: 'iot-telemetry',
      requiredFields: ['device_id', 'temperature_c'],
      fields: {
        device_id: { type: 'string', required: true },
        temperature_c: { type: 'integer', required: true },
      },
    };

    const additiveOptional = {
      ...v1,
      fields: {
        ...v1.fields,
        temperature_c: { type: 'number', required: true },
        battery_pct: { type: 'number', required: false },
      },
    };

    const compatBackward = checkSchemaCompatibility(v1, additiveOptional, 'BACKWARD');
    assert.equal(compatBackward.compatible, true);

    const compatFull = checkSchemaCompatibility(v1, additiveOptional, 'FULL');
    assert.equal(compatFull.compatible, true);

    const additiveRequired = {
      ...v1,
      fields: {
        ...v1.fields,
        site_code: { type: 'string', required: true },
      },
    };

    const rejectBackward = checkSchemaCompatibility(v1, additiveRequired, 'BACKWARD');
    assert.equal(rejectBackward.compatible, false);
    assert.match(rejectBackward.breakingReasons[0], /Added required field 'site_code'/);

    const incompatibleType = {
      ...v1,
      fields: {
        ...v1.fields,
        temperature_c: { type: 'boolean', required: true },
      },
    };

    assert.equal(checkSchemaCompatibility(v1, incompatibleType, 'BACKWARD').compatible, false);
    assert.equal(checkSchemaCompatibility(v1, incompatibleType, 'NONE').compatible, true);
  });

  it('auto-evolves schema version on additive optional fields and preserves lineage', () => {
    const registry = new SchemaRegistry({ compatibilityMode: 'BACKWARD' });
    registry.loadBaselineFromFile(BASELINE_PATH);
    assert.equal(registry.getLatest('iot-telemetry').version, 1);

    const payload = {
      device_id: 'sensor-wh-01',
      ts: '2026-12-11T05:00:00Z',
      temp_c: '23.4',
      battery_pct: 88.5,
      diagnostics: { rssi: -63 },
      firmware_version: '2.1.0',
    };

    const drift = detectSchemaDrift(payload, registry.getLatest('iot-telemetry'));
    assert.equal(drift.isBreaking, false);
    assert.equal(drift.driftCategory, 'ADDITIVE_EVOLUTION');
    assert.equal(drift.canonicalValues.temperature_c, 23.4);
    assert.equal(drift.canonicalValues.signal_rssi, -63);
    assert.ok(drift.additiveFields.battery_pct);
    assert.ok(drift.additiveFields.signal_rssi);
    assert.ok(drift.additiveFields.firmware_version);

    const evo = registry.evolveWithAdditiveFields('iot-telemetry', drift.additiveFields, {
      deviceId: 'sensor-wh-01',
    });
    assert.equal(evo.evolved, true);
    assert.equal(evo.schema.version, 2);
    assert.equal(evo.schema.fields.battery_pct.type, 'number');
    assert.equal(evo.schema.fields.signal_rssi.type, 'number');
  });

  it('converts Fahrenheit aliases to Celsius and flags breaking schema violations', () => {
    const registry = new SchemaRegistry({ compatibilityMode: 'BACKWARD' });
    const { schema } = registry.loadBaselineFromFile(BASELINE_PATH);

    const fPayload = {
      device_id: 'sensor-fab-01',
      recorded_at: 1765429200,
      temperature_f: 68,
    };
    const fDrift = detectSchemaDrift(fPayload, schema);
    assert.equal(fDrift.isBreaking, false);
    assert.equal(fDrift.canonicalValues.temperature_c, 20);
    assert.equal(fDrift.unitConversionsApplied.length, 1);
    assert.equal(fDrift.driftCategory, 'NON_BREAKING_NORMALIZED');

    const badPayload = {
      device_id: 'sensor-fab-01',
      ts: '2026-12-11T05:00:00Z',
      temp_c: 'SENSOR_OFFLINE',
    };
    const badDrift = detectSchemaDrift(badPayload, schema);
    assert.equal(badDrift.isBreaking, true);
    assert.equal(badDrift.driftCategory, 'BREAKING');
    assert.equal(badDrift.breakingIssues[0].issue, 'TYPE_INCOMPATIBLE');
  });
});
