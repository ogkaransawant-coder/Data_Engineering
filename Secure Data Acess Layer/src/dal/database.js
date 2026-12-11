import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Initializes the SQLite database schema and seeds multi-tenant metadata & analytics tables.
 */
export function initializeDatabase(dbPath, seedDataPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  createSchema(db);
  seedIfEmpty(db, seedDataPath);

  return db;
}

function createSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tier TEXT NOT NULL,
      region TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      persona TEXT NOT NULL,
      primary_tenant_id TEXT NOT NULL,
      assigned_tenants_json TEXT NOT NULL,
      department TEXT NOT NULL,
      clearance_level INTEGER NOT NULL,
      mfa_verified INTEGER NOT NULL,
      account_status TEXT NOT NULL,
      pii_authorized INTEGER NOT NULL,
      can_administer_tenant INTEGER NOT NULL,
      contract_active INTEGER NOT NULL,
      authorized_datasets_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      dataset_id TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      min_clearance INTEGER NOT NULL,
      owner_department TEXT NOT NULL,
      contains_pii INTEGER NOT NULL,
      pii_fields_json TEXT NOT NULL,
      partner_accessible INTEGER NOT NULL,
      immutable INTEGER NOT NULL,
      write_protected INTEGER NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS policies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      effect TEXT NOT NULL CHECK (effect IN ('ALLOW', 'DENY')),
      priority INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      conditions_json TEXT NOT NULL,
      obligations_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_persona TEXT NOT NULL,
      user_tenant_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      resource_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      action TEXT NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('ALLOW', 'DENY')),
      matched_policy_id TEXT,
      matched_policy_name TEXT NOT NULL,
      denial_reason TEXT,
      environment_json TEXT NOT NULL,
      evaluated_attributes_json TEXT NOT NULL,
      execution_time_ms REAL NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs (timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_decision ON audit_logs (decision);
    CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs (tenant_id);
    CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs (user_id);

    CREATE TABLE IF NOT EXISTS sales_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      quarter TEXT NOT NULL,
      region TEXT NOT NULL,
      product_line TEXT NOT NULL,
      revenue_usd REAL NOT NULL,
      orders_count INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      ssn_last4 TEXT NOT NULL,
      phone TEXT NOT NULL,
      segment TEXT NOT NULL,
      lifetime_value REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS partner_benchmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      category TEXT NOT NULL,
      benchmark_index REAL NOT NULL,
      yoy_growth_pct REAL NOT NULL,
      partner_visible INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS tenant_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      config_key TEXT NOT NULL,
      config_value TEXT NOT NULL,
      updated_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS financial_ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      fiscal_period TEXT NOT NULL,
      account_code TEXT NOT NULL,
      cost_center TEXT NOT NULL,
      amount_usd REAL NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rd_telemetry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      cluster_id TEXT NOT NULL,
      experiment_tag TEXT NOT NULL,
      utilization_pct REAL NOT NULL,
      classification TEXT NOT NULL
    );
  `);
}

function seedIfEmpty(db, seedDataPath) {
  const tenantCount = db.prepare('SELECT COUNT(*) AS count FROM tenants').get().count;
  if (tenantCount === 0) {
    resetSampleData(db, seedDataPath);
  }
}

export function resetSampleData(db, seedDataPath) {
  const seed = JSON.parse(fs.readFileSync(seedDataPath, 'utf-8'));

  db.exec(`
    DELETE FROM tenants;
    DELETE FROM users;
    DELETE FROM resources;
    DELETE FROM sales_metrics;
    DELETE FROM customer_profiles;
    DELETE FROM partner_benchmarks;
    DELETE FROM tenant_configs;
    DELETE FROM financial_ledgers;
    DELETE FROM rd_telemetry;
  `);

  const insertTenant = db.prepare('INSERT INTO tenants (id, name, tier, region) VALUES (?, ?, ?, ?)');
  for (const t of seed.tenants) {
    insertTenant.run(t.id, t.name, t.tier, t.region);
  }

  const insertUser = db.prepare(`
    INSERT INTO users (
      id, name, email, persona, primary_tenant_id, assigned_tenants_json,
      department, clearance_level, mfa_verified, account_status, pii_authorized,
      can_administer_tenant, contract_active, authorized_datasets_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const u of seed.users) {
    insertUser.run(
      u.id,
      u.name,
      u.email,
      u.persona,
      u.primaryTenantId,
      JSON.stringify(u.assignedTenants),
      u.department,
      u.clearanceLevel,
      u.mfaVerified ? 1 : 0,
      u.accountStatus,
      u.piiAuthorized ? 1 : 0,
      u.canAdministerTenant ? 1 : 0,
      u.contractActive ? 1 : 0,
      JSON.stringify(u.authorizedDatasets || [])
    );
  }

  const insertResource = db.prepare(`
    INSERT INTO resources (
      id, name, table_name, tenant_id, dataset_id, resource_type, sensitivity,
      min_clearance, owner_department, contains_pii, pii_fields_json,
      partner_accessible, immutable, write_protected, description
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const r of seed.resources) {
    insertResource.run(
      r.id,
      r.name,
      r.tableName,
      r.tenantId,
      r.datasetId,
      r.resourceType,
      r.sensitivity,
      r.minClearance,
      r.ownerDepartment,
      r.containsPii ? 1 : 0,
      JSON.stringify(r.piiFields || []),
      r.partnerAccessible ? 1 : 0,
      r.immutable ? 1 : 0,
      r.writeProtected ? 1 : 0,
      r.description
    );
  }

  seedTableRows(db, seed.tableData);
  return seed;
}

function seedTableRows(db, tableData) {
  const salesStmt = db.prepare(
    'INSERT INTO sales_metrics (id, tenant_id, quarter, region, product_line, revenue_usd, orders_count) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const row of tableData.sales_metrics || []) {
    salesStmt.run(row.id, row.tenant_id, row.quarter, row.region, row.product_line, row.revenue_usd, row.orders_count);
  }

  const custStmt = db.prepare(
    'INSERT INTO customer_profiles (id, tenant_id, customer_name, customer_email, ssn_last4, phone, segment, lifetime_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const row of tableData.customer_profiles || []) {
    custStmt.run(row.id, row.tenant_id, row.customer_name, row.customer_email, row.ssn_last4, row.phone, row.segment, row.lifetime_value);
  }

  const partnerStmt = db.prepare(
    'INSERT INTO partner_benchmarks (id, tenant_id, category, benchmark_index, yoy_growth_pct, partner_visible) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const row of tableData.partner_benchmarks || []) {
    partnerStmt.run(row.id, row.tenant_id, row.category, row.benchmark_index, row.yoy_growth_pct, row.partner_visible);
  }

  const configStmt = db.prepare(
    'INSERT INTO tenant_configs (id, tenant_id, config_key, config_value, updated_by) VALUES (?, ?, ?, ?, ?)'
  );
  for (const row of tableData.tenant_configs || []) {
    configStmt.run(row.id, row.tenant_id, row.config_key, row.config_value, row.updated_by);
  }

  const ledgerStmt = db.prepare(
    'INSERT INTO financial_ledgers (id, tenant_id, fiscal_period, account_code, cost_center, amount_usd, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const row of tableData.financial_ledgers || []) {
    ledgerStmt.run(row.id, row.tenant_id, row.fiscal_period, row.account_code, row.cost_center, row.amount_usd, row.status);
  }

  const rdStmt = db.prepare(
    'INSERT INTO rd_telemetry (id, tenant_id, cluster_id, experiment_tag, utilization_pct, classification) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const row of tableData.rd_telemetry || []) {
    rdStmt.run(row.id, row.tenant_id, row.cluster_id, row.experiment_tag, row.utilization_pct, row.classification);
  }
}
