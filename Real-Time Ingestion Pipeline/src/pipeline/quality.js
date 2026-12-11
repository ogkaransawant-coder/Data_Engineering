/**
 * Validates normalized & typed telemetry records against domain bounds,
 * temporal sanity rules, and a bounded streaming deduplication cache.
 */
export class DataQualityValidator {
  /**
   * @param {object} [options]
   * @param {number} [options.maxFutureSkewMs=300000]
   * @param {number} [options.maxStaleAgeDays=30]
   * @param {number} [options.dedupWindowSize=5000]
   * @param {Record<string, {min: number, max: number}>} [options.bounds]
   */
  constructor({
    maxFutureSkewMs = 300000,
    maxStaleAgeDays = 30,
    dedupWindowSize = 5000,
    bounds = {},
  } = {}) {
    this.maxFutureSkewMs = maxFutureSkewMs;
    this.maxStaleAgeDays = maxStaleAgeDays;
    this.dedupWindowSize = dedupWindowSize;
    this.bounds = {
      temperature_c: { min: -60, max: 125 },
      humidity_pct: { min: 0, max: 100 },
      pressure_hpa: { min: 300, max: 1150 },
      battery_pct: { min: 0, max: 100 },
      signal_rssi: { min: -140, max: 0 },
      ...bounds,
    };
    this.seenEventKeys = new Set();
    this.seenOrder = [];
  }

  _rememberKey(key) {
    if (this.seenEventKeys.has(key)) return false;
    this.seenEventKeys.add(key);
    this.seenOrder.push(key);
    if (this.seenOrder.length > this.dedupWindowSize) {
      const oldest = this.seenOrder.shift();
      this.seenEventKeys.delete(oldest);
    }
    return true;
  }

  /**
   * Evaluates quality rules for a canonical telemetry record.
   * @param {Record<string, unknown>} record
   * @param {number} [nowMs=Date.now()]
   */
  validate(record, nowMs = Date.now()) {
    const failures = [];
    const warnings = [];

    // 1. Numeric bounds validation
    for (const [field, range] of Object.entries(this.bounds)) {
      const val = record[field];
      if (val === undefined || val === null) continue;
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        failures.push({
          rule: 'NUMERIC_FINITE_CHECK',
          field,
          detail: `${field} must be a finite number`,
        });
        continue;
      }
      if (val < range.min || val > range.max) {
        failures.push({
          rule: 'RANGE_BOUNDS_CHECK',
          field,
          value: val,
          detail: `${field}=${val} outside valid domain [${range.min}, ${range.max}]`,
        });
      }
    }

    // 2. Timestamp temporal sanity check
    const eventMs = Date.parse(String(record.event_timestamp));
    if (!Number.isFinite(eventMs)) {
      failures.push({
        rule: 'TIMESTAMP_VALIDITY',
        field: 'event_timestamp',
        detail: `Invalid timestamp '${record.event_timestamp}'`,
      });
    } else {
      if (eventMs - nowMs > this.maxFutureSkewMs) {
        failures.push({
          rule: 'FUTURE_TIMESTAMP_SKEW',
          field: 'event_timestamp',
          value: record.event_timestamp,
          detail: `Timestamp exceeds future skew limit (${this.maxFutureSkewMs} ms)`,
        });
      }
      const maxStaleMs = this.maxStaleAgeDays * 86400 * 1000;
      if (nowMs - eventMs > maxStaleMs) {
        warnings.push({
          rule: 'LATE_ARRIVING_EVENT',
          field: 'event_timestamp',
          detail: `Event older than ${this.maxStaleAgeDays} days`,
        });
      }
    }

    // 3. Stream deduplication check
    const dedupKey = record.event_id
      ? `id:${record.event_id}`
      : `dt:${record.device_id}:${record.event_timestamp}`;
    const isUnique = this._rememberKey(dedupKey);
    if (!isUnique) {
      failures.push({
        rule: 'DUPLICATE_EVENT',
        field: 'event_id',
        value: dedupKey,
        detail: `Duplicate event detected for key '${dedupKey}'`,
      });
    }

    return {
      passed: failures.length === 0,
      status: failures.length > 0 ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS',
      failures,
      warnings,
      dedupKey,
    };
  }
}
