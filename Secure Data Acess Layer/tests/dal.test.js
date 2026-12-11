import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeDatabase } from '../src/dal/database.js';
import { PolicyStore } from '../src/abac/policyStore.js';
import { PolicyDecisionPoint } from '../src/abac/pdp.js';
import { AuditLogger } from '../src/audit/auditLogger.js';
import { SecureDataAccessLayer } from '../src/dal/dataAccessLayer.js';
import { AuthorizationError } from '../src/dal/errors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

describe('Secure Data Access Layer (DAL) & Audit Logger', () => {
  let db;
  let dal;
  let auditLogger;

  beforeEach(() => {
    db = initializeDatabase(':memory:', path.join(ROOT_DIR, 'data', 'seed-data.json'));
    const policyStore = new PolicyStore(db, path.join(ROOT_DIR, 'config', 'policies.seed.json'));
    policyStore.ensureSeeded();
    const pdp = new PolicyDecisionPoint(policyStore);
    auditLogger = new AuditLogger(db);
    dal = new SecureDataAccessLayer({ db, pdp, auditLogger });
  });

  afterEach(() => {
    db.close();
  });

  it('enforces tenant isolation on SQLite reads', () => {
    const res = dal.executeRequest({
      userId: 'usr-analyst-01',
      resourceId: 'res-acme-sales',
      action: 'read',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' }
    });

    assert.equal(res.decision, 'ALLOW');
    assert.equal(res.data.rows.length, 3);
    assert.ok(res.data.rows.every((row) => row.tenant_id === 'acme-corp'));
  });

  it('applies fine-grained row filtering for External Partner vs internal Analyst', () => {
    const partnerRes = dal.executeRequest({
      userId: 'usr-partner-01',
      resourceId: 'res-acme-partner',
      action: 'read',
      environment: { hourOfDay: 12, networkZone: 'partner_gateway', deviceTrusted: true, riskScore: 20, country: 'US' }
    });
    assert.equal(partnerRes.data.rows.length, 2);
    assert.ok(partnerRes.data.rows.every((r) => r.partner_visible === 1));

    const analystRes = dal.executeRequest({
      userId: 'usr-analyst-01',
      resourceId: 'res-acme-partner',
      action: 'read',
      environment: { hourOfDay: 12, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
    });
    assert.equal(analystRes.data.rows.length, 3);
  });

  it('masks PII columns when user lacks piiAuthorized and reveals them when authorized', () => {
    // Admin Elena has clearance 4 & adminCap, but piiAuthorized=false -> masked
    const adminRead = dal.executeRequest({
      userId: 'usr-admin-01',
      resourceId: 'res-acme-pii',
      action: 'read',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' }
    });
    assert.equal(adminRead.decision, 'ALLOW');
    assert.equal(adminRead.data.rows[0].ssn_last4, '****');
    assert.match(adminRead.data.rows[0].customer_email, /\*\*\*@example\.com$/);

    // Senior Analyst Jordan has piiAuthorized=true -> unmasked
    const jordanRead = dal.executeRequest({
      userId: 'usr-analyst-02',
      resourceId: 'res-acme-pii',
      action: 'read',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' }
    });
    assert.equal(jordanRead.decision, 'ALLOW');
    assert.equal(jordanRead.data.rows[0].ssn_last4, '4829');
    assert.equal(jordanRead.data.rows[0].customer_email, 'avery.chen@example.com');
  });

  it('blocks unauthorized writes/deletes before touching SQLite and records audit logs', () => {
    const beforeCount = db.prepare('SELECT COUNT(*) AS count FROM sales_metrics').get().count;

    assert.throws(
      () =>
        dal.executeRequest({
          userId: 'usr-analyst-01',
          resourceId: 'res-acme-sales',
          action: 'delete',
          environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
        }),
      (err) => err instanceof AuthorizationError && err.statusCode === 403 && err.code === 'ABAC_ACCESS_DENIED'
    );

    const afterCount = db.prepare('SELECT COUNT(*) AS count FROM sales_metrics').get().count;
    assert.equal(afterCount, beforeCount);

    const logs = auditLogger.queryLogs({ decision: 'DENY' });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].userId, 'usr-analyst-01');
    assert.equal(logs[0].tenantId, 'acme-corp');
    assert.equal(logs[0].action, 'delete');
    assert.ok(logs[0].denialReason);
  });

  it('executes authorized write and delete operations in SQLite and supports searchable audit logs', () => {
    const writeRes = dal.executeRequest({
      userId: 'usr-analyst-01',
      resourceId: 'res-acme-sales',
      action: 'write',
      payload: { quarter: '2026-Q4', region: 'APAC', product_line: 'Security AI', revenue_usd: 300000, orders_count: 150 },
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' }
    });
    assert.equal(writeRes.decision, 'ALLOW');
    assert.equal(writeRes.data.operation, 'WRITE');
    const insertedId = writeRes.data.insertedId;
    assert.ok(insertedId > 0);

    const deleteRes = dal.executeRequest({
      userId: 'usr-admin-01',
      resourceId: 'res-acme-sales',
      action: 'delete',
      recordId: insertedId,
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' }
    });
    assert.equal(deleteRes.decision, 'ALLOW');
    assert.equal(deleteRes.data.deletedCount, 1);

    const searchResults = auditLogger.queryLogs({ search: 'Elena Vance' });
    assert.equal(searchResults.length, 1);
    assert.equal(searchResults[0].decision, 'ALLOW');
  });
});
