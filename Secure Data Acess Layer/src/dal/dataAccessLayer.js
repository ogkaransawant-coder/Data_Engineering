import { collectAttributes } from '../abac/attributeCollector.js';
import { AuthorizationError, NotFoundError, ValidationError } from './errors.js';

const TABLE_HANDLERS = {
  sales_metrics: {
    columns: ['id', 'tenant_id', 'quarter', 'region', 'product_line', 'revenue_usd', 'orders_count'],
    buildDefaultInsert: (tenantId, user) => ({
      sql: 'INSERT INTO sales_metrics (tenant_id, quarter, region, product_line, revenue_usd, orders_count) VALUES (?, ?, ?, ?, ?, ?)',
      params: [tenantId, '2026-Q4', 'NA-Central', `ABAC-Verified-${user.department}`, 185000, 112]
    }),
    buildCustomInsert: (tenantId, payload) => ({
      sql: 'INSERT INTO sales_metrics (tenant_id, quarter, region, product_line, revenue_usd, orders_count) VALUES (?, ?, ?, ?, ?, ?)',
      params: [
        tenantId,
        String(payload.quarter || '2026-Q4'),
        String(payload.region || 'NA-Central'),
        String(payload.product_line || 'Custom Metric'),
        Number(payload.revenue_usd ?? 125000),
        Number(payload.orders_count ?? 80)
      ]
    })
  },
  customer_profiles: {
    columns: ['id', 'tenant_id', 'customer_name', 'customer_email', 'ssn_last4', 'phone', 'segment', 'lifetime_value'],
    buildDefaultInsert: (tenantId) => ({
      sql: 'INSERT INTO customer_profiles (tenant_id, customer_name, customer_email, ssn_last4, phone, segment, lifetime_value) VALUES (?, ?, ?, ?, ?, ?, ?)',
      params: [tenantId, 'Jordan Test', 'j.test@example.com', '7741', '+1-415-555-0111', 'Mid-Market', 42000]
    }),
    buildCustomInsert: (tenantId, payload) => ({
      sql: 'INSERT INTO customer_profiles (tenant_id, customer_name, customer_email, ssn_last4, phone, segment, lifetime_value) VALUES (?, ?, ?, ?, ?, ?, ?)',
      params: [
        tenantId,
        String(payload.customer_name || 'New Customer'),
        String(payload.customer_email || 'customer@example.com'),
        String(payload.ssn_last4 || '0000'),
        String(payload.phone || '+1-555-0100'),
        String(payload.segment || 'Mid-Market'),
        Number(payload.lifetime_value ?? 25000)
      ]
    })
  },
  partner_benchmarks: {
    columns: ['id', 'tenant_id', 'category', 'benchmark_index', 'yoy_growth_pct', 'partner_visible'],
    buildDefaultInsert: (tenantId) => ({
      sql: 'INSERT INTO partner_benchmarks (tenant_id, category, benchmark_index, yoy_growth_pct, partner_visible) VALUES (?, ?, ?, ?, ?)',
      params: [tenantId, 'AI Security Telemetry', 121.4, 22.8, 1]
    }),
    buildCustomInsert: (tenantId, payload) => ({
      sql: 'INSERT INTO partner_benchmarks (tenant_id, category, benchmark_index, yoy_growth_pct, partner_visible) VALUES (?, ?, ?, ?, ?)',
      params: [
        tenantId,
        String(payload.category || 'Partner Category'),
        Number(payload.benchmark_index ?? 100),
        Number(payload.yoy_growth_pct ?? 10),
        payload.partner_visible === 0 ? 0 : 1
      ]
    })
  },
  tenant_configs: {
    columns: ['id', 'tenant_id', 'config_key', 'config_value', 'updated_by'],
    buildDefaultInsert: (tenantId, user) => ({
      sql: 'INSERT INTO tenant_configs (tenant_id, config_key, config_value, updated_by) VALUES (?, ?, ?, ?)',
      params: [tenantId, `abac_policy_sync_${Date.now().toString().slice(-4)}`, 'enforced_v2', user.email]
    }),
    buildCustomInsert: (tenantId, payload, user) => ({
      sql: 'INSERT INTO tenant_configs (tenant_id, config_key, config_value, updated_by) VALUES (?, ?, ?, ?)',
      params: [
        tenantId,
        String(payload.config_key || 'custom_setting'),
        String(payload.config_value || 'enabled'),
        String(payload.updated_by || user.email)
      ]
    })
  },
  financial_ledgers: {
    columns: ['id', 'tenant_id', 'fiscal_period', 'account_code', 'cost_center', 'amount_usd', 'status'],
    buildDefaultInsert: (tenantId) => ({
      sql: 'INSERT INTO financial_ledgers (tenant_id, fiscal_period, account_code, cost_center, amount_usd, status) VALUES (?, ?, ?, ?, ?, ?)',
      params: [tenantId, '2026-Q4', 'GL-6100', 'SEC-OPS', 95000, 'POSTED_IMMUTABLE']
    }),
    buildCustomInsert: (tenantId, payload) => ({
      sql: 'INSERT INTO financial_ledgers (tenant_id, fiscal_period, account_code, cost_center, amount_usd, status) VALUES (?, ?, ?, ?, ?, ?)',
      params: [
        tenantId,
        String(payload.fiscal_period || '2026-Q4'),
        String(payload.account_code || 'GL-9999'),
        String(payload.cost_center || 'GENERAL'),
        Number(payload.amount_usd ?? 10000),
        'POSTED_IMMUTABLE'
      ]
    })
  },
  rd_telemetry: {
    columns: ['id', 'tenant_id', 'cluster_id', 'experiment_tag', 'utilization_pct', 'classification'],
    buildDefaultInsert: (tenantId) => ({
      sql: 'INSERT INTO rd_telemetry (tenant_id, cluster_id, experiment_tag, utilization_pct, classification) VALUES (?, ?, ?, ?, ?)',
      params: [tenantId, 'stark-gpu-12', 'quantum-sim-v2', 88.5, 'RESTRICTED']
    }),
    buildCustomInsert: (tenantId, payload) => ({
      sql: 'INSERT INTO rd_telemetry (tenant_id, cluster_id, experiment_tag, utilization_pct, classification) VALUES (?, ?, ?, ?, ?)',
      params: [
        tenantId,
        String(payload.cluster_id || 'stark-gpu-01'),
        String(payload.experiment_tag || 'abac-test'),
        Number(payload.utilization_pct ?? 50),
        String(payload.classification || 'RESTRICTED')
      ]
    })
  }
};

/**
 * Policy Enforcement Point (PEP) + Secure Data Access Layer (DAL).
 * Intercepts every data operation, delegates authorization to the PDP,
 * logs the decision, and enforces tenant isolation & field/row obligations.
 */
export class SecureDataAccessLayer {
  constructor({ db, pdp, auditLogger }) {
    this.db = db;
    this.pdp = pdp;
    this.auditLogger = auditLogger;
  }

  getTenants() {
    return this.db.prepare('SELECT * FROM tenants ORDER BY id ASC').all();
  }

  getUsers() {
    return this.db.prepare('SELECT * FROM users ORDER BY persona ASC, name ASC').all().map(mapUserRow);
  }

  getUserById(userId) {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!row) {
      throw new NotFoundError(`User "${userId}" not found.`);
    }
    return mapUserRow(row);
  }

  getResources() {
    return this.db.prepare('SELECT * FROM resources ORDER BY tenant_id ASC, id ASC').all().map(mapResourceRow);
  }

  getResourceById(resourceId) {
    const row = this.db.prepare('SELECT * FROM resources WHERE id = ?').get(resourceId);
    if (!row) {
      throw new NotFoundError(`Resource "${resourceId}" not found.`);
    }
    return mapResourceRow(row);
  }

  /**
   * Executes a protected data access request through the ABAC authorization layer.
   */
  executeRequest({
    userId,
    resourceId,
    action,
    environment = {},
    userOverrides = {},
    resourceOverrides = {},
    payload = null,
    recordId = null
  }) {
    const startTime = performance.now();
    const user = this.getUserById(userId);
    const resource = this.getResourceById(resourceId);

    const context = collectAttributes({
      user,
      resource,
      action,
      environment,
      userOverrides,
      resourceOverrides
    });

    // Delegate authorization decision to the Policy Decision Point (PDP)
    const evaluation = this.pdp.evaluate(context);

    let dataResult = null;
    if (evaluation.decision === 'ALLOW') {
      dataResult = this.#executeAuthorizedSql({
        context,
        obligations: evaluation.obligations,
        payload,
        recordId
      });
    }

    const executionTimeMs = Number((performance.now() - startTime).toFixed(2));

    // Persist audit record for EVERY request (ALLOW or DENY)
    const auditEntry = this.auditLogger.logDecision({
      user: context.user,
      resource: context.resource,
      action: context.action,
      decision: evaluation.decision,
      matchedPolicy: evaluation.matchedPolicy,
      reason: evaluation.reason,
      environment: context.environment,
      evaluatedAttributes: context,
      executionTimeMs
    });

    if (evaluation.decision === 'DENY') {
      throw new AuthorizationError(evaluation.reason, {
        decision: 'DENY',
        matchedPolicy: evaluation.matchedPolicy,
        reason: evaluation.reason,
        evaluatedAttributes: evaluation.evaluatedAttributes,
        evaluatedPolicies: evaluation.evaluatedPolicies,
        executionTimeMs,
        auditLogId: auditEntry.id
      });
    }

    return {
      decision: 'ALLOW',
      matchedPolicy: evaluation.matchedPolicy,
      reason: evaluation.reason,
      obligationsApplied: dataResult.obligationsApplied,
      evaluatedAttributes: evaluation.evaluatedAttributes,
      evaluatedPolicies: evaluation.evaluatedPolicies,
      executionTimeMs,
      auditLogId: auditEntry.id,
      data: dataResult
    };
  }

  #executeAuthorizedSql({ context, obligations, payload, recordId }) {
    const { resource, action, user } = context;
    const handler = TABLE_HANDLERS[resource.tableName];
    if (!handler) {
      throw new ValidationError(`Unsupported analytics table "${resource.tableName}".`);
    }

    const tenantId = resource.tenantId;
    const obligationsApplied = [];

    if (action.name === 'read') {
      let sql = `SELECT * FROM ${resource.tableName} WHERE tenant_id = ?`;
      const params = [tenantId];

      // Fine-grained row-level filter obligation (e.g., partner_visible = 1)
      if (obligations.rowFilterField && handler.columns.includes(obligations.rowFilterField)) {
        sql += ` AND ${obligations.rowFilterField} = ?`;
        params.push(obligations.rowFilterValue);
        obligationsApplied.push(`Row filter: ${obligations.rowFilterField} = ${obligations.rowFilterValue}`);
      }

      sql += ' ORDER BY id ASC';
      let rows = this.db.prepare(sql).all(...params);

      // Fine-grained column-level PII masking obligation
      const shouldMaskPii =
        resource.containsPii &&
        resource.piiFields.length > 0 &&
        !user.piiAuthorized &&
        obligations.maskPiiIfUnauthorized !== false;

      if (shouldMaskPii) {
        rows = rows.map((row) => maskRowFields(row, resource.piiFields));
        obligationsApplied.push(`PII columns masked: ${resource.piiFields.join(', ')}`);
      }

      obligationsApplied.push(`Tenant isolation filter: tenant_id = '${tenantId}'`);

      return {
        operation: 'READ',
        tableName: resource.tableName,
        tenantId,
        rowCount: rows.length,
        rows,
        obligationsApplied
      };
    }

    if (action.name === 'write') {
      const insertSpec = payload
        ? handler.buildCustomInsert(tenantId, payload, user)
        : handler.buildDefaultInsert(tenantId, user);

      const info = this.db.prepare(insertSpec.sql).run(...insertSpec.params);
      const insertedRow = this.db
        .prepare(`SELECT * FROM ${resource.tableName} WHERE id = ? AND tenant_id = ?`)
        .get(info.lastInsertRowid, tenantId);

      obligationsApplied.push(`Tenant-scoped INSERT enforced (tenant_id = '${tenantId}')`);

      return {
        operation: 'WRITE',
        tableName: resource.tableName,
        tenantId,
        insertedId: Number(info.lastInsertRowid),
        rowCount: 1,
        rows: insertedRow ? [insertedRow] : [],
        obligationsApplied
      };
    }

    if (action.name === 'delete') {
      let targetRow;
      if (recordId !== null && recordId !== undefined) {
        targetRow = this.db
          .prepare(`SELECT * FROM ${resource.tableName} WHERE id = ? AND tenant_id = ?`)
          .get(Number(recordId), tenantId);
      } else {
        targetRow = this.db
          .prepare(`SELECT * FROM ${resource.tableName} WHERE tenant_id = ? ORDER BY id DESC LIMIT 1`)
          .get(tenantId);
      }

      if (!targetRow) {
        return {
          operation: 'DELETE',
          tableName: resource.tableName,
          tenantId,
          deletedCount: 0,
          rows: [],
          obligationsApplied: [`Tenant-scoped DELETE checked (tenant_id = '${tenantId}'); no matching rows remained`]
        };
      }

      const info = this.db
        .prepare(`DELETE FROM ${resource.tableName} WHERE id = ? AND tenant_id = ?`)
        .run(targetRow.id, tenantId);

      obligationsApplied.push(`Tenant-scoped DELETE enforced (tenant_id = '${tenantId}', id = ${targetRow.id})`);

      return {
        operation: 'DELETE',
        tableName: resource.tableName,
        tenantId,
        deletedCount: info.changes,
        rows: [targetRow],
        obligationsApplied
      };
    }

    throw new ValidationError(`Unsupported action "${action.name}".`);
  }
}

function maskRowFields(row, piiFields) {
  const masked = { ...row };
  for (const field of piiFields) {
    if (!Object.prototype.hasOwnProperty.call(masked, field)) {
      continue;
    }
    const val = String(masked[field] ?? '');
    if (field.includes('email') && val.includes('@')) {
      const [local, domain] = val.split('@');
      masked[field] = `${local[0] || '*'}***@${domain}`;
    } else if (field.includes('phone') && val.length >= 4) {
      masked[field] = `***-***-${val.slice(-4)}`;
    } else {
      masked[field] = '****';
    }
  }
  return masked;
}

function mapUserRow(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    persona: row.persona,
    primaryTenantId: row.primary_tenant_id,
    assignedTenants: JSON.parse(row.assigned_tenants_json),
    department: row.department,
    clearanceLevel: row.clearance_level,
    mfaVerified: row.mfa_verified === 1,
    accountStatus: row.account_status,
    piiAuthorized: row.pii_authorized === 1,
    canAdministerTenant: row.can_administer_tenant === 1,
    contractActive: row.contract_active === 1,
    authorizedDatasets: JSON.parse(row.authorized_datasets_json)
  };
}

function mapResourceRow(row) {
  return {
    id: row.id,
    name: row.name,
    tableName: row.table_name,
    tenantId: row.tenant_id,
    datasetId: row.dataset_id,
    resourceType: row.resource_type,
    sensitivity: row.sensitivity,
    minClearance: row.min_clearance,
    ownerDepartment: row.owner_department,
    containsPii: row.contains_pii === 1,
    piiFields: JSON.parse(row.pii_fields_json),
    partnerAccessible: row.partner_accessible === 1,
    immutable: row.immutable === 1,
    writeProtected: row.write_protected === 1,
    description: row.description
  };
}
