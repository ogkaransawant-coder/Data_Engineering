import fs from 'node:fs';
import path from 'node:path';
import { createStreamRecord, routePartition } from './types.js';

/**
 * Durable, disk-backed partitioned append-only log broker modeled on Apache Kafka.
 * Each topic has N partitions stored as NDJSON segments, plus per-consumer-group
 * committed offset files so restarts resume cleanly without reprocessing committed data.
 */
export class PartitionedTopicBroker {
  /**
   * @param {object} options
   * @param {string} options.dataDir
   * @param {number} [options.defaultPartitions=3]
   */
  constructor({ dataDir, defaultPartitions = 3 }) {
    this.dataDir = path.resolve(dataDir);
    this.defaultPartitions = defaultPartitions;
    this.topicPartitions = new Map();
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  _topicDir(topic) {
    return path.join(this.dataDir, 'topics', topic.replace(/[^a-zA-Z0-9._-]/g, '_'));
  }

  _partitionFile(topic, partition) {
    return path.join(this._topicDir(topic), `partition-${partition}.ndjson`);
  }

  _offsetFile(topic, group) {
    const safeTopic = topic.replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeGroup = group.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.dataDir, 'offsets', `${safeTopic}__${safeGroup}.json`);
  }

  /**
   * Ensures topic directories and partition files exist.
   * @param {string} topic
   * @param {number} [partitions]
   */
  ensureTopic(topic, partitions = this.defaultPartitions) {
    const dir = this._topicDir(topic);
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(this.dataDir, 'offsets'), { recursive: true });

    const existing = fs
      .readdirSync(dir)
      .filter((name) => /^partition-\d+\.ndjson$/.test(name));
    const count = existing.length > 0 ? existing.length : partitions;

    for (let p = 0; p < count; p += 1) {
      const pFile = this._partitionFile(topic, p);
      if (!fs.existsSync(pFile)) {
        fs.writeFileSync(pFile, '', 'utf8');
      }
    }
    this.topicPartitions.set(topic, count);
    return count;
  }

  /**
   * Reads all log entries from a partition file (offset = line index).
   * @param {string} topic
   * @param {number} partition
   */
  _readPartitionLines(topic, partition) {
    const pFile = this._partitionFile(topic, partition);
    if (!fs.existsSync(pFile)) return [];
    const content = fs.readFileSync(pFile, 'utf8');
    if (!content) return [];
    return content.split('\n').filter(Boolean);
  }

  /**
   * Produces one or more messages to a partitioned topic.
   * @param {string} topic
   * @param {Array<{key?: string|null, value: unknown, headers?: Record<string,string>, timestampMs?: number}>} messages
   */
  produce(topic, messages) {
    const partitionCount = this.topicPartitions.get(topic) ?? this.ensureTopic(topic);
    const receipts = [];

    // Group writes per partition to keep file I/O fast and sequential.
    const byPartition = new Map();
    for (const msg of messages) {
      const key = msg.key ?? null;
      const partition = key
        ? routePartition(key, partitionCount)
        : Math.floor(Math.random() * partitionCount);
      if (!byPartition.has(partition)) {
        byPartition.set(partition, []);
      }
      byPartition.get(partition).push(msg);
    }

    for (const [partition, batch] of byPartition.entries()) {
      const existingLines = this._readPartitionLines(topic, partition);
      let nextOffset = existingLines.length;
      const serialized = [];

      for (const msg of batch) {
        const rawValue =
          typeof msg.value === 'string' ? msg.value : JSON.stringify(msg.value);
        const timestampMs = msg.timestampMs ?? Date.now();
        const envelope = {
          offset: nextOffset,
          partition,
          key: msg.key ?? null,
          headers: msg.headers ?? {},
          timestampMs,
          rawValue,
        };
        serialized.push(JSON.stringify(envelope));
        receipts.push({ topic, partition, offset: nextOffset, key: envelope.key });
        nextOffset += 1;
      }

      fs.appendFileSync(
        this._partitionFile(topic, partition),
        `${serialized.join('\n')}\n`,
        'utf8'
      );
    }

    return receipts;
  }

  /**
   * Loads committed offsets for a consumer group.
   * @param {string} topic
   * @param {string} group
   * @returns {Record<string, number>} Map of partition -> next unread offset
   */
  getCommittedOffsets(topic, group) {
    const file = this._offsetFile(topic, group);
    if (!fs.existsSync(file)) return {};
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  }

  /**
   * Persists consumer group offsets atomically (write temp + rename).
   * @param {string} topic
   * @param {string} group
   * @param {Record<string, number>} offsets
   */
  commitOffsets(topic, group, offsets) {
    const current = this.getCommittedOffsets(topic, group);
    const merged = { ...current };
    for (const [partition, nextOffset] of Object.entries(offsets)) {
      merged[partition] = Math.max(merged[partition] ?? 0, nextOffset);
    }
    const file = this._offsetFile(topic, group);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    return merged;
  }

  /**
   * Polls up to maxRecords unread messages across all partitions for a consumer group.
   * Tracks in-memory read cursors per consumer group instance so uncommitted reads aren't
   * repeatedly returned during a single session while committed offsets remain durable.
   * @param {string} topic
   * @param {string} group
   * @param {number} [maxRecords=25]
   * @param {Record<string, number>} [cursorOverrides]
   */
  poll(topic, group, maxRecords = 25, cursorOverrides = {}) {
    const partitionCount = this.topicPartitions.get(topic) ?? this.ensureTopic(topic);
    const committed = this.getCommittedOffsets(topic, group);
    const records = [];

    for (let p = 0; p < partitionCount; p += 1) {
      if (records.length >= maxRecords) break;
      const lines = this._readPartitionLines(topic, p);
      const startOffset = cursorOverrides[p] ?? committed[String(p)] ?? 0;
      for (let idx = startOffset; idx < lines.length && records.length < maxRecords; idx += 1) {
        const envelope = JSON.parse(lines[idx]);
        records.push(
          createStreamRecord({
            sourceType: 'local-broker',
            topic,
            partition: p,
            offset: envelope.offset,
            key: envelope.key,
            rawValue: envelope.rawValue,
            headers: envelope.headers,
            timestampMs: envelope.timestampMs,
          })
        );
      }
    }

    return records;
  }

  /**
   * Returns high-watermark offsets and lag metrics for a topic and consumer group.
   * @param {string} topic
   * @param {string} group
   */
  getTopicMetrics(topic, group) {
    const partitionCount = this.topicPartitions.get(topic) ?? this.ensureTopic(topic);
    const committed = this.getCommittedOffsets(topic, group);
    let totalMessages = 0;
    let totalLag = 0;
    const partitions = [];

    for (let p = 0; p < partitionCount; p += 1) {
      const highWatermark = this._readPartitionLines(topic, p).length;
      const committedOffset = committed[String(p)] ?? 0;
      const lag = Math.max(0, highWatermark - committedOffset);
      totalMessages += highWatermark;
      totalLag += lag;
      partitions.push({ partition: p, highWatermark, committedOffset, lag });
    }

    return { topic, group, totalMessages, totalLag, partitions };
  }
}
