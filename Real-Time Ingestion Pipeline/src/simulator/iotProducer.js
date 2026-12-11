const DEVICES = [
  'sensor-wh-01',
  'sensor-wh-02',
  'sensor-fab-01',
  'sensor-fab-02',
  'sensor-edge-01',
];

function randRange(min, max, decimals = 2) {
  return Number((min + Math.random() * (max - min)).toFixed(decimals));
}

/**
 * Generates realistic IoT telemetry events simulating progressive firmware updates
 * and real-world schema drift + data quality anomalies.
 */
export function buildPhaseMessages(phase, count = 10, baseTimeMs = Date.now()) {
  const messages = [];

  for (let i = 0; i < count; i += 1) {
    const deviceId = DEVICES[i % DEVICES.length];
    const tsMs = baseTimeMs - (count - i) * 1000;
    const tsIso = new Date(tsMs).toISOString();

    if (phase === 1) {
      // Phase 1: Baseline schema v1
      messages.push({
        key: deviceId,
        timestampMs: tsMs,
        value: {
          event_id: `p1-${deviceId}-${tsMs}-${i}`,
          device_id: deviceId,
          ts: tsIso,
          temp_c: randRange(18.0, 26.5),
          humidity: randRange(35, 65),
          status: 'healthy',
        },
      });
    } else if (phase === 2) {
      // Phase 2: Firmware 2.1 adds battery_pct, firmware_version, nested diagnostics.rssi,
      // and sends temp_c as stringified numbers + epoch seconds timestamp
      messages.push({
        key: deviceId,
        timestampMs: tsMs,
        value: {
          event_id: `p2-${deviceId}-${tsMs}-${i}`,
          device_id: deviceId,
          timestamp: Math.floor(tsMs / 1000),
          temp_c: String(randRange(19.0, 28.0)),
          humidity: randRange(38, 68),
          battery_pct: randRange(72, 99, 1),
          firmware_version: '2.1.0',
          diagnostics: { rssi: -Math.round(randRange(52, 85, 0)) },
          status: 'healthy',
        },
      });
    } else if (phase === 3) {
      // Phase 3: Firmware 2.2 switches temperature to Fahrenheit (`temperature_f`),
      // renames firmware key to `fw_version`, and introduces `pressure_hpa` + `vibration_g`
      const tempF = randRange(65, 82);
      messages.push({
        key: deviceId,
        timestampMs: tsMs,
        value: {
          event_id: `p3-${deviceId}-${tsMs}-${i}`,
          device_id: deviceId,
          recorded_at: tsIso,
          temperature_f: tempF,
          humidity_pct: randRange(40, 70),
          pressure_hpa: randRange(1006, 1021, 1),
          battery_pct: randRange(68, 98, 1),
          fw_version: '2.2.0',
          vibration_g: randRange(0.01, 0.12, 3),
          status: 'healthy',
        },
      });
    } else if (phase === 4) {
      // Phase 4: Mixed valid traffic + breaking schema drift + quality failures
      if (i === 0) {
        // Breaking type incompatibility
        messages.push({
          key: deviceId,
          timestampMs: tsMs,
          value: {
            event_id: `p4-badtype-${i}`,
            device_id: deviceId,
            ts: tsIso,
            temp_c: 'SENSOR_CALIBRATION_ERR',
            humidity: 45,
          },
        });
      } else if (i === 1) {
        // Missing required field `device_id`
        messages.push({
          key: 'unknown',
          timestampMs: tsMs,
          value: {
            event_id: `p4-missing-dev-${i}`,
            ts: tsIso,
            temp_c: 22.1,
          },
        });
      } else if (i === 2) {
        // Data quality range violation (999.9 C)
        messages.push({
          key: deviceId,
          timestampMs: tsMs,
          value: {
            event_id: `p4-range-${i}`,
            device_id: deviceId,
            ts: tsIso,
            temp_c: 999.9,
            humidity: 48,
          },
        });
      } else if (i === 3) {
        // Malformed JSON payload
        messages.push({
          key: deviceId,
          timestampMs: tsMs,
          value: '{"device_id":"sensor-wh-01","temp_c":21.5',
        });
      } else {
        // Valid event interspersed so pipeline keeps running smoothly
        messages.push({
          key: deviceId,
          timestampMs: tsMs,
          value: {
            event_id: `p4-valid-${deviceId}-${tsMs}-${i}`,
            device_id: deviceId,
            ts: tsIso,
            temp_c: randRange(20, 25),
            humidity: randRange(40, 60),
            battery_pct: randRange(65, 95, 1),
            firmware_version: '2.2.1',
          },
        });
      }
    }
  }

  return messages;
}
