import { icons } from '../icons.js';
import { escapeHtml } from '../state.js';

let inspectedLog = null;

export function renderAuditLogView(mountEl, state, handlers) {
  const { auditLogs, auditFilters, metadata } = state;
  const users = metadata.users || [];
  const tenants = metadata.tenants || [];

  mountEl.innerHTML = `
    <div class="panel-header">
      <h2 class="panel-title">${icons.fileText} Persistent Access Decision Audit Logs</h2>
      <span class="badge neutral">${auditLogs.length} entries shown</span>
    </div>

    <div class="toolbar">
      <input
        type="search"
        id="audit-search"
        class="control search-input"
        placeholder="Search user, tenant, resource, policy, or denial reason…"
        value="${escapeHtml(auditFilters.search)}"
        aria-label="Search audit logs"
      />
      <select id="audit-decision" class="control filter-select" aria-label="Filter by decision">
        <option value="" ${auditFilters.decision === '' ? 'selected' : ''}>All Decisions</option>
        <option value="ALLOW" ${auditFilters.decision === 'ALLOW' ? 'selected' : ''}>ALLOW Only</option>
        <option value="DENY" ${auditFilters.decision === 'DENY' ? 'selected' : ''}>DENY Only</option>
      </select>
      <select id="audit-user" class="control filter-select" aria-label="Filter by user">
        <option value="">All Users</option>
        ${users.map((u) => `
          <option value="${escapeHtml(u.id)}" ${auditFilters.userId === u.id ? 'selected' : ''}>
            ${escapeHtml(u.name)} (${escapeHtml(u.persona)})
          </option>
        `).join('')}
      </select>
      <select id="audit-tenant" class="control filter-select" aria-label="Filter by tenant">
        <option value="">All Tenants</option>
        ${tenants.map((t) => `
          <option value="${escapeHtml(t.id)}" ${auditFilters.tenantId === t.id ? 'selected' : ''}>
            ${escapeHtml(t.id)}
          </option>
        `).join('')}
      </select>
      <select id="audit-action" class="control filter-select" aria-label="Filter by action">
        <option value="">All Actions</option>
        <option value="read" ${auditFilters.action === 'read' ? 'selected' : ''}>read</option>
        <option value="write" ${auditFilters.action === 'write' ? 'selected' : ''}>write</option>
        <option value="delete" ${auditFilters.action === 'delete' ? 'selected' : ''}>delete</option>
      </select>
    </div>

    ${auditLogs.length === 0 ? `
      <div class="empty-state">
        <p>No audit log records match the current search or filter criteria.</p>
      </div>
    ` : `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Decision</th>
              <th>User / Persona</th>
              <th>Resource Tenant</th>
              <th>Resource / Table</th>
              <th>Action</th>
              <th>Matched Policy</th>
              <th>Denial Reason / Context</th>
              <th>Inspect</th>
            </tr>
          </thead>
          <tbody>
            ${auditLogs.map((log) => `
              <tr>
                <td class="mono">${escapeHtml(formatTimestamp(log.timestamp))}</td>
                <td><span class="badge ${log.decision.toLowerCase()}">${escapeHtml(log.decision)}</span></td>
                <td>
                  <strong>${escapeHtml(log.userName)}</strong>
                  <div class="mono" style="font-size: 0.72rem; color: var(--text-muted);">${escapeHtml(log.userPersona)} (${escapeHtml(log.userId)})</div>
                </td>
                <td class="mono">${escapeHtml(log.tenantId)}</td>
                <td>
                  ${escapeHtml(log.resourceName)}
                  <div class="mono" style="font-size: 0.72rem; color: var(--text-muted);">${escapeHtml(log.tableName)}</div>
                </td>
                <td class="mono">${escapeHtml(log.action.toUpperCase())}</td>
                <td class="mono">${escapeHtml(log.matchedPolicyName)}</td>
                <td style="max-width: 340px; white-space: normal;">
                  ${log.denialReason
                    ? `<span style="color: var(--deny-fg); font-size: 0.78rem;">${escapeHtml(log.denialReason)}</span>`
                    : `<span style="color: var(--text-muted); font-size: 0.78rem;">Zone: ${escapeHtml(log.environment?.networkZone || 'N/A')} &bull; Risk: ${escapeHtml(log.environment?.riskScore ?? 'N/A')}</span>`}
                </td>
                <td>
                  <button type="button" class="btn btn-secondary btn-sm" data-inspect-log="${escapeHtml(log.id)}">
                    Details
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `}

    ${inspectedLog ? renderAuditDetailModal(inspectedLog) : ''}
  `;

  const searchInput = mountEl.querySelector('#audit-search');
  let debounceTimer = null;
  searchInput.addEventListener('input', (e) => {
    const val = e.target.value;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => handlers.onFilterChange('search', val), 180);
  });

  mountEl.querySelector('#audit-decision').addEventListener('change', (e) => {
    handlers.onFilterChange('decision', e.target.value);
  });
  mountEl.querySelector('#audit-user').addEventListener('change', (e) => {
    handlers.onFilterChange('userId', e.target.value);
  });
  mountEl.querySelector('#audit-tenant').addEventListener('change', (e) => {
    handlers.onFilterChange('tenantId', e.target.value);
  });
  mountEl.querySelector('#audit-action').addEventListener('change', (e) => {
    handlers.onFilterChange('action', e.target.value);
  });

  mountEl.querySelectorAll('[data-inspect-log]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-inspect-log');
      inspectedLog = auditLogs.find((l) => l.id === id) || null;
      renderAuditLogView(mountEl, state, handlers);
    });
  });

  const closeBtn = mountEl.querySelector('#close-audit-modal');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      inspectedLog = null;
      renderAuditLogView(mountEl, state, handlers);
    });
  }

  const backdrop = mountEl.querySelector('#audit-modal-backdrop');
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        inspectedLog = null;
        renderAuditLogView(mountEl, state, handlers);
      }
    });
  }
}

function renderAuditDetailModal(log) {
  return `
    <div class="modal-backdrop" id="audit-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="audit-modal-title">
      <div class="modal-card">
        <div class="panel-header">
          <h3 class="panel-title" id="audit-modal-title">Audit Record Snapshot (${escapeHtml(log.id)})</h3>
          <button type="button" class="btn btn-secondary btn-sm" id="close-audit-modal">Close</button>
        </div>
        <p style="margin: 0 0 10px; font-size: 0.85rem;">
          <span class="badge ${log.decision.toLowerCase()}">${escapeHtml(log.decision)}</span>
          &nbsp;<strong>${escapeHtml(log.userName)}</strong> &rarr; <span class="mono">${escapeHtml(log.action)}</span> on <strong>${escapeHtml(log.resourceName)}</strong>
        </p>
        ${log.denialReason ? `<p style="color: var(--deny-fg); font-size: 0.84rem;">${escapeHtml(log.denialReason)}</p>` : ''}
        <h4 class="form-section-title" style="margin-top: 12px;">Evaluated Attributes JSON</h4>
        <pre class="mono" style="background: var(--bg-subtle); border: 1px solid var(--border-subtle); border-radius: 8px; padding: 12px; overflow-x: auto; font-size: 0.76rem; margin: 0;">${escapeHtml(JSON.stringify(log.evaluatedAttributes, null, 2))}</pre>
      </div>
    </div>
  `;
}

function formatTimestamp(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}
