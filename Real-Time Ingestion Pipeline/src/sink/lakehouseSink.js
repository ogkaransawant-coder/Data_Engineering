import fs from 'node:fs';
import path from 'node:path';

/**
 * Partitioned Lakehouse Sink writing immutable NDJSON part files organized by
 * Hive-style partitions (`dt=YYYY-MM-DD/schema_v=N/part-<batchId>.ndjson`) plus
 * an append-only `_manifest.ndjson` transaction commit log.
 */
export class JsonlLakehouseSink {
  /**
   * @param {string} baseDir
   */
  constructor(baseDir) {
    this.baseDir = path.resolve(baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
    this.manifestPath = path.join(this.baseDir, '_manifest.ndjson');
  }

  /**
   * Persists records into partitioned lakehouse files and appends a commit entry.
   * @param {string} batchId
   * @param {Array<Record<string, unknown>>} records
   */
  writeBatch(batchId, records) {
    if (records.length === 0) return [];

    // Group records by event_date and schema_version partition
    const partitions = new Map();
    for (const rec of records) {
      const partKey = `dt=${rec.event_date}/schema_v=${rec.schema_version}`;
      if (!partitions.has(partKey)) {
        partitions.set(partKey, []);
      }
      partitions.get(partKey).push(rec);
    }

    const writtenFiles = [];
    for (const [partKey, rows] of partitions.entries()) {
      const partDir = path.join(this.baseDir, ...partKey.split('/'));
      fs.mkdirSync(partDir, { recursive: true });
      const fileName = `part-${batchId}.ndjson`;
      const filePath = path.join(partDir, fileName);
      const body = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
      fs.writeFileSync(filePath, body, 'utf8');
      writtenFiles.push({
        partition: partKey,
        file: path.relative(this.baseDir, filePath),
        recordCount: rows.length,
      });
    }

    const manifestEntry = {
      batchId,
      committedAt: new Date().toISOString(),
      totalRecords: records.length,
      files: writtenFiles,
    };
    fs.appendFileSync(this.manifestPath, JSON.stringify(manifestEntry) + '\n', 'utf8');
    return writtenFiles;
  }

  getManifestStats() {
    if (!fs.existsSync(this.manifestPath)) {
      return { commits: 0, totalRecords: 0, files: [] };
    }
    const entries = fs
      .readFileSync(this.manifestPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const totalRecords = entries.reduce((sum, e) => sum + e.totalRecords, 0);
    const files = entries.flatMap((e) => e.files);
    return { commits: entries.length, totalRecords, files };
  }
}
