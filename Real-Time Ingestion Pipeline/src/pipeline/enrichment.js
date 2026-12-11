/**
 * Reference metadata store representing a device registry / CMDB lookup used to
 * enrich streaming telemetry events with facility, region, and hardware context.
 */
export class DeviceMetadataCatalog {
  constructor(initialDevices = null) {
    this.devices = new Map();
    const defaults = initialDevices ?? [
      {
        device_id: 'sensor-wh-01',
        site_id: 'warehouse-us-east-1',
        region: 'us-east',
        device_model: 'ThermoNode-X2',
        deployment_zone: 'cold-storage-a',
        owner_team: 'cold-chain-ops',
      },
      {
        device_id: 'sensor-wh-02',
        site_id: 'warehouse-us-east-1',
        region: 'us-east',
        device_model: 'ThermoNode-X2',
        deployment_zone: 'loading-bay-3',
        owner_team: 'cold-chain-ops',
      },
      {
        device_id: 'sensor-fab-01',
        site_id: 'fab-eu-central-1',
        region: 'eu-central',
        device_model: 'EnviroPro-G4',
        deployment_zone: 'cleanroom-b',
        owner_team: 'facility-telemetry',
      },
      {
        device_id: 'sensor-fab-02',
        site_id: 'fab-eu-central-1',
        region: 'eu-central',
        device_model: 'EnviroPro-G4',
        deployment_zone: 'hvac-main',
        owner_team: 'facility-telemetry',
      },
      {
        device_id: 'sensor-edge-01',
        site_id: 'hub-ap-south-1',
        region: 'ap-south',
        device_model: 'EdgeSense-Mini',
        deployment_zone: 'rooftop-array',
        owner_team: 'edge-infra',
      },
    ];

    for (const dev of defaults) {
      this.devices.set(dev.device_id, dev);
    }
  }

  registerDevice(deviceMeta) {
    this.devices.set(deviceMeta.device_id, deviceMeta);
  }

  lookup(deviceId) {
    return (
      this.devices.get(deviceId) ?? {
        device_id: deviceId,
        site_id: 'unassigned-site',
        region: 'unknown',
        device_model: 'unknown-model',
        deployment_zone: 'unregistered',
        owner_team: 'triage',
        is_registered_device: false,
      }
    );
  }

  listAll() {
    return Array.from(this.devices.values());
  }

  /**
   * Enriches a normalized telemetry record with device dimensions and derived metrics.
   */
  enrich(canonicalRecord, streamTimestampMs, ingestedAtIso) {
    const meta = this.lookup(canonicalRecord.device_id);
    const ingestedMs = Date.parse(ingestedAtIso);
    const eventMs = Date.parse(canonicalRecord.event_timestamp);
    const processingLatencyMs = Number.isFinite(streamTimestampMs)
      ? Math.max(0, ingestedMs - streamTimestampMs)
      : 0;
    const endToEndLatencyMs = Number.isFinite(eventMs)
      ? Math.max(0, ingestedMs - eventMs)
      : processingLatencyMs;

    const tempC = canonicalRecord.temperature_c;
    const tempF =
      typeof tempC === 'number' ? Number(((tempC * 9) / 5 + 32).toFixed(2)) : null;

    return {
      ...canonicalRecord,
      temperature_f: tempF,
      site_id: meta.site_id,
      region: meta.region,
      device_model: meta.device_model,
      deployment_zone: meta.deployment_zone,
      owner_team: meta.owner_team,
      is_registered_device: meta.is_registered_device !== false,
      event_date: canonicalRecord.event_timestamp.slice(0, 10),
      ingested_at: ingestedAtIso,
      processing_latency_ms: processingLatencyMs,
      end_to_end_latency_ms: endToEndLatencyMs,
    };
  }
}
