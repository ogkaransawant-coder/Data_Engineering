import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeDatabase } from './dal/database.js';
import { PolicyStore } from './abac/policyStore.js';
import { PolicyDecisionPoint } from './abac/pdp.js';
import { AuditLogger } from './audit/auditLogger.js';
import { SecureDataAccessLayer } from './dal/dataAccessLayer.js';
import { createApiRouter } from './api/router.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

export function createAbacApplication({
  dbPath = path.join(ROOT_DIR, 'data', 'abac_platform.db'),
  seedDataPath = path.join(ROOT_DIR, 'data', 'seed-data.json'),
  policiesSeedPath = path.join(ROOT_DIR, 'config', 'policies.seed.json'),
  publicDir = path.join(ROOT_DIR, 'public'),
  seedAuditBaseline = false
} = {}) {
  const db = initializeDatabase(dbPath, seedDataPath);
  const policyStore = new PolicyStore(db, policiesSeedPath);
  policyStore.ensureSeeded();

  const pdp = new PolicyDecisionPoint(policyStore);
  const auditLogger = new AuditLogger(db);
  const dal = new SecureDataAccessLayer({ db, pdp, auditLogger });

  if (seedAuditBaseline) {
    seedInitialAuditEvents(db, dal);
  }

  const handleApi = createApiRouter({
    db,
    dal,
    policyStore,
    auditLogger,
    seedDataPath
  });

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (urlObj.pathname.startsWith('/api/')) {
      return handleApi(req, res, urlObj);
    }

    return serveStaticFile(publicDir, urlObj.pathname, res);
  });

  return {
    server,
    db,
    policyStore,
    pdp,
    auditLogger,
    dal,
    close: () => {
      server.close();
      db.close();
    }
  };
}

function serveStaticFile(publicDir, requestPath, res) {
  const normalizedPath = requestPath === '/' ? '/index.html' : requestPath;
  const resolvedPublic = path.resolve(publicDir);
  const targetPath = path.resolve(path.join(resolvedPublic, normalizedPath));

  // Prevent path traversal outside public/
  if (!targetPath.startsWith(resolvedPublic + path.sep) && targetPath !== resolvedPublic) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let fileToServe = targetPath;
  if (!fs.existsSync(fileToServe) || fs.statSync(fileToServe).isDirectory()) {
    // Fallback to index.html for unknown non-asset paths
    if (!path.extname(normalizedPath)) {
      fileToServe = path.join(resolvedPublic, 'index.html');
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
  }

  const ext = path.extname(fileToServe).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(fileToServe);

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache'
  });
  res.end(content);
}

/**
 * Generates realistic baseline audit records on first boot using the actual PDP + DAL
 * so the dashboard immediately demonstrates ALLOW and DENY decisions.
 */
function seedInitialAuditEvents(db, dal) {
  const existing = db.prepare('SELECT COUNT(*) AS count FROM audit_logs').get().count;
  if (existing > 0) {
    return;
  }

  const baselineRequests = [
    {
      userId: 'usr-analyst-01',
      resourceId: 'res-acme-sales',
      action: 'read',
      environment: { hourOfDay: 10, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 12, country: 'US' }
    },
    {
      userId: 'usr-analyst-01',
      resourceId: 'res-globex-sales',
      action: 'read',
      environment: { hourOfDay: 11, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 14, country: 'US' }
    },
    {
      userId: 'usr-partner-01',
      resourceId: 'res-acme-partner',
      action: 'read',
      environment: { hourOfDay: 13, networkZone: 'partner_gateway', deviceTrusted: true, riskScore: 18, country: 'US' }
    },
    {
      userId: 'usr-admin-01',
      resourceId: 'res-globex-ledger',
      action: 'delete',
      environment: { hourOfDay: 14, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 10, country: 'US' }
    },
    {
      userId: 'usr-analyst-02',
      resourceId: 'res-acme-pii',
      action: 'read',
      environment: { hourOfDay: 15, networkZone: 'corporate_vpn', deviceTrusted: true, riskScore: 16, country: 'US' }
    },
    {
      userId: 'usr-analyst-01',
      resourceId: 'res-acme-pii',
      action: 'read',
      environment: { hourOfDay: 16, networkZone: 'public_internet', deviceTrusted: false, riskScore: 55, country: 'US' }
    }
  ];

  for (const req of baselineRequests) {
    try {
      dal.executeRequest(req);
    } catch {
      // Expected AuthorizationError for baseline DENY scenarios; already logged to audit_logs
    }
  }
}
