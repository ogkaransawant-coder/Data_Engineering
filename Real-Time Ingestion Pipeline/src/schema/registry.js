import crypto from 'node:crypto';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { checkSchemaCompatibility } from './compatibility.js';

/**
 * Computes a deterministic fingerprint for a schema definition so identical
 * schema structures map to the same digest regardless of property ordering.
 */
export function computeSchemaFingerprint(schema) {
  const orderedFields = Object.keys(schema.fields ?? {})
    .sort()
    .reduce((acc, key) => {
      const f = schema.fields[key];
      acc[key] = {
        type: f.type,
        required: Boolean(f.required),
        nullable: f.nullable !== false,
      };
      return acc;
    }, {});

  const canonical = JSON.stringify({
    subject: schema.subject,
    requiredFields: [...(schema.requiredFields ?? [])].sort(),
    fields: orderedFields,
  });

  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/**
 * Versioned Schema Registry supporting compatibility enforcement (BACKWARD, FORWARD,
 * FULL, NONE), automatic additive schema evolution, and persistent audit logging.
 */
export class SchemaRegistry extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} [options.compatibilityMode='BACKWARD']
   * @param {boolean} [options.autoEvolveAdditiveFields=true]
   * @param {object|null} [options.store=null] - Optional persistence store (SQLite warehouse)
   */
  constructor({
    compatibilityMode = 'BACKWARD',
    autoEvolveAdditiveFields = true,
    store = null,
  } = {}) {
    super();
    this.compatibilityMode = compatibilityMode;
    this.autoEvolveAdditiveFields = autoEvolveAdditiveFields;
    this.store = store;
    this.subjects = new Map();
    this.evolutionHistory = [];
  }

  loadBaselineFromFile(filePath) {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const mode = raw.compatibility ?? this.compatibilityMode;
    this.compatibilityMode = mode;
    return this.registerSchema(raw.subject, raw, {
      reason: 'BASELINE_BOOTSTRAP',
      compatibilityMode: mode,
    });
  }

  /**
   * Restores previously registered schema versions from persistent storage if present.
   */
  hydrateFromStore(subject) {
    if (!this.store?.listSchemas) return;
    const rows = this.store.listSchemas(subject);
    if (rows.length === 0) return;

    const versions = rows.map((r) => ({
      ...JSON.parse(r.schema_json),
      version: r.version,
      fingerprint: r.fingerprint,
      compatibility: r.compatibility_mode,
      registeredAt: r.registered_at,
    }));
    this.subjects.set(subject, versions);

    if (this.store.listSchemaEvolutionEvents) {
      this.evolutionHistory = this.store.listSchemaEvolutionEvents(subject);
    }
  }

  getLatest(subject) {
    const versions = this.subjects.get(subject);
    if (!versions || versions.length === 0) return null;
    return versions[versions.length - 1];
  }

  getVersion(subject, version) {
    const versions = this.subjects.get(subject) ?? [];
    return versions.find((v) => v.version === version) ?? null;
  }

  listVersions(subject) {
    return [...(this.subjects.get(subject) ?? [])];
  }

  /**
   * Registers a new schema version after enforcing compatibility rules.
   */
  registerSchema(subject, candidateSchema, meta = {}) {
    const versions = this.subjects.get(subject) ?? [];
    const previous = versions.length > 0 ? versions[versions.length - 1] : null;
    const fingerprint = computeSchemaFingerprint({ ...candidateSchema, subject });

    if (previous && previous.fingerprint === fingerprint) {
      return { registered: false, schema: previous, reason: 'IDENTICAL_FINGERPRINT' };
    }

    const mode = meta.compatibilityMode ?? candidateSchema.compatibility ?? this.compatibilityMode;
    const compat = checkSchemaCompatibility(previous, candidateSchema, mode);

    if (!compat.compatible) {
      const event = {
        subject,
        fromVersion: previous?.version ?? 0,
        toVersion: null,
        eventType: 'SCHEMA_COMPATIBILITY_REJECTED',
        compatibilityMode: mode,
        details: { breakingReasons: compat.breakingReasons, reason: meta.reason },
        timestamp: new Date().toISOString(),
      };
      this.evolutionHistory.push(event);
      this.store?.recordSchemaEvolution?.(event);
      this.emit('schemaRejected', event);

      const err = new Error(
        `Schema compatibility check failed (${mode}): ${compat.breakingReasons.join('; ')}`
      );
      err.code = 'SCHEMA_INCOMPATIBLE';
      err.compatibilityResult = compat;
      throw err;
    }

    const nextVersion = previous ? previous.version + 1 : candidateSchema.version ?? 1;
    const registeredAt = new Date().toISOString();

    const storedSchema = {
      ...candidateSchema,
      subject,
      version: nextVersion,
      compatibility: mode,
      fingerprint,
      registeredAt,
    };

    versions.push(storedSchema);
    this.subjects.set(subject, versions);
    this.store?.saveSchemaVersion?.(storedSchema);

    const evolutionEvent = {
      subject,
      fromVersion: previous?.version ?? 0,
      toVersion: nextVersion,
      eventType: previous ? 'SCHEMA_EVOLVED' : 'SCHEMA_REGISTERED',
      compatibilityMode: mode,
      details: {
        reason: meta.reason ?? 'MANUAL_REGISTRATION',
        addedFields: meta.addedFields ?? [],
        nonBreakingChanges: compat.nonBreakingChanges,
        fingerprint,
      },
      timestamp: registeredAt,
    };

    this.evolutionHistory.push(evolutionEvent);
    this.store?.recordSchemaEvolution?.(evolutionEvent);
    this.emit('schemaRegistered', evolutionEvent);

    return {
      registered: true,
      schema: storedSchema,
      compatibility: compat,
      evolutionEvent,
    };
  }

  /**
   * Automatically evolves the active schema when additive optional fields arrive
   * and autoEvolveAdditiveFields is enabled.
   */
  evolveWithAdditiveFields(subject, additiveFields, triggerMeta = {}) {
    const current = this.getLatest(subject);
    if (!current) {
      throw new Error(`No baseline schema registered for subject '${subject}'`);
    }

    if (!this.autoEvolveAdditiveFields) {
      return {
        evolved: false,
        compatible: false,
        reason: 'AUTO_EVOLUTION_DISABLED',
        schema: current,
      };
    }

    const nextFields = { ...current.fields };
    const addedFieldNames = [];
    for (const [name, def] of Object.entries(additiveFields)) {
      if (!nextFields[name]) {
        nextFields[name] = {
          type: def.type,
          required: false,
          nullable: true,
          description: `Auto-discovered field from stream drift (${triggerMeta.deviceId ?? 'unknown'})`,
        };
        addedFieldNames.push(name);
      }
    }

    if (addedFieldNames.length === 0) {
      return { evolved: false, compatible: true, schema: current };
    }

    const candidate = {
      ...current,
      fields: nextFields,
    };

    try {
      const result = this.registerSchema(subject, candidate, {
        reason: 'AUTO_DRIFT_EVOLUTION',
        addedFields: addedFieldNames,
        compatibilityMode: this.compatibilityMode,
      });
      return {
        evolved: result.registered,
        compatible: true,
        schema: result.schema,
        addedFields: addedFieldNames,
        evolutionEvent: result.evolutionEvent,
      };
    } catch (err) {
      return {
        evolved: false,
        compatible: false,
        reason: err.message,
        schema: current,
      };
    }
  }
}
