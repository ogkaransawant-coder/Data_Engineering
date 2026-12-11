# Real-Time IoT Ingestion Pipeline with Schema Drift Handling

A fault-tolerant, streaming data engineering pipeline that ingests IoT sensor telemetry from a partitioned message queue, handles schema evolution without consumer downtime, validates data quality, enriches records with device metadata, and writes analytics-ready micro-batches to a SQLite Data Warehouse and Hive-partitioned NDJSON Lakehouse.

## Architecture Overview

```text
IoT Devices / Simulator
   │
   ▼  (JSON events partitioned by device_id)
PartitionedTopicBroker / KafkaQueueAdapter / KinesisQueueAdapter
   │
   ▼  (StreamingConsumer with at-least-once offset commits)
TelemetryTransformer
   ├─► SchemaRegistry & DriftDetector (BACKWARD / FORWARD / FULL / NONE)
   │      ├─ Additive optional fields ──► Auto-evolve schema (v1 -> v2 -> v3)
   │      ├─ Aliases & unit drift     ──► Normalize keys + °F -> °C
   │      └─ Breaking drift           ──► Quarantine to DLQ + CRITICAL alert
   ├─► DataQualityValidator           ──► Bounds, temporal skew, deduplication
   └─► DeviceMetadataCatalog          ──► Site, region, model, latency enrichment
   │
   ▼  (MicroBatchSink: batchSize OR flushIntervalMs)
   ├─► SQLiteWarehouseSink (fact_iot_telemetry, dim_devices, schema_registry, dlq_events, pipeline_alerts)
   ├─► JsonlLakehouseSink  (dt=YYYY-MM-DD/schema_v=N/part-*.ndjson + _manifest.ndjson)
   └─► DLQ Topic + PipelineMonitor + DashboardServer (/health, /metrics, /api/snapshot)
```

## Key Components

| Component | Path | Responsibility |
| --- | --- | --- |
| Partitioned Broker & Queue Adapters | `src/queue/broker.js`, `src/queue/adapters.js`, `src/queue/consumer.js` | Durable append-only partitioned log, consumer group offset commits, plus `KafkaQueueAdapter` and `KinesisQueueAdapter` envelope normalizers. |
| Schema Registry & Drift Engine | `src/schema/registry.js`, `src/schema/compatibility.js`, `src/schema/driftDetector.js` | Versioned schemas with SHA-256 fingerprints, `BACKWARD`/`FORWARD`/`FULL`/`NONE` compatibility validation, field alias resolution, unit conversions, and breaking-change detection. |
| Transformation, Quality & Enrichment | `src/pipeline/transformer.js`, `src/pipeline/quality.js`, `src/pipeline/enrichment.js` | Canonical `snake_case` normalization, safe type casting, domain range validation, sliding-window deduplication, and CMDB device enrichment. |
| Micro-Batch Warehouse & Lakehouse Sinks | `src/sink/microBatchSink.js`, `src/sink/sqliteWarehouse.js`, `src/sink/lakehouseSink.js` | Transactional `ON CONFLICT(event_id) DO UPDATE` warehouse upserts, Hive-partitioned NDJSON lakehouse files with commit manifest, and post-commit offset tracking. |
| Monitoring & Alerting | `src/monitoring/metricsAndAlerts.js`, `src/monitoring/dashboardServer.js` | Real-time counters, Prometheus `/metrics`, live HTML dashboard, and persisted `SCHEMA_EVOLVED`, `BREAKING_SCHEMA_DRIFT`, `DATA_QUALITY_FAILURE`, and `HIGH_DLQ_RATE_BREACH` alerts. |

## Schema Evolution Strategy

1. **Baseline Contract (`schemas/iot_telemetry.v1.json`)**: Defines required fields (`device_id`, `event_timestamp`, `temperature_c`), field aliases (`ts` -> `event_timestamp`, `temp_c` -> `temperature_c`, `diagnostics.rssi` -> `signal_rssi`), and unit conversions (`temperature_f` -> `temperature_c`).
2. **Compatibility Enforcement (`BACKWARD` default)**:
   - **Additive optional fields** (e.g., `battery_pct`, `pressure_hpa`, `vibration_g`): Auto-registered as new schema versions (`v2`, `v3`) without restarting consumers; unknown dynamic fields are also retained in `extra_attributes_json`.
   - **Coercible drift & unit changes**: Stringified numbers (`"23.8"`), epoch seconds/milliseconds, nested objects, and Fahrenheit payloads are normalized deterministically.
   - **Breaking drift**: Missing required fields or non-coercible type conflicts (e.g., `"SENSOR_CALIBRATION_ERR"` for `temperature_c`) are quarantined to `dlq_events` + the `iot.telemetry.dlq` topic and trigger `CRITICAL` alerts without interrupting valid traffic.

## Running the Project

Requires **Node.js >= 22.5** (uses built-in `node:sqlite` and `node:test`, zero external npm dependencies).

```powershell
# Run the 4-phase live streaming & schema drift simulation
node src/cli.js demo

# Run all unit and end-to-end tests
node --test test/*.test.js

# Inspect warehouse tables, views, schema versions, and lakehouse manifest
node src/cli.js inspect

# Start the pipeline with live HTTP monitoring dashboard (http://127.0.0.1:8080)
node src/cli.js dashboard --simulate
```
