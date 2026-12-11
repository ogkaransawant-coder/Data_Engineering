import { icons } from '../icons.js';
import { escapeHtml } from '../state.js';

let modalState = null;

export function renderPolicyManager(mountEl, state, handlers) {
  const { policies, policyFilter, policySearch, metadata } = state;
  const operators = metadata.supportedOperators || ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'containsAttr', 'gteAttr', 'ltAttr', 'eqAttr'];

  const filtered = policies.filter((p) => {
    if (policyFilter !== 'ALL' && p.effect !== policyFilter) return false;
    if (policySearch.trim()) {
      const q = policySearch.trim().toLowerCase();
      const hay = `${p.id} ${p.name} ${p.description} ${JSON.stringify(p.conditions)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  mountEl.innerHTML = `
    <div class="panel-header">
      <h2 class="panel-title">${icons.shield} Configurable ABAC Policy Management</h2>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <button type="button" class="btn btn-primary btn-sm" id="btn-new-policy">+ Create Policy</button>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-reset-policies">Reset Seed Policies</button>
      </div>
    </div>

    <div class="toolbar">
      <input
        type="search"
        id="policy-search"
        class="control search-input"
        placeholder="Search policies by name, ID, or attribute (e.g. riskScore, tenantId, mfaVerified)…"
        value="${escapeHtml(policySearch)}"
        aria-label="Search policies"
      />
      <select id="policy-effect-filter" class="control filter-select" aria-label="Filter policies by effect">
        <option value="ALL" ${policyFilter === 'ALL' ? 'selected' : ''}>All Effects (${policies.length})</option>
        <option value="ALLOW" ${policyFilter === 'ALLOW' ? 'selected' : ''}>ALLOW Only</option>
        <option value="DENY" ${policyFilter === 'DENY' ? 'selected' : ''}>DENY Only</option>
      </select>
    </div>

    ${filtered.length === 0 ? `
      <div class="empty-state">
        <p>No ABAC policies match the current filter.</p>
      </div>
    ` : `
      <div class="policy-grid">
        ${filtered.map((p) => `
          <article class="policy-card ${p.enabled ? '' : 'disabled'}">
            <div class="policy-card-head">
              <div>
                <h3 class="policy-card-title">${escapeHtml(p.name)}</h3>
                <div class="policy-card-id">${escapeHtml(p.id)} &bull; priority ${p.priority}</div>
              </div>
              <span class="badge ${p.effect.toLowerCase()}">${escapeHtml(p.effect)}</span>
            </div>

            <p class="policy-card-desc">${escapeHtml(p.description)}</p>

            <ul class="policy-cond-list" aria-label="Policy conditions">
              ${p.conditions.map((c) => `
                <li>
                  <strong>${escapeHtml(c.attribute)}</strong>
                  ${escapeHtml(c.operator)}
                  ${c.valueRef ? `<em>${escapeHtml(c.valueRef)}</em>` : escapeHtml(JSON.stringify(c.value))}
                </li>
              `).join('')}
            </ul>

            ${Object.keys(p.obligations || {}).length > 0 ? `
              <div class="obligations-list">
                ${Object.entries(p.obligations).map(([k, v]) => `
                  <span class="obligation-tag">${escapeHtml(k)}: ${escapeHtml(JSON.stringify(v))}</span>
                `).join('')}
              </div>
            ` : ''}

            <div class="policy-card-actions">
              <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 0.8rem; cursor: pointer;">
                <input type="checkbox" class="toggle-check" data-toggle-policy="${escapeHtml(p.id)}" ${p.enabled ? 'checked' : ''} />
                <span>${p.enabled ? 'Enabled' : 'Disabled'}</span>
              </label>

              <div style="display: flex; gap: 6px;">
                <button type="button" class="btn btn-secondary btn-sm" data-edit-policy="${escapeHtml(p.id)}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-delete-policy="${escapeHtml(p.id)}">Delete</button>
              </div>
            </div>
          </article>
        `).join('')}
      </div>
    `}

    ${modalState ? renderPolicyModal(modalState, operators) : ''}
  `;

  mountEl.querySelector('#policy-search').addEventListener('input', (e) => {
    handlers.onPolicySearch(e.target.value);
  });
  mountEl.querySelector('#policy-effect-filter').addEventListener('change', (e) => {
    handlers.onPolicyFilter(e.target.value);
  });

  mountEl.querySelector('#btn-new-policy').addEventListener('click', () => {
    modalState = {
      mode: 'create',
      policy: {
        id: '',
        name: '',
        description: '',
        effect: 'ALLOW',
        priority: 42,
        enabled: true,
        conditions: [
          { attribute: 'user.assignedTenants', operator: 'containsAttr', valueRef: 'resource.tenantId' },
          { attribute: 'action.name', operator: 'eq', value: 'read' }
        ]
      }
    };
    renderPolicyManager(mountEl, state, handlers);
  });

  mountEl.querySelector('#btn-reset-policies').addEventListener('click', () => {
    handlers.onResetPolicies();
  });

  mountEl.querySelectorAll('[data-toggle-policy]').forEach((chk) => {
    chk.addEventListener('change', (e) => {
      const id = chk.getAttribute('data-toggle-policy');
      handlers.onTogglePolicy(id, e.target.checked);
    });
  });

  mountEl.querySelectorAll('[data-edit-policy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-policy');
      const found = policies.find((p) => p.id === id);
      if (found) {
        modalState = {
          mode: 'edit',
          policy: JSON.parse(JSON.stringify(found))
        };
        renderPolicyManager(mountEl, state, handlers);
      }
    });
  });

  mountEl.querySelectorAll('[data-delete-policy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-delete-policy');
      handlers.onDeletePolicy(id);
    });
  });

  if (modalState) {
    wirePolicyModalEvents(mountEl, state, handlers);
  }
}

function renderPolicyModal(modal, operators) {
  const p = modal.policy;
  return `
    <div class="modal-backdrop" id="policy-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="policy-modal-title">
      <div class="modal-card">
        <div class="panel-header">
          <h3 class="panel-title" id="policy-modal-title">
            ${modal.mode === 'create' ? 'Create ABAC Policy' : `Edit Policy: ${escapeHtml(p.id)}`}
          </h3>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-close-policy-modal">Cancel</button>
        </div>

        <form id="policy-editor-form">
          <div class="field-row">
            <div class="field-group">
              <label class="field-label" for="pol-name">Policy Name</label>
              <input type="text" id="pol-name" class="control" required value="${escapeHtml(p.name)}" placeholder="e.g. Allow Weekend Export for Admins" />
            </div>
            <div class="field-group">
              <label class="field-label" for="pol-id">Policy ID (optional on create)</label>
              <input type="text" id="pol-id" class="control" value="${escapeHtml(p.id)}" ${modal.mode === 'edit' ? 'readonly' : ''} placeholder="pol-custom-01" />
            </div>
          </div>

          <div class="field-group" style="margin-top: 8px;">
            <label class="field-label" for="pol-desc">Description</label>
            <input type="text" id="pol-desc" class="control" value="${escapeHtml(p.description)}" placeholder="Explain when this policy applies" />
          </div>

          <div class="field-row" style="margin-top: 8px;">
            <div class="field-group">
              <label class="field-label" for="pol-effect">Effect</label>
              <select id="pol-effect" class="control">
                <option value="ALLOW" ${p.effect === 'ALLOW' ? 'selected' : ''}>ALLOW</option>
                <option value="DENY" ${p.effect === 'DENY' ? 'selected' : ''}>DENY</option>
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="pol-priority">Priority (higher evaluated first)</label>
              <input type="number" id="pol-priority" class="control" value="${Number(p.priority)}" />
            </div>
          </div>

          <div style="margin-top: 14px;">
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
              <label class="field-label">Conditions (ALL must pass)</label>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-add-condition">+ Add Condition</button>
            </div>

            <div id="cond-rows-container">
              ${p.conditions.map((c, idx) => `
                <div class="cond-builder-row" data-cond-index="${idx}">
                  <input type="text" class="control cond-attr" value="${escapeHtml(c.attribute)}" placeholder="e.g. user.clearanceLevel" aria-label="Attribute path" />
                  <select class="control cond-op" aria-label="Operator">
                    ${operators.map((op) => `<option value="${escapeHtml(op)}" ${c.operator === op ? 'selected' : ''}>${escapeHtml(op)}</option>`).join('')}
                  </select>
                  <input type="text" class="control cond-val" value="${escapeHtml(c.valueRef ? c.valueRef : formatEditableValue(c.value))}" placeholder="value or resource.tenantId" aria-label="Expected value" />
                  <button type="button" class="btn btn-danger btn-sm" data-remove-cond="${idx}" ${p.conditions.length <= 1 ? 'disabled' : ''}>&times;</button>
                </div>
              `).join('')}
            </div>
            <p style="margin: 6px 0 0; font-size: 0.74rem; color: var(--text-muted);">
              Tip: For <code>*Attr</code> operators (like <code>containsAttr</code>, <code>gteAttr</code>), enter an attribute path in the value column (e.g. <code>resource.tenantId</code>). For arrays (<code>in</code>), use JSON or comma-separated values.
            </p>
          </div>

          <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px;">
            <button type="submit" class="btn btn-primary">${modal.mode === 'create' ? 'Save New Policy' : 'Update Policy'}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function wirePolicyModalEvents(mountEl, state, handlers) {
  const syncFormToModal = () => {
    modalState.policy.name = mountEl.querySelector('#pol-name').value;
    modalState.policy.id = mountEl.querySelector('#pol-id').value;
    modalState.policy.description = mountEl.querySelector('#pol-desc').value;
    modalState.policy.effect = mountEl.querySelector('#pol-effect').value;
    modalState.policy.priority = Number(mountEl.querySelector('#pol-priority').value);

    const rows = Array.from(mountEl.querySelectorAll('.cond-builder-row'));
    modalState.policy.conditions = rows.map((row) => {
      const attribute = row.querySelector('.cond-attr').value.trim();
      const operator = row.querySelector('.cond-op').value;
      const rawVal = row.querySelector('.cond-val').value.trim();
      if (operator.endsWith('Attr')) {
        return { attribute, operator, valueRef: rawVal };
      }
      return { attribute, operator, value: parseInputValue(rawVal, operator) };
    });
  };

  mountEl.querySelector('#btn-close-policy-modal').addEventListener('click', () => {
    modalState = null;
    renderPolicyManager(mountEl, state, handlers);
  });

  mountEl.querySelector('#policy-modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'policy-modal-backdrop') {
      modalState = null;
      renderPolicyManager(mountEl, state, handlers);
    }
  });

  mountEl.querySelector('#btn-add-condition').addEventListener('click', () => {
    syncFormToModal();
    modalState.policy.conditions.push({ attribute: 'environment.riskScore', operator: 'lte', value: 50 });
    renderPolicyManager(mountEl, state, handlers);
  });

  mountEl.querySelectorAll('[data-remove-cond]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncFormToModal();
      const idx = Number(btn.getAttribute('data-remove-cond'));
      modalState.policy.conditions.splice(idx, 1);
      renderPolicyManager(mountEl, state, handlers);
    });
  });

  mountEl.querySelector('#policy-editor-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    syncFormToModal();
    const payload = { ...modalState.policy };
    const mode = modalState.mode;
    modalState = null;
    await handlers.onSavePolicy(mode, payload);
  });
}

function formatEditableValue(val) {
  if (Array.isArray(val)) return JSON.stringify(val);
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  return String(val ?? '');
}

function parseInputValue(raw, operator) {
  if (operator === 'in' || operator === 'notIn') {
    if (raw.startsWith('[')) {
      try {
        return JSON.parse(raw);
      } catch {
        // fall through
      }
    }
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw !== '' && !Number.isNaN(Number(raw))) return Number(raw);
  return raw;
}
