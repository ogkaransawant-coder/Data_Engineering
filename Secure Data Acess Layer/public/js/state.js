export const state = {
  metadata: {
    tenants: [],
    users: [],
    resources: [],
    defaultEnvironment: {
      hourOfDay: 14,
      networkZone: 'corporate_vpn',
      ipAddress: '10.24.88.14',
      deviceTrusted: true,
      riskScore: 15,
      country: 'US'
    },
    supportedOperators: []
  },
  metrics: {
    totalRequests: 0,
    allowedRequests: 0,
    deniedRequests: 0,
    activeUsers: 0,
    totalPolicies: 0,
    enabledPolicies: 0,
    pdpStatus: 'ENFORCING'
  },
  policies: [],
  auditLogs: [],
  auditFilters: {
    search: '',
    decision: '',
    userId: '',
    tenantId: '',
    action: ''
  },
  policyFilter: 'ALL',
  policySearch: '',
  activeTab: 'simulator',
  activeScenarioId: null,
  simulator: {
    userId: 'usr-analyst-01',
    resourceId: 'res-acme-sales',
    action: 'read',
    environment: {
      hourOfDay: 14,
      networkZone: 'corporate_vpn',
      deviceTrusted: true,
      riskScore: 15,
      country: 'US'
    },
    userOverrides: {
      mfaVerified: true,
      clearanceLevel: 2,
      accountStatus: 'active'
    }
  },
  lastEvaluation: null,
  isEvaluating: false
};

export const SCENARIO_PRESETS = [
  {
    id: 'maya-read-allow',
    label: 'Maya (Analyst): Read Acme Sales (VPN, Business Hrs)',
    expected: 'ALLOW',
    userId: 'usr-analyst-01',
    resourceId: 'res-acme-sales',
    action: 'read',
    environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 2, accountStatus: 'active' }
  },
  {
    id: 'maya-after-hours-deny',
    label: 'Maya (Same User): Read Acme Sales at 23:00',
    expected: 'DENY',
    userId: 'usr-analyst-01',
    resourceId: 'res-acme-sales',
    action: 'read',
    environment: { hourOfDay: 23, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 2, accountStatus: 'active' }
  },
  {
    id: 'maya-cross-tenant-deny',
    label: 'Maya (Same User): Read Globex Sales (Cross-Tenant)',
    expected: 'DENY',
    userId: 'usr-analyst-01',
    resourceId: 'res-globex-sales',
    action: 'read',
    environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 2, accountStatus: 'active' }
  },
  {
    id: 'maya-delete-deny',
    label: 'Maya (Same User): Delete Acme Sales (Action Gate)',
    expected: 'DENY',
    userId: 'usr-analyst-01',
    resourceId: 'res-acme-sales',
    action: 'delete',
    environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 2, accountStatus: 'active' }
  },
  {
    id: 'admin-masked-pii',
    label: 'Elena (Admin): Read PII (Masked by Attribute)',
    expected: 'ALLOW',
    userId: 'usr-admin-01',
    resourceId: 'res-acme-pii',
    action: 'read',
    environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 4, accountStatus: 'active' }
  },
  {
    id: 'admin-immutable-deny',
    label: 'Elena (Admin): Delete Immutable Ledger',
    expected: 'DENY',
    userId: 'usr-admin-01',
    resourceId: 'res-globex-ledger',
    action: 'delete',
    environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 4, accountStatus: 'active' }
  },
  {
    id: 'partner-allow',
    label: 'Marcus (Partner): Read Partner Dataset (Row-Filtered)',
    expected: 'ALLOW',
    userId: 'usr-partner-01',
    resourceId: 'res-acme-partner',
    action: 'read',
    environment: { hourOfDay: 11, networkZone: 'partner_gateway', deviceTrusted: true, riskScore: 20, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 1, accountStatus: 'active' }
  },
  {
    id: 'partner-high-risk-deny',
    label: 'Marcus (Same Partner): High Risk Score (85)',
    expected: 'DENY',
    userId: 'usr-partner-01',
    resourceId: 'res-acme-partner',
    action: 'read',
    environment: { hourOfDay: 11, networkZone: 'partner_gateway', deviceTrusted: true, riskScore: 85, country: 'US' },
    userOverrides: { mfaVerified: true, clearanceLevel: 1, accountStatus: 'active' }
  }
];

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
