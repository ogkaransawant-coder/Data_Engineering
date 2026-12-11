import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Analytical data warehouse sink powered by Node's built-in SQLite engine (`node:sqlite`).
 * Supports transactional micro-batch upserts, schema registry persistence,
 * DLQ storage, alerts, and pre-built analytical views.
 */
export class SQLiteWarehouseSink {
  /**
   * @param {string} dbPath
   */
  constructor(dbPath) {
    this.dbPath = dbPath === ':memory:' ? ':memory:' : path.resolve(dbPath);
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this._initSchema();
  }

  _initSchema() {
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA synchronous = NORMAL;');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS dim_devices (
        device_id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL,
        region TEXT NOT NULL,
        device_model TEXT NOT NULL,
        deployment_zone TEXT NOT NULL,
        owner_team TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fact_iot_telemetry (
        event_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        site_id TEXT NOT NULL,
        region TEXT NOT NULL,
        device_model TEXT NOT NULL,
        deployment_zone TEXT NOT NULL,
        owner_team TEXT NOT NULL,
        firmware_version TEXT,
        status TEXT NOT NULL,
        event_timestamp TEXT NOT NULL,
        event_date TEXT NOT NULL,
        ingested_at TEXT NOT NULL,
        temperature_c REAL NOT NULL,
        temperature_f REAL,
        humidity_pct REAL,
        pressure_hpa REAL,
        battery_pct REAL,
        signal_rssi REAL,
        processing_latency_ms INTEGER NOT NULL,
        end_to_end_latency_ms INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        schema_fingerprint TEXT NOT NULL,
        drift_status TEXT NOT NULL,
        quality_status TEXT NOT NULL,
        extra_attributes_json TEXT NOT NULL,
        source_partition TEXT NOT NULL,
        source_offset TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_fact_device_ts
        ON fact_iot_telemetry (device_id, event_timestamp);
      CREATE INDEX IF NOT EXISTS idx_fact_site_date
        ON fact_iot_telemetry (site_id, event_date);
      CREATE INDEX IF NOT EXISTS idx_fact_schema_ver
        ON fact_iot_telemetry (schema_version, drift_status);

      CREATE TABLE IF NOT EXISTS schema_registry (
        subject TEXT NOT NULL,
        version INTEGER NOT NULL,
        fingerprint TEXT NOT NULL,
        compatibility_mode TEXT NOT NULL,
        schema_json TEXT NOT NULL,
        registered_at TEXT NOT NULL,
        PRIMARY KEY (subject, version)
      );

      CREATE TABLE IF NOT EXISTS schema_evolution_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject TEXT NOT NULL,
        from_version INTEGER NOT NULL,
        to_version INTEGER,
        event_type TEXT NOT NULL,
        compatibility_mode TEXT NOT NULL,
        details_json TEXT NOT NULL,
        occurred_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dlq_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        record_id TEXT NOT NULL,
        topic TEXT NOT NULL,
        partition_id TEXT NOT NULL,
        offset_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        error_code TEXT NOT NULL,
        reason TEXT NOT NULL,
        raw_payload TEXT NOT NULL,
        drift_report_json TEXT,
        quality_report_json TEXT,
        quarantined_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pipeline_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        alert_id TEXT UNIQUE NOT NULL,
        severity TEXT NOT NULL,
        alert_type TEXT NOT NULL,
        message TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS batch_commits (
        batch_id TEXT PRIMARY KEY,
        records_written INTEGER NOT NULL,
        dlq_written INTEGER NOT NULL,
        offsets_json TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        committed_at TEXT NOT NULL
      );

      CREATE VIEW IF NOT EXISTS vw_site_telemetry_summary AS
      SELECT
        site_id,
        region,
        event_date,
        COUNT(*) AS reading_count,
        ROUND(AVG(temperature_c), 2) AS avg_temp_c,
        ROUND(MIN(temperature_c), 2) AS min_temp_c,
        ROUND(MAX(temperature_c), 2) AS max_temp_c,
        ROUND(AVG(humidity_pct), 2) AS avg_humidity_pct,
        ROUND(AVG(battery_pct), 2) AS avg_battery_pct,
        MAX(schema_version) AS latest_schema_version
      FROM fact_iot_telemetry
      GROUP BY site_id, region, event_date;

      CREATE VIEW IF NOT EXISTS vw_schema_drift_audit AS
      SELECT
        schema_version,
        drift_status,
        COUNT(*) AS event_count,
        MIN(ingested_at) AS first_seen_at,
        MAX(ingested_at) AS last_seen_at
      FROM fact_iot_telemetry
      GROUP BY schema_version, drift_status;

      CREATE VIEW IF NOT EXISTS vw_quality_failure_summary AS
      SELECT
        stage,
        error_code,
        COUNT(*) AS failure_count,
        MAX(quarantined_at) AS latest_failure_at
      FROM dlq_events
      GROUP BY stage, error_code;
    `);

    this._stmts = {
      upsertTelemetry: this.db.prepare(`
        INSERT INTO fact_iot_telemetry (
          event_id, device_id, site_id, region, device_model, deployment_zone, owner_team,
          firmware_version, status, event_timestamp, event_date, ingested_at,
          temperature_c, temperature_f, humidity_pct, pressure_hpa, battery_pct, signal_rssi,
          processing_latency_ms, end_to_end_latency_ms,
          schema_version, schema_fingerprint, drift_status, quality_status,
          extra_attributes_json, source_partition, source_offset
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?
        )
        ON CONFLICT(event_id) DO UPDATE SET
          ingested_at = excluded.ingested_at,
          temperature_c = excluded.temperature_c,
          temperature_f = excluded.temperature_f,
          humidity_pct = excluded.humidity_pct,
          pressure_hpa = excluded.pressure_hpa,
          battery_pct = excluded.battery_pct,
          signal_rssi = excluded.signal_rssi,
          firmware_version = excluded.firmware_version,
          schema_version = excluded.schema_version,
          drift_status = excluded.drift_status,
          extra_attributes_json = excluded.extra_attributes_json
      `),
      upsertDevice: this.db.prepare(`
        INSERT INTO dim_devices (
          device_id, site_id, region, device_model, deployment_zone, owner_team, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          site_id = excluded.site_id,
          region = excluded.region,
          device_model = excluded.device_model,
          deployment_zone = excluded.deployment_zone,
          owner_team = excluded.owner_team,
          updated_at = excluded.updated_at
      `),
      insertDlq: this.db.prepare(`
        INSERT INTO dlq_events (
          record_id, topic, partition_id, offset_id, stage, error_code, reason,
          raw_payload, drift_report_json, quality_report_json, quarantined_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      insertSchema: this.db.prepare(`
        INSERT OR REPLACE INTO schema_registry (
          subject, version, fingerprint, compatibility_mode, schema_json, registered_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `),
      insertSchemaEvolution: this.db.prepare(`
        INSERT INTO schema_evolution_events (
          subject, from_version, to_version, event_type, compatibility_mode, details_json, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `),
      insertAlert: this.db.prepare(`
        INSERT OR IGNORE INTO pipeline_alerts (
          alert_id, severity, alert_type, message, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `),
      insertBatchCommit: this.db.prepare(`
        INSERT INTO batch_commits (
          batch_id, records_written, dlq_written, offsets_json, duration_ms, committed_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `),
    };
  }

  seedDevices(devices) {
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const d of devices) {
        this._stmts.upsertDevice.run(
          d.device_id,
          d.site_id,
          d.region,
          d.device_model,
          d.deployment_zone,
          d.owner_team,
          now
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  saveSchemaVersion(schema) {
    this._stmts.insertSchema.run(
      schema.subject,
      schema.version,
      schema.fingerprint,
      schema.compatibility,
      JSON.stringify(schema),
      schema.registeredAt
    );
  }

  listSchemas(subject) {
    return this.db
      .prepare('SELECT * FROM schema_registry WHERE subject = ? ORDER BY version ASC')
      .all(subject);
  }

  recordSchemaEvolution(event) {
    this._stmts.insertSchemaEvolution.run(
      event.subject,
      event.fromVersion,
      event.toVersion ?? null,
      event.eventType,
      event.compatibilityMode,
      JSON.stringify(event.details ?? {}),
      event.timestamp
    );
  }

  listSchemaEvolutionEvents(subject) {
    return this.db
      .prepare('SELECT * FROM schema_evolution_events WHERE subject = ? ORDER BY id ASC')
      .all(subject)
      .map((row) => ({
        subject: row.subject,
        fromVersion: row.from_version,
        toVersion: row.to_version,
        eventType: row.event_type,
        compatibilityMode: row.compatibility_mode,
        details: JSON.parse(row.details_json),
        timestamp: row.occurred_at,
      }));
  }

  saveAlert(alert) {
    this._stmts.insertAlert.run(
      alert.alertId,
      alert.severity,
      alert.alertType,
      alert.message,
      JSON.stringify(alert.details ?? {}),
      alert.createdAt
    );
  }

  /**
   * Atomically writes a micro-batch of analytics records, DLQ records, and batch commit metadata.
   */
  writeMicroBatch({ batchId, records, dlqItems, partitionOffsets, durationMs }) {
    const committedAt = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of records) {
        this._stmts.upsertTelemetry.run(
          r.event_id,
          r.device_id,
          r.site_id,
          r.region,
          r.device_model,
          r.deployment_zone,
          r.owner_team,
          r.firmware_version,
          r.status,
          r.event_timestamp,
          r.event_date,
          r.ingested_at,
          r.temperature_c,
          r.temperature_f,
          r.humidity_pct,
          r.pressure_hpa,
          r.battery_pct,
          r.signal_rssi,
          r.processing_latency_ms,
          r.end_to_end_latency_ms,
          r.schema_version,
          r.schema_fingerprint,
          r.drift_status,
          r.quality_status,
          r.extra_attributes_json,
          r.source_partition,
          r.source_offset
        );
      }

      for (const d of dlqItems) {
        const rawPayloadStr =
          typeof d.rawPayload === 'string'
            ? d.rawPayload
            : JSON.stringify(d.rawPayload);
        this._stmts.insertDlq.run(
          d.streamRecord.recordId,
          d.streamRecord.topic,
          String(d.streamRecord.partition),
          String(d.streamRecord.offset),
          d.stage,
          d.errorCode,
          d.reason,
          rawPayloadStr,
          d.driftReport ? JSON.stringify(d.driftReport) : null,
          d.qualityReport ? JSON.stringify(d.qualityReport) : null,
          d.ingestedAt
        );
      }

      this._stmts.insertBatchCommit.run(
        batchId,
        records.length,
        dlqItems.length,
        JSON.stringify(partitionOffsets),
        durationMs,
        committedAt
      );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getSummary() {
    const counts = this.db
      .prepare(`
        SELECT
          (SELECT COUNT(*) FROM fact_iot_telemetry) AS telemetry_count,
          (SELECT COUNT(*) FROM dlq_events) AS dlq_count,
          (SELECT COUNT(*) FROM schema_registry) AS schema_versions,
          (SELECT COUNT(*) FROM pipeline_alerts) AS alert_count,
          (SELECT COUNT(*) FROM batch_commits) AS batch_count
      `)
      .get();

    const siteSummary = this.db
      .prepare('SELECT * FROM vw_site_telemetry_summary ORDER BY site_id, event_date')
      .all();
    const driftAudit = this.db
      .prepare('SELECT * FROM vw_schema_drift_audit ORDER BY schema_version, drift_status')
      .all();
    const qualityFailures = this.db
      .prepare('SELECT * FROM vw_quality_failure_summary ORDER BY failure_count DESC')
      .all();
    const recentAlerts = this.db
      .prepare('SELECT * FROM pipeline_alerts ORDER BY id DESC LIMIT 20')
      .all();
    const recentDlq = this.db
      .prepare('SELECT id, record_id, stage, error_code, reason, quarantined_at FROM dlq_events ORDER BY id DESC LIMIT 20')
      .all();

    return {
      counts,
      siteSummary,
      driftAudit,
      qualityFailures,
      recentAlerts,
      recentDlq,
    };
  }

  close() {
    this.db.close();
  }
}
