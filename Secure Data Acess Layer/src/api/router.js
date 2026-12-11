import { AppError, NotFoundError, ValidationError } from '../dal/errors.js';
import { SUPPORTED_OPERATORS } from '../abac/conditionEvaluator.js';
import { resetSampleData } from '../dal/database.js';
import fs from 'node:fs';

/**
 * Creates the REST API request handler for the Secure Data Access Layer.
 */
export function createApiRouter({ db, dal, policyStore, auditLogger, seedDataPath }) {
  const seedMeta = JSON.parse(fs.readFileSync(seedDataPath, 'utf-8'));

  return async function handleApiRequest(req, res, urlObj) {
    const pathname = urlObj.pathname;
    const method = req.method.toUpperCase();

    try {
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { status: 'ok', service: 'abac-secure-dal', timestamp: new Date().toISOString() });
      }

      if (method === 'GET' && pathname === '/api/metadata') {
        return sendJson(res, 200, {
          tenants: dal.getTenants(),
          users: dal.getUsers(),
          resources: dal.getResources(),
          defaultEnvironment: seedMeta.defaultEnvironment,
          supportedOperators: SUPPORTED_OPERATORS
        });
      }

      if (method === 'GET' && pathname === '/api/metrics') {
        return sendJson(res, 200, auditLogger.getMetrics());
      }

      if (method === 'POST' && (pathname === '/api/access/query' || pathname === '/api/access/evaluate')) {
        const body = await readJsonBody(req);
        if (!body.userId || !body.resourceId || !body.action) {
          throw new ValidationError('Fields "userId", "resourceId", and "action" are required.');
        }

        const result = dal.executeRequest({
          userId: body.userId,
          resourceId: body.resourceId,
          action: body.action,
          environment: body.environment || {},
          userOverrides: body.userOverrides || {},
          resourceOverrides: body.resourceOverrides || {},
          payload: body.payload || null,
          recordId: body.recordId ?? null
        });

        return sendJson(res, 200, result);
      }

      if (method === 'GET' && pathname === '/api/policies') {
        return sendJson(res, 200, { policies: policyStore.getAllPolicies() });
      }

      if (method === 'POST' && pathname === '/api/policies') {
        const body = await readJsonBody(req);
        const created = policyStore.createPolicy(body);
        return sendJson(res, 201, { policy: created });
      }

      if (method === 'POST' && pathname === '/api/policies/reset') {
        const policies = policyStore.resetToSeed();
        return sendJson(res, 200, { policies });
      }

      const policyMatch = pathname.match(/^\/api\/policies\/([^/]+)$/);
      if (policyMatch) {
        const policyId = decodeURIComponent(policyMatch[1]);
        if (method === 'GET') {
          return sendJson(res, 200, { policy: policyStore.getPolicyById(policyId) });
        }
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const updated = policyStore.updatePolicy(policyId, body);
          return sendJson(res, 200, { policy: updated });
        }
        if (method === 'DELETE') {
          const deleted = policyStore.deletePolicy(policyId);
          return sendJson(res, 200, deleted);
        }
      }

      if (method === 'GET' && pathname === '/api/audit-logs') {
        const logs = auditLogger.queryLogs({
          search: urlObj.searchParams.get('search') || '',
          decision: urlObj.searchParams.get('decision') || '',
          userId: urlObj.searchParams.get('userId') || '',
          tenantId: urlObj.searchParams.get('tenantId') || '',
          action: urlObj.searchParams.get('action') || '',
          limit: urlObj.searchParams.get('limit') || 100
        });
        return sendJson(res, 200, { logs, metrics: auditLogger.getMetrics() });
      }

      if (method === 'POST' && pathname === '/api/reset-data') {
        resetSampleData(db, seedDataPath);
        return sendJson(res, 200, { reset: true, message: 'Sample multi-tenant tables restored to default state.' });
      }

      throw new NotFoundError(`API route "${method} ${pathname}" not found.`);
    } catch (err) {
      if (err instanceof AppError) {
        return sendJson(res, err.statusCode, err.toJSON());
      }
      console.error('Unexpected API error:', err);
      return sendJson(res, 500, {
        error: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred.',
        statusCode: 500
      });
    }
  };
}

export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const MAX_BYTES = 1024 * 1024;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        reject(new ValidationError('Request payload exceeds 1MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
      } catch {
        reject(new ValidationError('Invalid JSON request body.'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}
