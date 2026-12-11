import { icons } from '../icons.js';
import { escapeHtml } from '../state.js';

export function renderKpiBar(mountEl, headerPillEl, metrics) {
  const total = metrics.totalRequests || 0;
  const allowed = metrics.allowedRequests || 0;
  const denied = metrics.deniedRequests || 0;
  const allowPct = total > 0 ? Math.round((allowed / total) * 100) : 0;
  const denyPct = total > 0 ? Math.round((denied / total) * 100) : 0;
  const isEnforcing = metrics.pdpStatus === 'ENFORCING';

  if (headerPillEl) {
    headerPillEl.className = `pdp-pill ${isEnforcing ? '' : 'degraded'}`;
    headerPillEl.innerHTML = `
      <span class="pulse-dot" aria-hidden="true"></span>
      <span>PDP: ${escapeHtml(metrics.pdpStatus)} (${metrics.enabledPolicies}/${metrics.totalPolicies} policies)</span>
    `;
  }

  mountEl.innerHTML = `
    <article class="kpi-card">
      <div class="kpi-head">
        <span>Total Access Requests</span>
        <span class="kpi-icon">${icons.activity}</span>
      </div>
      <div class="kpi-value">${total}</div>
      <div class="kpi-meta">Persisted in SQLite audit log</div>
    </article>

    <article class="kpi-card">
      <div class="kpi-head">
        <span>Allowed Requests</span>
        <span class="kpi-icon allow">${icons.checkCircle}</span>
      </div>
      <div class="kpi-value allow">${allowed}</div>
      <div class="kpi-meta">${allowPct}% authorization pass rate</div>
    </article>

    <article class="kpi-card">
      <div class="kpi-head">
        <span>Denied Requests</span>
        <span class="kpi-icon deny">${icons.xCircle}</span>
      </div>
      <div class="kpi-value deny">${denied}</div>
      <div class="kpi-meta">${denyPct}% blocked by PDP</div>
    </article>

    <article class="kpi-card">
      <div class="kpi-head">
        <span>Active Users</span>
        <span class="kpi-icon">${icons.users}</span>
      </div>
      <div class="kpi-value">${metrics.activeUsers}</div>
      <div class="kpi-meta">3 personas across 3 tenants</div>
    </article>

    <article class="kpi-card">
      <div class="kpi-head">
        <span>Policy Evaluation Status</span>
        <span class="kpi-icon ${isEnforcing ? 'allow' : ''}">${icons.shield}</span>
      </div>
      <div class="kpi-value" style="font-size: 1.15rem; padding-top: 4px;">${escapeHtml(metrics.pdpStatus)}</div>
      <div class="kpi-meta">${metrics.enabledPolicies} of ${metrics.totalPolicies} ABAC policies active</div>
    </article>
  `;
}
