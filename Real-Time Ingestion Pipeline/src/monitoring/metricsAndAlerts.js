import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

/**
 * Tracks real-time pipeline metrics, evaluates schema drift & data quality alert rules,
 * persists alerts to the warehouse, and exports Prometheus-compatible metrics.
 */
export class PipelineMonitor extends EventEmitter {
  /**
   * @param {object} [options]
   * @param {object|null} [options.warehouse=null]
   * @param {number} [options.dlqRateAlertThreshold=0.15]
   * @param {number} [options.minEventsForRateAlert=10]
   * @param {boolean} [options.logAlertsToConsole=true]
   */
  constructor({
    warehouse = null,
    dlqRateAlertThreshold = 0.15,
    minEventsForRateAlert = 10,
    logAlertsToConsole = true,
  } = {}) {
    super();
    this.warehouse = warehouse;
    this.dlqRateAlertThreshold = dlqRateAlertThreshold;
    this.minEventsForRateAlert = minEventsForRateAlert;
    this.logAlertsToConsole = logAlertsToConsole;

    this.startedAt = Date.now();
    this.counters = {
      eventsConsumed: 0,
      eventsSucceeded: 0,
      eventsQuarantined: 0,
      schemaEvolutions: 0,
      coercedRecords: 0,
      unitConvertedRecords: 0,
      batchesCommitted: 0,
      lastBatchDurationMs: 0,
    };
    this.byDriftCategory = {};
    this.byErrorCode = {};
    this.bySchemaVersion = {};
    this.alerts = [];
    this._highDlqRateAlertFired = false;
  }

  emitAlert({ severity, alertType, message, details = {}, dedupKey = null }) {
    const alertId = dedupKey
      ? `alt-${crypto.createHash('sha256').update(dedupKey).digest('hex').slice(0, 14)}`
      : `alt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    const alert = {
      alertId,
      severity,
      alertType,
      message,
      details,
      createdAt: new Date().toISOString(),
    };

    this.alerts.push(alert);
    this.warehouse?.saveAlert?.(alert);
    this.emit('alert', alert);

    if (this.logAlertsToConsole) {
      const tag = `[ALERT][${severity}][${alertType}]`;
      console.warn(`${tag} ${message}`);
    }
    return alert;
  }

  recordSchemaEvolution(evolutionEvent) {
    if (evolutionEvent.eventType === 'SCHEMA_EVOLVED') {
      this.counters.schemaEvolutions += 1;
      const added = evolutionEvent.details?.addedFields?.join(', ') || 'none';
      this.emitAlert({
        severity: 'WARN',
        alertType: 'SCHEMA_EVOLVED',
        message: `Schema '${evolutionEvent.subject}' evolved v${evolutionEvent.fromVersion} -> v${evolutionEvent.toVersion} (added fields: ${added})`,
        details: evolutionEvent,
        dedupKey: `evolve:${evolutionEvent.subject}:v${evolutionEvent.toVersion}`,
      });
    }
  }

  recordOutcome(result) {
    this.counters.eventsConsumed += 1;

    if (result.ok) {
      this.counters.eventsSucceeded += 1;
      const cat = result.driftReport.driftCategory;
      this.byDriftCategory[cat] = (this.byDriftCategory[cat] ?? 0) + 1;

      const verKey = `v${result.record.schema_version}`;
      this.bySchemaVersion[verKey] = (this.bySchemaVersion[verKey] ?? 0) + 1;

      if (result.driftReport.hasCoercion) {
        this.counters.coercedRecords += 1;
      }
      if (result.driftReport.unitConversionsApplied.length > 0) {
        this.counters.unitConvertedRecords += 1;
      }
    } else {
      this.counters.eventsQuarantined += 1;
      this.byErrorCode[result.errorCode] = (this.byErrorCode[result.errorCode] ?? 0) + 1;

      const isBreakingDrift =
        result.stage === 'SCHEMA_VALIDATION' || result.stage === 'SCHEMA_EVOLUTION';

      this.emitAlert({
        severity: isBreakingDrift ? 'CRITICAL' : 'WARN',
        alertType: isBreakingDrift ? 'BREAKING_SCHEMA_DRIFT' : 'DATA_QUALITY_FAILURE',
        message: `Quarantined ${result.streamRecord.recordId} at ${result.stage}: ${result.reason}`,
        details: {
          recordId: result.streamRecord.recordId,
          stage: result.stage,
          errorCode: result.errorCode,
        },
      });
    }

    this._evaluateRates();
  }

  recordBatchCommitted(batchSummary) {
    this.counters.batchesCommitted += 1;
    this.counters.lastBatchDurationMs = batchSummary.durationMs;
  }

  _evaluateRates() {
    if (this.counters.eventsConsumed < this.minEventsForRateAlert) return;
    const dlqRate = this.counters.eventsQuarantined / this.counters.eventsConsumed;
    if (dlqRate > this.dlqRateAlertThreshold && !this._highDlqRateAlertFired) {
      this._highDlqRateAlertFired = true;
      this.emitAlert({
        severity: 'CRITICAL',
        alertType: 'HIGH_DLQ_RATE_BREACH',
        message: `DLQ rate ${(dlqRate * 100).toFixed(1)}% exceeded threshold ${(this.dlqRateAlertThreshold * 100).toFixed(1)}%`,
        details: {
          eventsConsumed: this.counters.eventsConsumed,
          eventsQuarantined: this.counters.eventsQuarantined,
          dlqRate,
        },
      });
    }
  }

  getSnapshot() {
    const dlqRate =
      this.counters.eventsConsumed > 0
        ? this.counters.eventsQuarantined / this.counters.eventsConsumed
        : 0;
    return {
      uptimeMs: Date.now() - this.startedAt,
      counters: { ...this.counters, dlqRate: Number(dlqRate.toFixed(4)) },
      byDriftCategory: { ...this.byDriftCategory },
      byErrorCode: { ...this.byErrorCode },
      bySchemaVersion: { ...this.bySchemaVersion },
      recentAlerts: this.alerts.slice(-20).reverse(),
    };
  }

  toPrometheusText() {
    const lines = [
      '# HELP iot_pipeline_events_consumed_total Total stream events consumed',
      '# TYPE iot_pipeline_events_consumed_total counter',
      `iot_pipeline_events_consumed_total ${this.counters.eventsConsumed}`,
      '# HELP iot_pipeline_events_succeeded_total Total events written to warehouse',
      '# TYPE iot_pipeline_events_succeeded_total counter',
      `iot_pipeline_events_succeeded_total ${this.counters.eventsSucceeded}`,
      '# HELP iot_pipeline_events_quarantined_total Total events routed to DLQ',
      '# TYPE iot_pipeline_events_quarantined_total counter',
      `iot_pipeline_events_quarantined_total ${this.counters.eventsQuarantined}`,
      '# HELP iot_pipeline_schema_evolutions_total Automatic schema evolutions applied',
      '# TYPE iot_pipeline_schema_evolutions_total counter',
      `iot_pipeline_schema_evolutions_total ${this.counters.schemaEvolutions}`,
      '# HELP iot_pipeline_batches_committed_total Micro-batches flushed to warehouse',
      '# TYPE iot_pipeline_batches_committed_total counter',
      `iot_pipeline_batches_committed_total ${this.counters.batchesCommitted}`,
    ];
    for (const [code, count] of Object.entries(this.byErrorCode)) {
      lines.push(`iot_pipeline_dlq_by_code_total{code="${code}"} ${count}`);
    }
    return lines.join('\n') + '\n';
  }
}
