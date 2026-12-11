import crypto from 'node:crypto';

/**
 * Micro-Batch Sink Coordinator:
 * Buffers transformed records, DLQ items, and partition high-watermarks, flushing
 * to both the analytical Warehouse and partitioned Lakehouse when batchSize or
 * flushIntervalMs is reached, then commits queue offsets only after durable persistence.
 */
export class MicroBatchSink {
  /**
   * @param {object} options
   * @param {import('./sqliteWarehouse.js').SQLiteWarehouseSink} options.warehouse
   * @param {import('./lakehouseSink.js').JsonlLakehouseSink|null} [options.lakehouse=null]
   * @param {number} [options.batchSize=20]
   * @param {number} [options.flushIntervalMs=500]
   * @param {(offsets: Record<string, number>) => Promise<unknown>} [options.onCommitOffsets]
   * @param {(dlqItems: Array<object>) => Promise<unknown>} [options.onPublishDlq]
   * @param {(info: object) => void} [options.onBatchFlushed]
   */
  constructor({
    warehouse,
    lakehouse = null,
    batchSize = 20,
    flushIntervalMs = 500,
    onCommitOffsets = null,
    onPublishDlq = null,
    onBatchFlushed = null,
  }) {
    this.warehouse = warehouse;
    this.lakehouse = lakehouse;
    this.batchSize = batchSize;
    this.flushIntervalMs = flushIntervalMs;
    this.onCommitOffsets = onCommitOffsets;
    this.onPublishDlq = onPublishDlq;
    this.onBatchFlushed = onBatchFlushed;

    this.recordBuffer = [];
    this.dlqBuffer = [];
    this.pendingOffsets = {};
    this._timer = null;
    this._flushing = Promise.resolve();
  }

  startTimer() {
    if (this._timer || this.flushIntervalMs <= 0) return;
    this._timer = setInterval(() => {
      if (this.pendingCount > 0) {
        this.flush().catch(() => {});
      }
    }, this.flushIntervalMs);
  }

  stopTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  get pendingCount() {
    return this.recordBuffer.length + this.dlqBuffer.length;
  }

  /**
   * Adds a transformation outcome (success or DLQ failure) and tracks partition offset.
   */
  async add(transformResult) {
    const rec = transformResult.streamRecord ?? {
      partition: transformResult.record?.source_partition ?? '0',
      offset: transformResult.record?.source_offset ?? '0',
    };

    const partKey = String(rec.partition);
    const offsetNum = Number(rec.offset);
    if (Number.isFinite(offsetNum)) {
      this.pendingOffsets[partKey] = Math.max(
        this.pendingOffsets[partKey] ?? 0,
        offsetNum + 1
      );
    }

    if (transformResult.ok) {
      this.recordBuffer.push(transformResult.record);
    } else {
      this.dlqBuffer.push(transformResult);
    }

    if (this.pendingCount >= this.batchSize) {
      await this.flush();
    }
  }

  /**
   * Flushes all buffered items sequentially so batch commits and offset advances never race.
   */
  flush() {
    this._flushing = this._flushing.then(() => this._doFlush());
    return this._flushing;
  }

  async _doFlush() {
    if (this.pendingCount === 0 && Object.keys(this.pendingOffsets).length === 0) {
      return null;
    }

    const start = Date.now();
    const records = this.recordBuffer.splice(0, this.recordBuffer.length);
    const dlqItems = this.dlqBuffer.splice(0, this.dlqBuffer.length);
    const partitionOffsets = { ...this.pendingOffsets };
    this.pendingOffsets = {};

    const batchId = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    // 1. Write Lakehouse partitions (idempotent part files)
    const lakehouseFiles = this.lakehouse
      ? this.lakehouse.writeBatch(batchId, records)
      : [];

    // 2. Write Warehouse transaction (fact_iot_telemetry + dlq_events + batch_commits)
    const durationMs = Date.now() - start;
    this.warehouse.writeMicroBatch({
      batchId,
      records,
      dlqItems,
      partitionOffsets,
      durationMs,
    });

    // 3. Publish rejected items to DLQ message topic (if configured)
    if (dlqItems.length > 0 && this.onPublishDlq) {
      await this.onPublishDlq(dlqItems);
    }

    // 4. Commit consumer offsets ONLY after sink writes succeed
    if (Object.keys(partitionOffsets).length > 0 && this.onCommitOffsets) {
      await this.onCommitOffsets(partitionOffsets);
    }

    const summary = {
      batchId,
      recordsWritten: records.length,
      dlqWritten: dlqItems.length,
      lakehouseFiles,
      partitionOffsets,
      durationMs: Date.now() - start,
    };
    this.onBatchFlushed?.(summary);
    return summary;
  }

  async close() {
    this.stopTimer();
    await this.flush();
  }
}
