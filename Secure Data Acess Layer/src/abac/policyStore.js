import fs from 'node:fs';
import path from 'node:path';
import { SUPPORTED_OPERATORS } from './conditionEvaluator.js';
import { NotFoundError, ValidationError } from '../dal/errors.js';

/**
 * Configurable ABAC Policy Store backed by SQLite and seeded from JSON config.
 * Keeps authorization rules decoupled from application logic.
 */
export class PolicyStore {
  constructor(db, seedFilePath) {
    this.db = db;
    this.seedFilePath = seedFilePath;
  }

  ensureSeeded() {
    const countRow = this.db.prepare('SELECT COUNT(*) AS count FROM policies').get();
    if (countRow.count === 0) {
      this.resetToSeed();
    }
  }

  resetToSeed() {
    const raw = fs.readFileSync(this.seedFilePath, 'utf-8');
    const parsed = JSON.parse(raw);
    const policies = Array.isArray(parsed.policies) ? parsed.policies : [];

    this.db.exec('DELETE FROM policies');
    const stmt = this.db.prepare(`
      INSERT INTO policies (id, name, description, effect, priority, enabled, conditions_json, obligations_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const now = new Date().toISOString();
    for (const p of policies) {
      this.validatePolicy(p);
      stmt.run(
        p.id,
        p.name,
        p.description || '',
        p.effect,
        Number(p.priority ?? 50),
        p.enabled === false ? 0 : 1,
        JSON.stringify(p.conditions),
        JSON.stringify(p.obligations || {}),
        now,
        now
      );
    }

    return this.getAllPolicies();
  }

  getAllPolicies() {
    const rows = this.db
      .prepare('SELECT * FROM policies ORDER BY priority DESC, id ASC')
      .all();
    return rows.map(mapRowToPolicy);
  }

  getEnabledPolicies() {
    const rows = this.db
      .prepare('SELECT * FROM policies WHERE enabled = 1 ORDER BY priority DESC, id ASC')
      .all();
    return rows.map(mapRowToPolicy);
  }

  getPolicyById(id) {
    const row = this.db.prepare('SELECT * FROM policies WHERE id = ?').get(id);
    if (!row) {
      throw new NotFoundError(`Policy "${id}" not found.`);
    }
    return mapRowToPolicy(row);
  }

  createPolicy(input) {
    const id = input.id?.trim() || `pol-${input.effect?.toLowerCase() || 'custom'}-${Date.now()}`;
    const candidate = {
      id,
      name: input.name?.trim(),
      description: input.description?.trim() || '',
      effect: input.effect,
      priority: Number(input.priority ?? 50),
      enabled: input.enabled !== false,
      conditions: input.conditions,
      obligations: input.obligations || {}
    };

    this.validatePolicy(candidate);

    const existing = this.db.prepare('SELECT id FROM policies WHERE id = ?').get(candidate.id);
    if (existing) {
      throw new ValidationError(`Policy with id "${candidate.id}" already exists.`);
    }

    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO policies (id, name, description, effect, priority, enabled, conditions_json, obligations_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        candidate.id,
        candidate.name,
        candidate.description,
        candidate.effect,
        candidate.priority,
        candidate.enabled ? 1 : 0,
        JSON.stringify(candidate.conditions),
        JSON.stringify(candidate.obligations),
        now,
        now
      );

    return this.getPolicyById(candidate.id);
  }

  updatePolicy(id, patch) {
    const existing = this.getPolicyById(id);
    const updated = {
      ...existing,
      name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
      description: patch.description !== undefined ? String(patch.description).trim() : existing.description,
      effect: patch.effect !== undefined ? patch.effect : existing.effect,
      priority: patch.priority !== undefined ? Number(patch.priority) : existing.priority,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
      conditions: patch.conditions !== undefined ? patch.conditions : existing.conditions,
      obligations: patch.obligations !== undefined ? patch.obligations : existing.obligations
    };

    this.validatePolicy(updated);

    const now = new Date().toISOString();
    this.db
      .prepare(`
        UPDATE policies
        SET name = ?, description = ?, effect = ?, priority = ?, enabled = ?, conditions_json = ?, obligations_json = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        updated.name,
        updated.description,
        updated.effect,
        updated.priority,
        updated.enabled ? 1 : 0,
        JSON.stringify(updated.conditions),
        JSON.stringify(updated.obligations),
        now,
        id
      );

    return this.getPolicyById(id);
  }

  deletePolicy(id) {
    this.getPolicyById(id);
    this.db.prepare('DELETE FROM policies WHERE id = ?').run(id);
    return { deleted: true, id };
  }

  validatePolicy(policy) {
    if (!policy.name || typeof policy.name !== 'string') {
      throw new ValidationError('Policy name is required.');
    }
    if (!['ALLOW', 'DENY'].includes(policy.effect)) {
      throw new ValidationError('Policy effect must be "ALLOW" or "DENY".');
    }
    if (!Number.isFinite(policy.priority)) {
      throw new ValidationError('Policy priority must be a valid number.');
    }
    if (!Array.isArray(policy.conditions) || policy.conditions.length === 0) {
      throw new ValidationError('Policy must contain at least one condition.');
    }
    for (const cond of policy.conditions) {
      if (!cond.attribute || typeof cond.attribute !== 'string') {
        throw new ValidationError('Every policy condition requires an "attribute" path.');
      }
      if (!SUPPORTED_OPERATORS.includes(cond.operator)) {
        throw new ValidationError(`Unsupported operator "${cond.operator}".`);
      }
      const needsRef = cond.operator.endsWith('Attr');
      if (needsRef && !cond.valueRef) {
        throw new ValidationError(`Operator "${cond.operator}" requires "valueRef".`);
      }
      if (!needsRef && cond.value === undefined && cond.valueRef === undefined) {
        throw new ValidationError(`Condition on "${cond.attribute}" requires "value" or "valueRef".`);
      }
    }
  }
}

function mapRowToPolicy(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    effect: row.effect,
    priority: row.priority,
    enabled: row.enabled === 1,
    conditions: JSON.parse(row.conditions_json),
    obligations: JSON.parse(row.obligations_json || '{}'),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
