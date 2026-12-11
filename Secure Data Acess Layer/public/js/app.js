import { api } from './api.js';
import { icons } from './icons.js';
import { state, SCENARIO_PRESETS, escapeHtml } from './state.js';
import { renderKpiBar } from './views/kpiBar.js';
import { renderScenarioPresets, renderAccessTester } from './views/accessTester.js';
import { renderDecisionInspector } from './views/decisionInspector.js';
import { renderAuditLogView } from './views/auditLogView.js';
import { renderPolicyManager } from './views/policyManager.js';

const dom = {
  brandIcon: document.getElementById('brand-icon'),
  headerPdpStatus: document.getElementById('header-pdp-status'),
  kpiBar: document.getElementById('kpi-bar'),
  scenarioPresets: document.getElementById('scenario-presets'),
  accessTesterMount: document.getElementById('access-tester-mount'),
  decisionInspectorMount: document.getElementById('decision-inspector-mount'),
  auditLogMount: document.getElementById('audit-log-mount'),
  policyManagerMount: document.getElementById('policy-manager-mount'),
  resetDataBtn: document.getElementById('btn-reset-data'),
  toastRegion: document.getElementById('toast-region'),
  tabs: document.querySelectorAll('.tab-btn'),
  panels: {
    simulator: document.getElementById('panel-simulator'),
    audit: document.getElementById('panel-audit'),
    policies: document.getElementById('panel-policies')
  }
};

function showToast(message, variant = 'neutral') {
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  el.innerHTML = escapeHtml(message);
  dom.toastRegion.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

async function refreshTelemetryAndLogs() {
  const [auditData, policies] = await Promise.all([
    api.getAuditLogs(state.auditFilters),
    api.getPolicies()
  ]);
  state.auditLogs = auditData.logs;
  state.metrics = auditData.metrics;
  state.policies = policies;

  renderKpiBar(dom.kpiBar, dom.headerPdpStatus, state.metrics);
  renderAuditSection();
  renderPolicySection();
}

function renderSimulatorSection() {
  renderScenarioPresets(dom.scenarioPresets, state.activeScenarioId, async (scenarioId) => {
    const sc = SCENARIO_PRESETS.find((item) => item.id === scenarioId);
    if (!sc) return;

    state.activeScenarioId = scenarioId;
    state.simulator.userId = sc.userId;
    state.simulator.resourceId = sc.resourceId;
    state.simulator.action = sc.action;
    state.simulator.environment = { ...sc.environment };
    state.simulator.userOverrides = { ...sc.userOverrides };

    renderSimulatorSection();
    await runAccessEvaluation();
  });

  renderAccessTester(dom.accessTesterMount, state, {
    onUserChange: (userId) => {
      const user = state.metadata.users.find((u) => u.id === userId);
      state.activeScenarioId = null;
      state.simulator.userId = userId;
      if (user) {
        state.simulator.userOverrides = {
          mfaVerified: user.mfaVerified,
          clearanceLevel: user.clearanceLevel,
          accountStatus: user.accountStatus
        };
      }
      renderSimulatorSection();
    },
    onResourceChange: (resourceId) => {
      state.activeScenarioId = null;
      state.simulator.resourceId = resourceId;
      renderSimulatorSection();
    },
    onActionChange: (action) => {
      state.activeScenarioId = null;
      state.simulator.action = action;
      renderSimulatorSection();
    },
    onFieldChange: (group, key, value, shouldRerender = true) => {
      state.activeScenarioId = null;
      state.simulator[group][key] = value;
      if (shouldRerender) {
        renderSimulatorSection();
      }
    },
    onSubmit: async () => {
      await runAccessEvaluation();
    }
  });

  renderDecisionInspector(dom.decisionInspectorMount, state.lastEvaluation);
}

function renderAuditSection() {
  renderAuditLogView(dom.auditLogMount, state, {
    onFilterChange: async (key, value) => {
      state.auditFilters[key] = value;
      const data = await api.getAuditLogs(state.auditFilters);
      state.auditLogs = data.logs;
      state.metrics = data.metrics;
      renderKpiBar(dom.kpiBar, dom.headerPdpStatus, state.metrics);
      renderAuditSection();
    }
  });
}

function renderPolicySection() {
  renderPolicyManager(dom.policyManagerMount, state, {
    onPolicySearch: (val) => {
      state.policySearch = val;
      renderPolicySection();
    },
    onPolicyFilter: (val) => {
      state.policyFilter = val;
      renderPolicySection();
    },
    onTogglePolicy: async (id, enabled) => {
      try {
        await api.updatePolicy(id, { enabled });
        await refreshTelemetryAndLogs();
        showToast(`Policy ${id} ${enabled ? 'enabled' : 'disabled'}.`);
      } catch (err) {
        showToast(err.message, 'deny');
      }
    },
    onDeletePolicy: async (id) => {
      try {
        await api.deletePolicy(id);
        await refreshTelemetryAndLogs();
        showToast(`Deleted policy ${id}.`);
      } catch (err) {
        showToast(err.message, 'deny');
      }
    },
    onResetPolicies: async () => {
      try {
        await api.resetPolicies();
        await refreshTelemetryAndLogs();
        showToast('Restored default ABAC seed policies.', 'allow');
      } catch (err) {
        showToast(err.message, 'deny');
      }
    },
    onSavePolicy: async (mode, policy) => {
      try {
        if (mode === 'create') {
          await api.createPolicy(policy);
          showToast(`Created policy "${policy.name}".`, 'allow');
        } else {
          await api.updatePolicy(policy.id, policy);
          showToast(`Updated policy "${policy.name}".`, 'allow');
        }
        await refreshTelemetryAndLogs();
      } catch (err) {
        showToast(err.message, 'deny');
      }
    }
  });
}

async function runAccessEvaluation() {
  state.isEvaluating = true;
  renderAccessTester(dom.accessTesterMount, state, {
    onUserChange: () => {},
    onResourceChange: () => {},
    onActionChange: () => {},
    onFieldChange: () => {},
    onSubmit: () => {}
  });

  try {
    const result = await api.executeAccessQuery({
      userId: state.simulator.userId,
      resourceId: state.simulator.resourceId,
      action: state.simulator.action,
      environment: state.simulator.environment,
      userOverrides: state.simulator.userOverrides
    });

    state.lastEvaluation = result;
    await refreshTelemetryAndLogs();
    showToast(
      `Decision: ${result.decision} (${result.matchedPolicy ? result.matchedPolicy.name : 'Default Deny'})`,
      result.decision === 'ALLOW' ? 'allow' : 'deny'
    );
  } catch (err) {
    showToast(err.message, 'deny');
  } finally {
    state.isEvaluating = false;
    renderSimulatorSection();
  }
}

function setupTabs() {
  dom.tabs.forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.getAttribute('data-tab');
      state.activeTab = target;

      dom.tabs.forEach((b) => {
        const active = b.getAttribute('data-tab') === target;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });

      Object.entries(dom.panels).forEach(([key, panel]) => {
        const active = key === target;
        panel.classList.toggle('active', active);
        panel.hidden = !active;
      });
    });
  });
}

async function bootstrap() {
  dom.brandIcon.innerHTML = icons.shield;
  setupTabs();

  dom.resetDataBtn.addEventListener('click', async () => {
    try {
      await api.resetSampleData();
      showToast('Sample multi-tenant analytics tables restored.', 'allow');
      if (state.lastEvaluation && state.lastEvaluation.decision === 'ALLOW') {
        await runAccessEvaluation();
      }
    } catch (err) {
      showToast(err.message, 'deny');
    }
  });

  try {
    const metadata = await api.getMetadata();
    state.metadata = metadata;

    const firstUser = metadata.users[1] || metadata.users[0];
    if (firstUser) {
      state.simulator.userId = firstUser.id;
      state.simulator.userOverrides = {
        mfaVerified: firstUser.mfaVerified,
        clearanceLevel: firstUser.clearanceLevel,
        accountStatus: firstUser.accountStatus
      };
    }

    await refreshTelemetryAndLogs();
    renderSimulatorSection();

    // Run an initial evaluation on load so the Decision Inspector is immediately populated
    await runAccessEvaluation();
  } catch (err) {
    showToast(`Initialization failed: ${err.message}`, 'deny');
  }
}

bootstrap();
