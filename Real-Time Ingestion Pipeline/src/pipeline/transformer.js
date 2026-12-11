import crypto from 'node:crypto';
import { detectSchemaDrift } from '../schema/driftDetector.js';

const CORE_COLUMNS = new Set([
  'event_id',
  'device_id',
  'event_timestamp',
  'temperature_c',
  'temperature_f',
  'humidity_pct',
  'pressure_hpa',
  'battery_pct',
  'signal_rssi',
  'firmware_version',
  'status',
]);

/**
 * End-to-end record transformer:
 * 1. Parses raw JSON payload safely
 * 2. Runs schema drift detection against SchemaRegistry's latest active schema
 * 3. Evolves schema automatically for compatible additive fields (if enabled)
 * 4. Runs DataQualityValidator checks
 * 5. Enriches with DeviceMetadataCatalog and separates extra evolved attributes
 */
export class TelemetryTransformer {
  /**
   * @param {object} options
   * @param {string} options.subject
   * @param {import('../schema/registry.js').SchemaRegistry} options.schemaRegistry
   * @param {import('./quality.js').DataQualityValidator} options.qualityValidator
   * @param {import('./enrichment.js').DeviceMetadataCatalog} options.deviceCatalog
   */
  constructor({ subject, schemaRegistry, qualityValidator, deviceCatalog }) {
    this.subject = subject;
    this.schemaRegistry = schemaRegistry;
    this.qualityValidator = qualityValidator;
    this.deviceCatalog = deviceCatalog;
  }

  /**
   * Processes a single StreamRecord into an analytics-ready record or structured DLQ failure.
   * @param {object} streamRecord
   * @param {number} [nowMs=Date.now()]
   */
  transform(streamRecord, nowMs = Date.now()) {
    const ingestedAt = new Date(nowMs).toISOString();

    // 1. Parse JSON
    let rawPayload;
    try {
      rawPayload = JSON.parse(streamRecord.rawValue);
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new Error('Payload root must be a JSON object');
      }
    } catch (err) {
      return {
        ok: false,
        stage: 'JSON_PARSE',
        errorCode: 'INVALID_JSON',
        reason: err.message,
        streamRecord,
        rawPayload: streamRecord.rawValue,
        ingestedAt,
      };
    }

    // 2. Detect schema drift against current active schema
    let activeSchema = this.schemaRegistry.getLatest(this.subject);
    if (!activeSchema) {
      throw new Error(`No schema registered for subject '${this.subject}'`);
    }

    const driftReport = detectSchemaDrift(rawPayload, activeSchema);
    let evolutionResult = null;

    if (driftReport.isBreaking) {
      return {
        ok: false,
        stage: 'SCHEMA_VALIDATION',
        errorCode: 'BREAKING_SCHEMA_DRIFT',
        reason: driftReport.breakingIssues.map((i) => i.detail).join('; '),
        streamRecord,
        rawPayload,
        driftReport,
        ingestedAt,
      };
    }

    // 3. Handle additive schema evolution
    if (driftReport.hasAdditive) {
      evolutionResult = this.schemaRegistry.evolveWithAdditiveFields(
        this.subject,
        driftReport.additiveFields,
        { deviceId: driftReport.canonicalValues.device_id }
      );
      if (!evolutionResult.compatible) {
        return {
          ok: false,
          stage: 'SCHEMA_EVOLUTION',
          errorCode: 'SCHEMA_EVOLUTION_REJECTED',
          reason: evolutionResult.reason ?? 'Additive drift rejected by compatibility policy',
          streamRecord,
          rawPayload,
          driftReport,
          ingestedAt,
        };
      }
      activeSchema = evolutionResult.schema;
    }

    // Ensure deterministic event_id exists for idempotent warehouse upserts
    const canonical = { ...driftReport.canonicalValues };
    if (!canonical.event_id) {
      const digest = crypto
        .createHash('sha256')
        .update(`${canonical.device_id}|${canonical.event_timestamp}|${streamRecord.recordId}`)
        .digest('hex')
        .slice(0, 20);
      canonical.event_id = `evt-${digest}`;
    }

    // 4. Data Quality validation
    const qualityReport = this.qualityValidator.validate(canonical, nowMs);
    if (!qualityReport.passed) {
      return {
        ok: false,
        stage: 'DATA_QUALITY',
        errorCode: qualityReport.failures[0]?.rule ?? 'QUALITY_CHECK_FAILED',
        reason: qualityReport.failures.map((f) => f.detail).join('; '),
        streamRecord,
        rawPayload,
        driftReport,
        qualityReport,
        ingestedAt,
      };
    }

    // 5. Capture dynamic/evolved extra attributes not in fixed core columns
    const extraAttributes = {};
    for (const [k, v] of Object.entries(canonical)) {
      if (!CORE_COLUMNS.has(k)) {
        extraAttributes[k] = v;
      }
    }

    // 6. Enrich with device metadata & latency metrics
    const enriched = this.deviceCatalog.enrich(
      canonical,
      streamRecord.timestampMs,
      ingestedAt
    );

    const analyticsRecord = {
      event_id: enriched.event_id,
      device_id: enriched.device_id,
      site_id: enriched.site_id,
      region: enriched.region,
      device_model: enriched.device_model,
      deployment_zone: enriched.deployment_zone,
      owner_team: enriched.owner_team,
      firmware_version: enriched.firmware_version ?? null,
      status: enriched.status ?? 'ok',
      event_timestamp: enriched.event_timestamp,
      event_date: enriched.event_date,
      ingested_at: enriched.ingested_at,
      temperature_c: enriched.temperature_c,
      temperature_f: enriched.temperature_f,
      humidity_pct: enriched.humidity_pct ?? null,
      pressure_hpa: enriched.pressure_hpa ?? null,
      battery_pct: enriched.battery_pct ?? null,
      signal_rssi: enriched.signal_rssi ?? null,
      processing_latency_ms: enriched.processing_latency_ms,
      end_to_end_latency_ms: enriched.end_to_end_latency_ms,
      schema_version: activeSchema.version,
      schema_fingerprint: activeSchema.fingerprint,
      drift_status: driftReport.driftCategory,
      quality_status: qualityReport.status,
      extra_attributes_json: JSON.stringify(extraAttributes),
      source_partition: String(streamRecord.partition),
      source_offset: String(streamRecord.offset),
    };

    return {
      ok: true,
      record: analyticsRecord,
      driftReport,
      qualityReport,
      evolutionResult,
      ingestedAt,
    };
  }
}
