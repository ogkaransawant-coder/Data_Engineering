import { createStreamRecord } from './types.js';

/**
 * Adapter wrapping the local durable PartitionedTopicBroker with standard queue operations.
 */
export class LocalBrokerAdapter {
  /**
   * @param {object} options
   * @param {import('./broker.js').PartitionedTopicBroker} options.broker
   * @param {string} options.topic
   * @param {string} options.consumerGroup
   */
  constructor({ broker, topic, consumerGroup }) {
    this.name = 'local-broker';
    this.broker = broker;
    this.topic = topic;
    this.consumerGroup = consumerGroup;
    this.readCursors = {};
  }

  async connect() {
    this.broker.ensureTopic(this.topic);
    const committed = this.broker.getCommittedOffsets(this.topic, this.consumerGroup);
    for (const [p, offset] of Object.entries(committed)) {
      this.readCursors[p] = offset;
    }
  }

  async poll(maxRecords = 25) {
    const records = this.broker.poll(
      this.topic,
      this.consumerGroup,
      maxRecords,
      this.readCursors
    );
    for (const rec of records) {
      this.readCursors[rec.partition] = rec.offset + 1;
    }
    return records;
  }

  async commit(partitionOffsets) {
    return this.broker.commitOffsets(this.topic, this.consumerGroup, partitionOffsets);
  }

  async publish(topic, messages) {
    return this.broker.produce(topic, messages);
  }

  async metrics() {
    return this.broker.getTopicMetrics(this.topic, this.consumerGroup);
  }

  async disconnect() {}
}

/**
 * Apache Kafka consumer adapter contract.
 * Normalizes kafkajs / librdkafka batch messages into unified StreamRecords and
 * delegates commit/publish calls to the injected Kafka client or fails cleanly if unconfigured.
 */
export class KafkaQueueAdapter {
  /**
   * @param {object} options
   * @param {string} options.topic
   * @param {string} options.consumerGroup
   * @param {object} [options.kafkaConsumer] - Optional kafkajs consumer instance
   * @param {object} [options.kafkaProducer] - Optional kafkajs producer instance
   */
  constructor({ topic, consumerGroup, kafkaConsumer = null, kafkaProducer = null }) {
    this.name = 'kafka';
    this.topic = topic;
    this.consumerGroup = consumerGroup;
    this.kafkaConsumer = kafkaConsumer;
    this.kafkaProducer = kafkaProducer;
    this.buffer = [];
  }

  /**
   * Converts a native Kafka message envelope into a unified StreamRecord.
   */
  static fromKafkaMessage({ topic, partition, message }) {
    const headers = {};
    if (message.headers) {
      for (const [k, v] of Object.entries(message.headers)) {
        headers[k] = Buffer.isBuffer(v) ? v.toString('utf8') : String(v);
      }
    }
    return createStreamRecord({
      sourceType: 'kafka',
      topic,
      partition,
      offset: Number(message.offset),
      key: message.key ? message.key.toString('utf8') : null,
      rawValue: message.value,
      headers,
      timestampMs: message.timestamp ? Number(message.timestamp) : Date.now(),
    });
  }

  async connect() {
    if (!this.kafkaConsumer) {
      throw new Error(
        'KafkaQueueAdapter requires an initialized kafkaConsumer when running in live Kafka mode.'
      );
    }
    await this.kafkaConsumer.connect();
    await this.kafkaConsumer.subscribe({ topic: this.topic, fromBeginning: false });
  }

  enqueueKafkaMessage(envelope) {
    this.buffer.push(KafkaQueueAdapter.fromKafkaMessage(envelope));
  }

  async poll(maxRecords = 25) {
    return this.buffer.splice(0, maxRecords);
  }

  async commit(partitionOffsets) {
    if (!this.kafkaConsumer?.commitOffsets) return partitionOffsets;
    const offsets = Object.entries(partitionOffsets).map(([partition, offset]) => ({
      topic: this.topic,
      partition: Number(partition),
      offset: String(offset),
    }));
    await this.kafkaConsumer.commitOffsets(offsets);
    return partitionOffsets;
  }

  async publish(topic, messages) {
    if (!this.kafkaProducer) return [];
    return this.kafkaProducer.send({
      topic,
      messages: messages.map((m) => ({
        key: m.key ?? null,
        value: typeof m.value === 'string' ? m.value : JSON.stringify(m.value),
        headers: m.headers ?? {},
      })),
    });
  }

  async disconnect() {
    if (this.kafkaConsumer?.disconnect) await this.kafkaConsumer.disconnect();
    if (this.kafkaProducer?.disconnect) await this.kafkaProducer.disconnect();
  }
}

/**
 * AWS Kinesis Data Streams adapter contract.
 * Maps shard records (SequenceNumber, PartitionKey, Data) into unified StreamRecords.
 */
export class KinesisQueueAdapter {
  /**
   * @param {object} options
   * @param {string} options.streamName
   * @param {string} options.consumerGroup
   */
  constructor({ streamName, consumerGroup }) {
    this.name = 'kinesis';
    this.streamName = streamName;
    this.consumerGroup = consumerGroup;
    this.buffer = [];
    this.checkpoints = {};
  }

  static fromKinesisRecord({ streamName, shardId, record }) {
    const rawValue = Buffer.isBuffer(record.Data)
      ? record.Data
      : Buffer.from(record.Data, 'base64');
    return createStreamRecord({
      sourceType: 'kinesis',
      topic: streamName,
      partition: shardId,
      offset: record.SequenceNumber,
      key: record.PartitionKey ?? null,
      rawValue,
      timestampMs: record.ApproximateArrivalTimestamp
        ? new Date(record.ApproximateArrivalTimestamp).getTime()
        : Date.now(),
    });
  }

  async connect() {}

  enqueueKinesisRecord(envelope) {
    this.buffer.push(KinesisQueueAdapter.fromKinesisRecord(envelope));
  }

  async poll(maxRecords = 25) {
    return this.buffer.splice(0, maxRecords);
  }

  async commit(shardCheckpoints) {
    Object.assign(this.checkpoints, shardCheckpoints);
    return this.checkpoints;
  }

  async publish() {
    return [];
  }

  async disconnect() {}
}
