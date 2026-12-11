import crypto from 'node:crypto';

/**
 * Deterministic 32-bit FNV-1a hash used to route partition keys to partitions/shards.
 * @param {string} key
 * @param {number} partitionCount
 * @returns {number}
 */
export function routePartition(key, partitionCount) {
  if (!key || partitionCount <= 1) return 0;
  let hash = 0x811c9dc5;
  const str = String(key);
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % partitionCount;
}

/**
 * Normalizes a message from Kafka, Kinesis, or the embedded broker into a unified StreamRecord.
 * @param {object} params
 * @param {string} params.sourceType - 'local-broker' | 'kafka' | 'kinesis'
 * @param {string} params.topic
 * @param {number|string} params.partition
 * @param {number|string} params.offset
 * @param {string|null} [params.key]
 * @param {string|Buffer} params.rawValue
 * @param {Record<string, string>} [params.headers]
 * @param {number} [params.timestampMs]
 */
export function createStreamRecord({
  sourceType = 'local-broker',
  topic,
  partition,
  offset,
  key = null,
  rawValue,
  headers = {},
  timestampMs = Date.now(),
}) {
  const payloadText = Buffer.isBuffer(rawValue)
    ? rawValue.toString('utf8')
    : typeof rawValue === 'string'
      ? rawValue
      : JSON.stringify(rawValue);

  return {
    recordId: `${topic}:${partition}:${offset}`,
    sourceType,
    topic,
    partition,
    offset,
    key,
    rawValue: payloadText,
    headers,
    timestampMs,
    checksum: crypto.createHash('sha256').update(payloadText).digest('hex').slice(0, 16),
  };
}
