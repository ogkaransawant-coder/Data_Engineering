import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createAbacApplication } from '../src/appFactory.js';

function invokeServer(server, { method = 'GET', url = '/', body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = Readable.from(payload ? [Buffer.from(payload, 'utf-8')] : []);
    req.method = method;
    req.url = url;
    req.headers = { host: '127.0.0.1:3000' };

    const chunks = [];
    let statusCode = 200;
    let headers = {};

    const res = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        headers = { ...headers, ...hdrs };
      },
      write(chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      },
      end(chunk) {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const text = Buffer.concat(chunks).toString('utf-8');
        let json = null;
        if ((headers['Content-Type'] || '').includes('application/json')) {
          json = JSON.parse(text);
        }
        resolve({ status: statusCode, headers, text, json });
      }
    };

    try {
      server.emit('request', req, res);
    } catch (err) {
      reject(err);
    }
  });
}

describe('HTTP REST API Integration Tests', () => {
  let app;

  before(() => {
    app = createAbacApplication({ dbPath: ':memory:', seedAuditBaseline: false });
  });

  after(() => {
    app.db.close();
  });

  it('serves dashboard HTML and metadata endpoints', async () => {
    const htmlRes = await invokeServer(app.server, { method: 'GET', url: '/' });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.text, /AegisABAC/);

    const metaRes = await invokeServer(app.server, { method: 'GET', url: '/api/metadata' });
    assert.equal(metaRes.status, 200);
    assert.equal(metaRes.json.users.length, 4);
    assert.equal(metaRes.json.resources.length, 7);
    assert.equal(metaRes.json.tenants.length, 3);
  });

  it('returns 200 ALLOW and 403 ABAC_ACCESS_DENIED via POST /api/access/query and updates audit logs & metrics', async () => {
    const allowRes = await invokeServer(app.server, {
      method: 'POST',
      url: '/api/access/query',
      body: {
        userId: 'usr-analyst-01',
        resourceId: 'res-acme-sales',
        action: 'read',
        environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
      }
    });
    assert.equal(allowRes.status, 200);
    assert.equal(allowRes.json.decision, 'ALLOW');
    assert.equal(allowRes.json.data.rowCount, 3);

    const denyRes = await invokeServer(app.server, {
      method: 'POST',
      url: '/api/access/query',
      body: {
        userId: 'usr-analyst-01',
        resourceId: 'res-globex-sales',
        action: 'read',
        environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'US' }
      }
    });
    assert.equal(denyRes.status, 403);
    assert.equal(denyRes.json.error, 'ABAC_ACCESS_DENIED');
    assert.equal(denyRes.json.details.decision, 'DENY');
    assert.equal(denyRes.json.details.matchedPolicy.id, 'pol-deny-cross-tenant');

    const metricsRes = await invokeServer(app.server, { method: 'GET', url: '/api/metrics' });
    assert.equal(metricsRes.json.totalRequests, 2);
    assert.equal(metricsRes.json.allowedRequests, 1);
    assert.equal(metricsRes.json.deniedRequests, 1);

    const auditRes = await invokeServer(app.server, { method: 'GET', url: '/api/audit-logs?decision=DENY' });
    assert.equal(auditRes.json.logs.length, 1);
    assert.equal(auditRes.json.logs[0].tenantId, 'globex-inc');
  });

  it('supports policy CRUD and live toggling', async () => {
    const createRes = await invokeServer(app.server, {
      method: 'POST',
      url: '/api/policies',
      body: {
        id: 'pol-test-custom',
        name: 'Custom Geo Block',
        description: 'Block DE region for testing',
        effect: 'DENY',
        priority: 99,
        conditions: [
          { attribute: 'environment.country', operator: 'eq', value: 'DE' }
        ]
      }
    });
    assert.equal(createRes.status, 201);

    const blockedRes = await invokeServer(app.server, {
      method: 'POST',
      url: '/api/access/query',
      body: {
        userId: 'usr-analyst-01',
        resourceId: 'res-acme-sales',
        action: 'read',
        environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'DE' }
      }
    });
    assert.equal(blockedRes.status, 403);

    const patchRes = await invokeServer(app.server, {
      method: 'PATCH',
      url: '/api/policies/pol-test-custom',
      body: { enabled: false }
    });
    assert.equal(patchRes.status, 200);

    const allowedRes = await invokeServer(app.server, {
      method: 'POST',
      url: '/api/access/query',
      body: {
        userId: 'usr-analyst-01',
        resourceId: 'res-acme-sales',
        action: 'read',
        environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 15, country: 'DE' }
      }
    });
    assert.equal(allowedRes.status, 200);

    const delRes = await invokeServer(app.server, {
      method: 'DELETE',
      url: '/api/policies/pol-test-custom'
    });
    assert.equal(delRes.status, 200);
  });
});
