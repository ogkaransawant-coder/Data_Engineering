import { EventEmitter } from 'node:events';

/**
 * Fault-tolerant streaming consumer that polls batches from a QueueAdapter,
 * enforces backpressure, invokes a record handler, and manages clean shutdown.
 */
export class StreamingConsumer extends EventEmitter {
  /**
   * @param {object} options
   * @param {object} options.adapter - QueueAdapter (LocalBrokerAdapter, KafkaQueueAdapter, etc.)
   * @param {number} [options.pollIntervalMs=50]
   * @param {number} [options.maxPollRecords=25]
   */
  constructor({ adapter, pollIntervalMs = 50, maxPollRecords = 25 }) {
    super();
    this.adapter = adapter;
    this.pollIntervalMs = pollIntervalMs;
    this.maxPollRecords = maxPollRecords;
    this.running = false;
    this.paused = false;
    this._timer = null;
    this._inFlight = false;
  }

  async start(onBatch) {
    if (this.running) return;
    await this.adapter.connect();
    this.running = true;
    this.emit('started');

    const loop = async () => {
      if (!this.running) return;
      if (!this.paused && !this._inFlight) {
        this._inFlight = true;
        try {
          const records = await this.adapter.poll(this.maxPollRecords);
          if (records.length > 0) {
            await onBatch(records);
          }
        } catch (err) {
          this.emit('error', err);
        } finally {
          this._inFlight = false;
        }
      }
      if (this.running) {
        this._timer = setTimeout(loop, this.pollIntervalMs);
      }
    };

    this._timer = setTimeout(loop, 0);
  }

  /**
   * Drains currently available messages synchronously until the queue is empty.
   * Useful for deterministic batch testing and catch-up processing.
   */
  async drain(onBatch) {
    await this.adapter.connect();
    let totalProcessed = 0;
    while (true) {
      const records = await this.adapter.poll(this.maxPollRecords);
      if (records.length === 0) break;
      await onBatch(records);
      totalProcessed += records.length;
    }
    return totalProcessed;
  }

  pause() {
    this.paused = true;
    this.emit('paused');
  }

  resume() {
    this.paused = false;
    this.emit('resumed');
  }

  async commitOffsets(partitionOffsets) {
    return this.adapter.commit(partitionOffsets);
  }

  async stop() {
    this.running = false;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    while (this._inFlight) {
      await new Promise((r) => setTimeout(r, 10));
    }
    await this.adapter.disconnect();
    this.emit('stopped');
  }
}
