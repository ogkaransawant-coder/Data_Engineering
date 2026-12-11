import { icons } from '../icons.js';
import { escapeHtml, SCENARIO_PRESETS } from '../state.js';

export function renderScenarioPresets(mountEl, activeScenarioId, onSelectScenario) {
  mountEl.innerHTML = `
    <div class="scenario-strip-header">
      <h2 class="scenario-strip-title">Quick ABAC Context Scenarios (Same User, Different Outcomes)</h2>
      <span class="scenario-strip-sub">Click a preset to test how tenant boundaries, resource sensitivity, actions, and environment flip ALLOW / DENY</span>
    </div>
    <div class="scenario-buttons">
      ${SCENARIO_PRESETS.map((sc) => `
        <button type="button"
          class="scenario-chip ${activeScenarioId === sc.id ? 'active' : ''}"
          data-scenario-id="${escapeHtml(sc.id)}">
          <span class="chip-tag ${sc.expected.toLowerCase()}">${sc.expected}</span>
          <span>${escapeHtml(sc.label)}</span>
        </button>
      `).join('')}
    </div>
  `;

  mountEl.querySelectorAll('[data-scenario-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-scenario-id');
      onSelectScenario(id);
    });
  });
}

export function renderAccessTester(mountEl, state, handlers) {
  const { metadata, simulator, isEvaluating } = state;
  const users = metadata.users || [];
  const resources = metadata.resources || [];

  const selectedUser = users.find((u) => u.id === simulator.userId) || users[0];
  const selectedResource = resources.find((r) => r.id === simulator.resourceId) || resources[0];

  const env = simulator.environment;
  const userOverrides = simulator.userOverrides;

  mountEl.innerHTML = `
    <div class="panel-header">
      <h2 class="panel-title">${icons.sliders} Interactive Access Testing Panel</h2>
      <span class="badge neutral">PEP + PDP</span>
    </div>

    <form id="access-test-form">
      <!-- 1. User Persona & Attributes -->
      <div class="form-section">
        <h3 class="form-section-title">1. User Attributes (Subject)</h3>
        <div class="field-group">
          <label class="field-label" for="sim-user">User Persona Selector</label>
          <select id="sim-user" class="control">
            ${users.map((u) => `
              <option value="${escapeHtml(u.id)}" ${u.id === simulator.userId ? 'selected' : ''}>
                ${escapeHtml(u.name)} — ${escapeHtml(u.persona)} (${escapeHtml(u.department)}, L${u.clearanceLevel})
              </option>
            `).join('')}
          </select>
        </div>

        ${selectedUser ? `
          <div class="attr-badges">
            <span class="attr-pill">persona: <strong>${escapeHtml(selectedUser.persona)}</strong></span>
            <span class="attr-pill">tenants: <strong>${escapeHtml(selectedUser.assignedTenants.join(', '))}</strong></span>
            <span class="attr-pill">dept: <strong>${escapeHtml(selectedUser.department)}</strong></span>
            <span class="attr-pill">piiAuth: <strong>${selectedUser.piiAuthorized}</strong></span>
            <span class="attr-pill">adminCap: <strong>${selectedUser.canAdministerTenant}</strong></span>
          </div>
        ` : ''}

        <div class="field-row" style="margin-top: 10px;">
          <div class="field-group">
            <label class="field-label" for="sim-clearance">Clearance Override</label>
            <select id="sim-clearance" class="control">
              <option value="1" ${Number(userOverrides.clearanceLevel) === 1 ? 'selected' : ''}>Level 1 (Partner)</option>
              <option value="2" ${Number(userOverrides.clearanceLevel) === 2 ? 'selected' : ''}>Level 2 (Internal)</option>
              <option value="3" ${Number(userOverrides.clearanceLevel) === 3 ? 'selected' : ''}>Level 3 (Confidential)</option>
              <option value="4" ${Number(userOverrides.clearanceLevel) === 4 ? 'selected' : ''}>Level 4 (Restricted)</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label" for="sim-status">Account Status</label>
            <select id="sim-status" class="control">
              <option value="active" ${userOverrides.accountStatus === 'active' ? 'selected' : ''}>active</option>
              <option value="suspended" ${userOverrides.accountStatus === 'suspended' ? 'selected' : ''}>suspended</option>
            </select>
          </div>
        </div>

        <div class="toggle-row" style="margin-top: 6px;">
          <label for="sim-mfa">MFA Verified (required for write/delete &amp; PII)</label>
          <input type="checkbox" id="sim-mfa" class="toggle-check" ${userOverrides.mfaVerified ? 'checked' : ''} />
        </div>
      </div>

      <!-- 2. Resource Attributes -->
      <div class="form-section">
        <h3 class="form-section-title">2. Resource / Table Attributes (Object)</h3>
        <div class="field-group">
          <label class="field-label" for="sim-resource">Target Analytics Resource</label>
          <select id="sim-resource" class="control">
            ${resources.map((r) => `
              <option value="${escapeHtml(r.id)}" ${r.id === simulator.resourceId ? 'selected' : ''}>
                [${escapeHtml(r.tenantId)}] ${escapeHtml(r.name)} (${escapeHtml(r.tableName)})
              </option>
            `).join('')}
          </select>
        </div>

        ${selectedResource ? `
          <div class="attr-badges">
            <span class="attr-pill">tenant: <strong>${escapeHtml(selectedResource.tenantId)}</strong></span>
            <span class="attr-pill">sensitivity: <strong>${escapeHtml(selectedResource.sensitivity)}</strong></span>
            <span class="attr-pill">minClearance: <strong>L${selectedResource.minClearance}</strong></span>
            <span class="attr-pill">ownerDept: <strong>${escapeHtml(selectedResource.ownerDepartment)}</strong></span>
            <span class="attr-pill">PII: <strong>${selectedResource.containsPii}</strong></span>
            <span class="attr-pill">immutable: <strong>${selectedResource.immutable}</strong></span>
            <span class="attr-pill">partnerOK: <strong>${selectedResource.partnerAccessible}</strong></span>
          </div>
        ` : ''}
      </div>

      <!-- 3. Action Selector -->
      <div class="form-section">
        <h3 class="form-section-title">3. Requested Action</h3>
        <div class="action-segmented" role="group" aria-label="Action Selector">
          ${['read', 'write', 'delete'].map((act) => `
            <button type="button"
              class="action-option ${simulator.action === act ? 'active' : ''} ${act === 'delete' ? 'delete-action' : ''}"
              data-action="${act}">
              ${act.toUpperCase()}
            </button>
          `).join('')}
        </div>
      </div>

      <!-- 4. Environment Attributes -->
      <div class="form-section">
        <h3 class="form-section-title">4. Environmental Conditions</h3>
        <div class="field-row">
          <div class="field-group">
            <label class="field-label" for="sim-network">Network Zone</label>
            <select id="sim-network" class="control">
              <option value="corporate_vpn" ${env.networkZone === 'corporate_vpn' ? 'selected' : ''}>corporate_vpn</option>
              <option value="office_lan" ${env.networkZone === 'office_lan' ? 'selected' : ''}>office_lan</option>
              <option value="partner_gateway" ${env.networkZone === 'partner_gateway' ? 'selected' : ''}>partner_gateway</option>
              <option value="public_internet" ${env.networkZone === 'public_internet' ? 'selected' : ''}>public_internet</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label" for="sim-country">Country / Geo</label>
            <select id="sim-country" class="control">
              <option value="US" ${env.country === 'US' ? 'selected' : ''}>US (Allowed)</option>
              <option value="UK" ${env.country === 'UK' ? 'selected' : ''}>UK (Allowed)</option>
              <option value="DE" ${env.country === 'DE' ? 'selected' : ''}>DE (Allowed)</option>
              <option value="RESTRICTED_REGION" ${env.country === 'RESTRICTED_REGION' ? 'selected' : ''}>RESTRICTED_REGION</option>
            </select>
          </div>
        </div>

        <div class="field-row" style="margin-top: 8px;">
          <div class="field-group">
            <label class="field-label" for="sim-hour">Hour of Day (0–23): <strong id="sim-hour-val">${env.hourOfDay}:00</strong></label>
            <input type="range" id="sim-hour" min="0" max="23" value="${env.hourOfDay}" />
            <span style="font-size: 0.74rem; color: var(--text-muted);" id="sim-bh-hint">
              ${env.hourOfDay >= 8 && env.hourOfDay <= 19 ? 'Within business hours (08:00–19:59)' : 'Outside business hours'}
            </span>
          </div>
          <div class="field-group">
            <label class="field-label" for="sim-risk">Session Risk Score: <strong id="sim-risk-val">${env.riskScore}</strong></label>
            <input type="range" id="sim-risk" min="0" max="100" value="${env.riskScore}" />
            <span style="font-size: 0.74rem; color: var(--text-muted);">
              ${env.riskScore > 70 ? 'High Risk (>70 blocked)' : env.riskScore > 40 ? 'Moderate Risk' : 'Low Risk'}
            </span>
          </div>
        </div>

        <div class="toggle-row" style="margin-top: 6px;">
          <label for="sim-device">Managed / Trusted Device Posture</label>
          <input type="checkbox" id="sim-device" class="toggle-check" ${env.deviceTrusted ? 'checked' : ''} />
        </div>
      </div>

      <button type="submit" class="btn btn-primary btn-block" id="btn-run-access" ${isEvaluating ? 'disabled' : ''}>
        ${icons.shield}
        <span>${isEvaluating ? 'Evaluating PDP & Executing…' : 'Evaluate ABAC Policy & Execute Data Access'}</span>
      </button>
    </form>
  `;

  mountEl.querySelector('#sim-user').addEventListener('change', (e) => {
    handlers.onUserChange(e.target.value);
  });
  mountEl.querySelector('#sim-resource').addEventListener('change', (e) => {
    handlers.onResourceChange(e.target.value);
  });
  mountEl.querySelector('#sim-clearance').addEventListener('change', (e) => {
    handlers.onFieldChange('userOverrides', 'clearanceLevel', Number(e.target.value));
  });
  mountEl.querySelector('#sim-status').addEventListener('change', (e) => {
    handlers.onFieldChange('userOverrides', 'accountStatus', e.target.value);
  });
  mountEl.querySelector('#sim-mfa').addEventListener('change', (e) => {
    handlers.onFieldChange('userOverrides', 'mfaVerified', e.target.checked);
  });

  mountEl.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onActionChange(btn.getAttribute('data-action'));
    });
  });

  mountEl.querySelector('#sim-network').addEventListener('change', (e) => {
    handlers.onFieldChange('environment', 'networkZone', e.target.value);
  });
  mountEl.querySelector('#sim-country').addEventListener('change', (e) => {
    handlers.onFieldChange('environment', 'country', e.target.value);
  });
  mountEl.querySelector('#sim-device').addEventListener('change', (e) => {
    handlers.onFieldChange('environment', 'deviceTrusted', e.target.checked);
  });
  mountEl.querySelector('#sim-hour').addEventListener('input', (e) => {
    const h = Number(e.target.value);
    handlers.onFieldChange('environment', 'hourOfDay', h, false);
    mountEl.querySelector('#sim-hour-val').textContent = `${h}:00`;
    mountEl.querySelector('#sim-bh-hint').textContent =
      h >= 8 && h <= 19 ? 'Within business hours (08:00–19:59)' : 'Outside business hours';
  });
  mountEl.querySelector('#sim-risk').addEventListener('input', (e) => {
    const r = Number(e.target.value);
    handlers.onFieldChange('environment', 'riskScore', r, false);
    mountEl.querySelector('#sim-risk-val').textContent = String(r);
  });

  mountEl.querySelector('#access-test-form').addEventListener('submit', (e) => {
    e.preventDefault();
    handlers.onSubmit();
  });
}
