# AegisABAC — Secure Multi-Tenant Data Access Layer

A full-stack, end-to-end **Attribute-Based Access Control (ABAC)** system and Security Operations Dashboard for a multi-tenant analytics platform. Built with **Node.js (v22+/v26+)**, **built-in SQLite (`node:sqlite`)**, and a modular HTML/CSS/ES6+ frontend with zero external runtime dependencies.

---

## Architecture & Request Workflow

Every data request is intercepted by the **Policy Enforcement Point (PEP)** inside the **Secure Data Access Layer (DAL)** before touching the SQLite analytics database:

```
User Request
  └─▶ Attribute Collection (User, Resource, Action, Environment)
        └─▶ Policy Decision Point (PDP: Deny-Overrides + Default-Deny)
              ├─▶ DENY  ─▶ Persistent Audit Log ─▶ 403 ABAC_ACCESS_DENIED (SQL blocked)
              └─▶ ALLOW ─▶ SQLite Query (Tenant Isolation + Row/Column Obligations)
                             └─▶ Persistent Audit Log ─▶ 200 OK + Data & Trace
```

### Key Components

| Module | Path | Responsibility |
| --- | --- | --- |
| **Attribute Collector** | `src/abac/attributeCollector.js` | Normalizes and validates User, Resource, Action, and Environment attributes |
| **Condition Evaluator** | `src/abac/conditionEvaluator.js` | Evaluates static (`eq`, `in`, `gt`, `lte`) and cross-attribute (`containsAttr`, `gteAttr`, `ltAttr`, `eqAttr`) rules |
| **Policy Decision Point** | `src/abac/pdp.js` | Evaluates enabled ABAC policies using **Deny-Overrides with Default-Deny** and generates a full condition trace |
| **Policy Store** | `src/abac/policyStore.js` | Loads configurable policies from `config/policies.seed.json` into SQLite and supports live CRUD |
| **Data Access Layer** | `src/dal/dataAccessLayer.js` | Intercepts `read`, `write`, `delete` queries, enforces tenant isolation (`tenant_id`), row filtering, and PII column masking |
| **Audit Logger** | `src/audit/auditLogger.js` | Persists every ALLOW/DENY decision with full context in SQLite and provides searchable history |
| **Security Dashboard** | `public/` | Responsive web console with KPI telemetry, interactive Access Tester, Decision Inspector, Audit Logs, and Policy Manager |

---

## ABAC Attribute Model

Instead of hard-coded role checks, policies evaluate attributes across four categories:

1. **User Attributes**: `id`, `persona`, `assignedTenants`, `department`, `clearanceLevel` (1–4), `mfaVerified`, `accountStatus`, `piiAuthorized`, `canAdministerTenant`, `contractActive`, `authorizedDatasets`
2. **Resource Attributes**: `id`, `tableName`, `tenantId`, `datasetId`, `resourceType`, `sensitivity`, `minClearance`, `ownerDepartment`, `containsPii`, `piiFields`, `partnerAccessible`, `immutable`, `writeProtected`
3. **Action Attributes**: `name` (`read`, `write`, `delete`), `isMutating`, `isDestructive`
4. **Environment Attributes**: `hourOfDay`, `isBusinessHours`, `networkZone`, `deviceTrusted`, `riskScore`, `country`

### Simulated User Personas & Multi-Tenant Datasets

- **Elena Vance (`Admin`)** — Assigned tenants: `acme-corp`, `globex-inc`; `clearanceLevel: 4`; `canAdministerTenant: true`; `piiAuthorized: false`. Can manage tenant resources across assigned tenants, **cannot** access `stark-labs`, **cannot** delete immutable ledgers, and sees masked PII unless `piiAuthorized` is enabled.
- **Maya Lin (`Analyst`)** — Assigned tenant: `acme-corp`; `department: revenue-analytics`; `clearanceLevel: 2`. Can `read` and `write` her own department's analytics tables during business hours on VPN/LAN, **cannot** `delete`, **cannot** access PII (`minClearance: 3`), and **cannot** cross into `globex-inc`.
- **Jordan Rivera (`Analyst`)** — Assigned tenants: `acme-corp`, `globex-inc`; `department: finance-analytics`; `clearanceLevel: 3`; `piiAuthorized: true`. Can `read` unmasked PII over `corporate_vpn` with a trusted device.
- **Marcus Thorne (`External Partner`)** — Assigned tenant: `acme-corp`; `clearanceLevel: 1`; `authorizedDatasets: ["ds-partner-benchmark"]`. Can `read` partner-accessible datasets with automatic row-level filtering (`partner_visible = 1`) when `riskScore <= 40`, and is denied internal tables or mutating actions.

---

## Prerequisites & Local Execution

### Prerequisites
- **Node.js v22.5.0 or higher** (tested on Node.js v26.14.0 with native `node:sqlite` and `node:test`).
- No external npm packages or cloud services required.

### 1. Run Automated Tests

```bash
npm test
# or directly:
node --test tests/*.test.js
```

### 2. Start the Application

```bash
npm start
# or directly:
node src/server.js
```

Open **http://127.0.0.1:3000** in your browser.

On first startup, the server initializes `data/abac_platform.db`, seeds `config/policies.seed.json` and `data/seed-data.json`, and evaluates 6 baseline requests through the real PDP to populate initial telemetry.

---

## REST API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health status |
| `GET` | `/api/metadata` | Tenants, users, resources, default environment, and supported operators |
| `GET` | `/api/metrics` | Live KPI counters (`totalRequests`, `allowedRequests`, `deniedRequests`, `activeUsers`, `pdpStatus`) |
| `POST` | `/api/access/query` | Evaluates ABAC policy via PDP, logs decision, and executes SQLite query if allowed (returns `200` or `403`) |
| `GET` | `/api/policies` | List all ABAC policies |
| `POST` | `/api/policies` | Create a new ABAC policy |
| `PATCH` | `/api/policies/:id` | Update or enable/disable an existing policy |
| `DELETE` | `/api/policies/:id` | Delete a policy |
| `POST` | `/api/policies/reset` | Restore policies from `config/policies.seed.json` |
| `GET` | `/api/audit-logs` | Search and filter persistent audit history (`search`, `decision`, `userId`, `tenantId`, `action`) |
| `POST` | `/api/reset-data` | Restore sample analytics rows to their initial state |
