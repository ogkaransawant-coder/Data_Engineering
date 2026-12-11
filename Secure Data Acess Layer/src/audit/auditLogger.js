/**
 * Persistent Audit Logger backed by SQLite.
 * Records every ABAC decision (ALLOW and DENY) with complete attribute and policy context.
 */
export class AuditLogger {
  constructor(db) {
    this.db = db;
  }

  logDecision({
    user,
    resource,
    action,
    decision,
    matchedPolicy,
    reason,
    environment,
    evaluatedAttributes,
    executionTimeMs = 0,
    timestamp = new Date().toISOString()
  }) {
    const id = `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    this.db
      .prepare(`
        INSERT INTO audit_logs (
          id, timestamp, user_id, user_name, user_persona, user_tenant_id,
          tenant_id, resource_id, resource_name, table_name, action,
          decision, matched_policy_id, matched_policy_name, denial_reason,
          environment_json, evaluated_attributes_json, execution_time_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        timestamp,
        user.id,
        user.name,
        user.persona,
        user.primaryTenantId,
        resource.tenantId,
        resource.id,
        resource.name,
        resource.tableName,
        action.name,
        decision,
        matchedPolicy ? matchedPolicy.id : null,
        matchedPolicy ? matchedPolicy.name : 'Default Deny (No Match)',
        decision === 'DENY' ? reason : null,
        JSON.stringify(environment),
        JSON.stringify(evaluatedAttributes),
        executionTimeMs
      );

    return this.getById(id);
  }

  getById(id) {
    const row = this.db.prepare('SELECT * FROM audit_logs WHERE id = ?').get(id);
    return row ? mapAuditRow(row) : null;
  }

  queryLogs({ search = '', decision = '', userId = '', tenantId = '', action = '', limit = 100 } = {}) {
    const clauses = [];
    const params = [];

    if (decision && ['ALLOW', 'DENY'].includes(decision.toUpperCase())) {
      clauses.push('decision = ?');
      params.push(decision.toUpperCase());
    }
    if (userId) {
      clauses.push('user_id = ?');
      params.push(userId);
    }
    if (tenantId) {
      clauses.push('tenant_id = ?');
      params.push(tenantId);
    }
    if (action) {
      clauses.push('action = ?');
      params.push(action.toLowerCase());
    }
    if (search && search.trim()) {
      const term = `%${search.trim()}%`;
      clauses.push(`(
        user_name LIKE ? OR
        user_id LIKE ? OR
        user_persona LIKE ? OR
        tenant_id LIKE ? OR
        resource_name LIKE ? OR
        table_name LIKE ? OR
        matched_policy_name LIKE ? OR
        COALESCE(denial_reason, '') LIKE ?
      )`);
      params.push(term, term, term, term, term, term, term, term);
    }

    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    params.push(safeLimit);

    const rows = this.db
      .prepare(`SELECT * FROM audit_logs ${whereClause} ORDER BY timestamp DESC, rowid DESC LIMIT ?`)
      .all(...params);

    return rows.map(mapAuditRow);
  }

  getMetrics() {
    const totals = this.db
      .prepare(`
        SELECT
          COUNT(*) AS totalRequests,
          SUM(CASE WHEN decision = 'ALLOW' THEN 1 ELSE 0 END) AS allowedRequests,
          SUM(CASE WHEN decision = 'DENY' THEN 1 ELSE 0 END) AS deniedRequests
        FROM audit_logs
      `)
      .get();

    const activeUsersRow = this.db
      .prepare(`SELECT COUNT(*) AS activeUsers FROM users WHERE account_status = 'active'`)
      .get();

    const policyCounts = this.db
      .prepare(`
        SELECT
          COUNT(*) AS totalPolicies,
          SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabledPolicies
        FROM policies
      `)
      .get();

    return {
      totalRequests: Number(totals.totalRequests || 0),
      allowedRequests: Number(totals.allowedRequests || 0),
      deniedRequests: Number(totals.deniedRequests || 0),
      activeUsers: Number(activeUsersRow.activeUsers || 0),
      totalPolicies: Number(policyCounts.totalPolicies || 0),
      enabledPolicies: Number(policyCounts.enabledPolicies || 0),
      pdpStatus: Number(policyCounts.enabledPolicies || 0) > 0 ? 'ENFORCING' : 'DEFAULT_DENY_ONLY'
    };
  }
}

function mapAuditRow(row) {
  return {
    id: row.id,
    timestamp: row.timestamp,
    userId: row.user_id,
    userName: row.user_name,
    userPersona: row.user_persona,
    userTenantId: row.user_tenant_id,
    tenantId: row.tenant_id,
    resourceId: row.resource_id,
    resourceName: row.resource_name,
    tableName: row.table_name,
    action: row.action,
    decision: row.decision,
    matchedPolicyId: row.matched_policy_id,
    matchedPolicyName: row.matched_policy_name,
    denialReason: row.denial_reason,
    environment: JSON.parse(row.environment_json || '{}'),
    evaluatedAttributes: JSON.parse(row.evaluated_attributes_json || '{}'),
    executionTimeMs: row.execution_time_ms
  };
}
