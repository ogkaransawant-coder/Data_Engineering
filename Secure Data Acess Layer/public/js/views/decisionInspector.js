import { icons } from '../icons.js';
import { escapeHtml } from '../state.js';

export function renderDecisionInspector(mountEl, evaluation) {
  if (!evaluation) {
    mountEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">${icons.database} Real-Time PDP Decision &amp; Data Access Result</h2>
      </div>
      <div class="empty-state">
        <p>Select a user persona, resource, action, and environmental context on the left (or click a scenario preset above), then run <strong>Evaluate ABAC Policy &amp; Execute Data Access</strong>.</p>
      </div>
    `;
    return;
  }

  const isAllow = evaluation.decision === 'ALLOW';
  const matched = evaluation.matchedPolicy;
  const attrs = evaluation.evaluatedAttributes || {};
  const obligations = evaluation.obligationsApplied || [];
  const trace = evaluation.evaluatedPolicies || [];

  mountEl.innerHTML = `
    <div class="panel-header">
      <h2 class="panel-title">${icons.database} Real-Time PDP Decision &amp; Data Access Result</h2>
      <span class="badge ${isAllow ? 'allow' : 'deny'}">HTTP ${evaluation.httpStatus || (isAllow ? 200 : 403)}</span>
    </div>

    <!-- Decision Banner -->
    <div class="verdict-banner ${isAllow ? 'allow' : 'deny'}">
      <div class="verdict-top">
        <span class="verdict-badge">
          ${isAllow ? icons.checkCircle : icons.xCircle}
          <span>DECISION: ${escapeHtml(evaluation.decision)}</span>
        </span>
        <span class="verdict-meta">
          ${evaluation.executionTimeMs ?? 0} ms &bull; Audit ID: ${escapeHtml(evaluation.auditLogId || 'N/A')}
        </span>
      </div>
      <p class="verdict-reason">${escapeHtml(evaluation.reason)}</p>
      <div class="verdict-policy-line">
        <strong>Matched Policy:</strong>
        ${matched
          ? `<span class="mono">${escapeHtml(matched.name)} (${escapeHtml(matched.id)}, ${escapeHtml(matched.effect)}, priority ${matched.priority})</span>`
          : '<span class="mono">None — Default Deny enforced</span>'}
      </div>
      ${obligations.length > 0 ? `
        <div class="obligations-list">
          ${obligations.map((ob) => `<span class="obligation-tag">${escapeHtml(ob)}</span>`).join('')}
        </div>
      ` : ''}
    </div>

    <!-- Data Layer Result or Enforcement Block -->
    <div style="margin-bottom: 16px;">
      <h3 class="form-section-title" style="margin-bottom: 8px;">Data Access Layer Output</h3>
      ${renderDataSection(evaluation)}
    </div>

    <!-- Evaluated Attributes across all 4 ABAC Categories -->
    <div style="margin-bottom: 16px;">
      <h3 class="form-section-title" style="margin-bottom: 8px;">Evaluated Attributes (4 Categories)</h3>
      <div class="attr-categories-grid">
        ${renderAttrCard('User Attributes', {
          id: attrs.user?.id,
          persona: attrs.user?.persona,
          department: attrs.user?.department,
          assignedTenants: Array.isArray(attrs.user?.assignedTenants) ? attrs.user.assignedTenants.join(', ') : '',
          clearanceLevel: attrs.user?.clearanceLevel,
          mfaVerified: attrs.user?.mfaVerified,
          piiAuthorized: attrs.user?.piiAuthorized,
          canAdministerTenant: attrs.user?.canAdministerTenant,
          accountStatus: attrs.user?.accountStatus,
          authorizedDatasets: Array.isArray(attrs.user?.authorizedDatasets) ? attrs.user.authorizedDatasets.join(', ') || 'none' : ''
        })}
        ${renderAttrCard('Resource Attributes', {
          id: attrs.resource?.id,
          tableName: attrs.resource?.tableName,
          tenantId: attrs.resource?.tenantId,
          resourceType: attrs.resource?.resourceType,
          sensitivity: attrs.resource?.sensitivity,
          minClearance: attrs.resource?.minClearance,
          ownerDepartment: attrs.resource?.ownerDepartment,
          containsPii: attrs.resource?.containsPii,
          immutable: attrs.resource?.immutable,
          partnerAccessible: attrs.resource?.partnerAccessible
        })}
        ${renderAttrCard('Action Attributes', {
          name: attrs.action?.name,
          isMutating: attrs.action?.isMutating,
          isDestructive: attrs.action?.isDestructive
        })}
        ${renderAttrCard('Environment Attributes', {
          networkZone: attrs.environment?.networkZone,
          hourOfDay: `${attrs.environment?.hourOfDay}:00`,
          isBusinessHours: attrs.environment?.isBusinessHours,
          deviceTrusted: attrs.environment?.deviceTrusted,
          riskScore: attrs.environment?.riskScore,
          country: attrs.environment?.country
        })}
      </div>
    </div>

    <!-- Policy Evaluation Trace -->
    <div>
      <h3 class="form-section-title" style="margin-bottom: 8px;">Policy Evaluation Trace (${trace.length} Active Policies Evaluated)</h3>
      <div class="trace-list">
        ${trace.map((p) => {
          const passedCount = p.conditionResults.filter((c) => c.passed).length;
          const totalCount = p.conditionResults.length;
          const itemClass = p.matched ? (p.effect === 'ALLOW' ? 'matched-allow' : 'matched-deny') : '';
          return `
            <details class="trace-item ${itemClass}" ${p.matched ? 'open' : ''}>
              <summary>
                <span>
                  <span class="badge ${p.effect === 'ALLOW' ? 'allow' : 'deny'}" style="margin-right: 6px;">${p.effect}</span>
                  ${escapeHtml(p.name)}
                  <span class="mono" style="color: var(--text-muted); font-weight: 400; font-size: 0.74rem;">(${escapeHtml(p.id)}, p:${p.priority})</span>
                </span>
                <span class="badge ${p.matched ? (p.effect === 'ALLOW' ? 'allow' : 'deny') : 'neutral'}">
                  ${p.matched ? 'MATCHED' : `${passedCount}/${totalCount} conds`}
                </span>
              </summary>
              <div class="trace-conditions">
                ${p.conditionResults.map((c) => `
                  <div class="cond-row">
                    <span>
                      <strong>${escapeHtml(c.attribute)}</strong>
                      ${escapeHtml(c.operator)}
                      ${c.valueRef ? `<em>${escapeHtml(c.valueRef)}</em> (${escapeHtml(JSON.stringify(c.expected))})` : escapeHtml(JSON.stringify(c.expected))}
                      &rarr; actual: <strong>${escapeHtml(JSON.stringify(c.actual))}</strong>
                    </span>
                    <span class="cond-status ${c.passed ? 'pass' : 'fail'}">${c.passed ? 'PASS' : 'FAIL'}</span>
                  </div>
                `).join('')}
              </div>
            </details>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderDataSection(evaluation) {
  if (evaluation.decision !== 'ALLOW' || !evaluation.data) {
    return `
      <div class="form-section" style="border-color: var(--deny-border); margin-bottom: 0;">
        <div style="display: flex; align-items: center; gap: 8px; color: var(--deny-fg); font-weight: 600; font-size: 0.86rem;">
          ${icons.lock}
          <span>Query Intercepted: SQLite execution blocked prior to database access (403 Forbidden).</span>
        </div>
      </div>
    `;
  }

  const data = evaluation.data;
  const rows = data.rows || [];

  if (rows.length === 0) {
    return `
      <div class="form-section" style="margin-bottom: 0;">
        <p style="margin: 0; font-size: 0.84rem; color: var(--text-secondary);">
          Operation <strong>${escapeHtml(data.operation)}</strong> succeeded on table <span class="mono">${escapeHtml(data.tableName)}</span> (0 rows returned/affected).
        </p>
      </div>
    `;
  }

  const columns = Object.keys(rows[0]);
  return `
    <div style="margin-bottom: 6px; font-size: 0.8rem; color: var(--text-secondary);">
      Operation: <strong>${escapeHtml(data.operation)}</strong> &bull;
      Table: <span class="mono">${escapeHtml(data.tableName)}</span> &bull;
      Tenant Scope: <span class="mono">${escapeHtml(data.tenantId)}</span> &bull;
      Rows: <strong>${rows.length}</strong>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            ${columns.map((col) => `<th>${escapeHtml(col)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${rows.map((row) => `
            <tr>
              ${columns.map((col) => `<td class="mono">${escapeHtml(row[col])}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderAttrCard(title, obj) {
  return `
    <div class="attr-box">
      <h4>${escapeHtml(title)}</h4>
      <div class="kv-list">
        ${Object.entries(obj).map(([k, v]) => `
          <span class="kv-key">${escapeHtml(k)}</span>
          <span class="kv-val">${escapeHtml(v === undefined ? 'undefined' : String(v))}</span>
        `).join('')}
      </div>
    </div>
  `;
}
