import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectAttributes } from '../src/abac/attributeCollector.js';
import { PolicyDecisionPoint } from '../src/abac/pdp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const seedData = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'data', 'seed-data.json'), 'utf-8'));
const seedPolicies = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'config', 'policies.seed.json'), 'utf-8')).policies;

const pdp = new PolicyDecisionPoint({
  getEnabledPolicies: () => seedPolicies.filter((p) => p.enabled !== false)
});

function findUser(id) {
  return seedData.users.find((u) => u.id === id);
}

function findResource(id) {
  return seedData.resources.find((r) => r.id === id);
}

describe('ABAC Policy Decision Point (PDP)', () => {
  it('denies access by default when no ALLOW policy matches', () => {
    const emptyPdp = new PolicyDecisionPoint({ getEnabledPolicies: () => [] });
    const ctx = collectAttributes({
      user: findUser('usr-admin-01'),
      resource: findResource('res-acme-sales'),
      action: 'read',
      environment: seedData.defaultEnvironment
    });

    const result = emptyPdp.evaluate(ctx);
    assert.equal(result.decision, 'DENY');
    assert.equal(result.matchedPolicy, null);
    assert.match(result.reason, /Default DENY/i);
  });

  it('produces different decisions for the same Analyst user across resource, action, tenant, and environment attributes', () => {
    const maya = findUser('usr-analyst-01');
    const acmeSales = findResource('res-acme-sales');
    const acmePii = findResource('res-acme-pii');
    const globexSales = findResource('res-globex-sales');

    // 1. Allowed read during business hours on corporate VPN
    const allowRead = pdp.evaluate(collectAttributes({
      user: maya,
      resource: acmeSales,
      action: 'read',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
    }));
    assert.equal(allowRead.decision, 'ALLOW');
    assert.equal(allowRead.matchedPolicy.id, 'pol-allow-analyst-analytics-read');

    // 2. Allowed write to own department's non-protected analytics table with MFA
    const allowWrite = pdp.evaluate(collectAttributes({
      user: maya,
      resource: acmeSales,
      action: 'write',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
    }));
    assert.equal(allowWrite.decision, 'ALLOW');
    assert.equal(allowWrite.matchedPolicy.id, 'pol-allow-analyst-own-dept-write');

    // 3. Denied delete on the exact same resource (action attribute gate)
    const denyDelete = pdp.evaluate(collectAttributes({
      user: maya,
      resource: acmeSales,
      action: 'delete',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
    }));
    assert.equal(denyDelete.decision, 'DENY');

    // 4. Denied outside business hours (environment attribute gate)
    const denyAfterHours = pdp.evaluate(collectAttributes({
      user: maya,
      resource: acmeSales,
      action: 'read',
      environment: { hourOfDay: 23, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
    }));
    assert.equal(denyAfterHours.decision, 'DENY');
    assert.match(denyAfterHours.reason, /isBusinessHours/);

    // 5. Denied on public_internet (environment network zone gate)
    const denyPublicNet = pdp.evaluate(collectAttributes({
      user: maya,
      resource: acmeSales,
      action: 'read',
      environment: { hourOfDay: 14, networkZone: 'public_internet', deviceTrusted: true, riskScore: 15, country: 'US' }
    }));
    assert.equal(denyPublicNet.decision, 'DENY');

    // 6. Denied cross-tenant access (tenant boundary isolation)
    const denyCrossTenant = pdp.evaluate(collectAttributes({
      user: maya,
      resource: globexSales,
      action: 'read',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
    }));
    assert.equal(denyCrossTenant.decision, 'DENY');
    assert.equal(denyCrossTenant.matchedPolicy.id, 'pol-deny-cross-tenant');

    // 7. Denied insufficient clearance for confidential PII resource
    const denyPii = pdp.evaluate(collectAttributes({
      user: maya,
      resource: acmePii,
      action: 'read',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
    }));
    assert.equal(denyPii.decision, 'DENY');
    assert.equal(denyPii.matchedPolicy.id, 'pol-deny-insufficient-clearance');
  });

  it('enforces explicit DENY overrides over ALLOW even for Admins', () => {
    const admin = findUser('usr-admin-01');

    // Admin cannot delete an immutable resource
    const denyImmutable = pdp.evaluate(collectAttributes({
      user: admin,
      resource: findResource('res-globex-ledger'),
      action: 'delete',
      environment: seedData.defaultEnvironment
    }));
    assert.equal(denyImmutable.decision, 'DENY');
    assert.equal(denyImmutable.matchedPolicy.id, 'pol-deny-immutable-delete');

    // Admin cannot access an unassigned tenant (stark-labs)
    const denyUnassignedTenant = pdp.evaluate(collectAttributes({
      user: admin,
      resource: findResource('res-stark-telemetry'),
      action: 'read',
      environment: seedData.defaultEnvironment
    }));
    assert.equal(denyUnassignedTenant.decision, 'DENY');
    assert.equal(denyUnassignedTenant.matchedPolicy.id, 'pol-deny-cross-tenant');

    // Admin cannot write without MFA
    const denyNoMfa = pdp.evaluate(collectAttributes({
      user: admin,
      resource: findResource('res-acme-config'),
      action: 'write',
      userOverrides: { mfaVerified: false },
      environment: seedData.defaultEnvironment
    }));
    assert.equal(denyNoMfa.decision, 'DENY');
    assert.equal(denyNoMfa.matchedPolicy.id, 'pol-deny-mutating-without-mfa');

    // Admin blocked when session riskScore > 70
    const denyHighRisk = pdp.evaluate(collectAttributes({
      user: admin,
      resource: findResource('res-acme-config'),
      action: 'read',
      environment: { ...seedData.defaultEnvironment, riskScore: 88 }
    }));
    assert.equal(denyHighRisk.decision, 'DENY');
    assert.equal(denyHighRisk.matchedPolicy.id, 'pol-deny-high-risk-score');
  });

  it('grants External Partner read access only to explicitly authorized partner datasets under low risk', () => {
    const partner = findUser('usr-partner-01');

    const allowPartner = pdp.evaluate(collectAttributes({
      user: partner,
      resource: findResource('res-acme-partner'),
      action: 'read',
      environment: { hourOfDay: 11, networkZone: 'partner_gateway', deviceTrusted: true, riskScore: 20, country: 'US' }
    }));
    assert.equal(allowPartner.decision, 'ALLOW');
    assert.equal(allowPartner.matchedPolicy.id, 'pol-allow-external-partner-dataset');
    assert.equal(allowPartner.obligations.rowFilterField, 'partner_visible');

    // Denied if partner contract is inactive
    const denyInactive = pdp.evaluate(collectAttributes({
      user: partner,
      resource: findResource('res-acme-partner'),
      action: 'read',
      userOverrides: { contractActive: false },
      environment: { hourOfDay: 11, networkZone: 'partner_gateway', deviceTrusted: true, riskScore: 20, country: 'US' }
    }));
    assert.equal(denyInactive.decision, 'DENY');

    // Denied if partner tries to write
    const denyPartnerWrite = pdp.evaluate(collectAttributes({
      user: partner,
      resource: findResource('res-acme-partner'),
      action: 'write',
      environment: { hourOfDay: 11, networkZone: 'partner_gateway', deviceTrusted: true, riskScore: 20, country: 'US' }
    }));
    assert.equal(denyPartnerWrite.decision, 'DENY');
  });
});
