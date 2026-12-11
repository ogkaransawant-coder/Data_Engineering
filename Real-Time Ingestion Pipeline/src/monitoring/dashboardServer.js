import http from 'node:http';

function renderDashboardHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>IoT Streaming Ingestion &amp; Schema Drift Monitor</title>
  <style>
    :root {
      --bg: #0f172a; --card: #1e293b; --border: #334155;
      --text: #e2e8f0; --muted: #94a3b8; --accent: #38bdf8;
      --ok: #22c55e; --warn: #f59e0b; --crit: #ef4444;
    }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); padding: 24px; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .sub { color: var(--muted); font-size: 13px; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin-bottom: 20px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
    .label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .val { font-size: 26px; font-weight: 700; margin-top: 6px; color: var(--accent); }
    .val.ok { color: var(--ok); } .val.warn { color: var(--warn); } .val.crit { color: var(--crit); }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
    @media (max-width: 900px) { .two-col { grid-template-columns: 1fr; } }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .badge { padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .badge.WARN { background: rgba(245,158,11,0.2); color: #fbbf24; }
    .badge.CRITICAL { background: rgba(239,68,68,0.2); color: #f87171; }
    .badge.INFO { background: rgba(56,189,248,0.2); color: #7dd3fc; }
  </style>
</head>
<body>
  <h1>IoT Real-Time Ingestion &amp; Schema Drift Monitor</h1>
  <div class="sub">Auto-refreshes every 2 seconds &bull; Micro-batch SQLite Warehouse + Partitioned Lakehouse</div>
  <div id="kpis" class="grid"></div>
  <div class="two-col">
    <div class="card">
      <div class="label">Site Telemetry Summary (Warehouse View)</div>
      <table id="sites"><thead><tr><th>Site</th><th>Readings</th><th>Avg °C</th><th>Humidity %</th><th>Schema</th></tr></thead><tbody></tbody></table>
    </div>
    <div class="card">
      <div class="label">Schema Drift Audit</div>
      <table id="drift"><thead><tr><th>Version</th><th>Drift Status</th><th>Events</th></tr></thead><tbody></tbody></table>
    </div>
  </div>
  <div class="two-col">
    <div class="card">
      <div class="label">Recent Monitoring Alerts</div>
      <table id="alerts"><thead><tr><th>Severity</th><th>Type</th><th>Message</th></tr></thead><tbody></tbody></table>
    </div>
    <div class="card">
      <div class="label">Dead-Letter Queue (Quarantined Records)</div>
      <table id="dlq"><thead><tr><th>Record</th><th>Error Code</th><th>Reason</th></tr></thead><tbody></tbody></table>
    </div>
  </div>
  <script>
    async function refresh() {
      const res = await fetch('/api/snapshot');
      const data = await res.json();
      const c = data.monitor.counters;
      document.getElementById('kpis').innerHTML = [
        ['Events Consumed', c.eventsConsumed, ''],
        ['Warehouse Loaded', c.eventsSucceeded, 'ok'],
        ['DLQ Quarantined', c.eventsQuarantined, c.eventsQuarantined ? 'crit' : 'ok'],
        ['Schema Versions', data.schemas.length, 'warn'],
        ['Coerced / Normalized', c.coercedRecords + c.unitConvertedRecords, ''],
        ['Batches Committed', c.batchesCommitted, '']
      ].map(([l, v, cls]) => '<div class="card"><div class="label">' + l + '</div><div class="val ' + cls + '">' + v + '</div></div>').join('');

      document.querySelector('#sites tbody').innerHTML = (data.warehouse.siteSummary || []).map(r =>
        '<tr><td>' + r.site_id + '</td><td>' + r.reading_count + '</td><td>' + r.avg_temp_c + '</td><td>' + (r.avg_humidity_pct ?? '-') + '</td><td>v' + r.latest_schema_version + '</td></tr>'
      ).join('');

      document.querySelector('#drift tbody').innerHTML = (data.warehouse.driftAudit || []).map(r =>
        '<tr><td>v' + r.schema_version + '</td><td>' + r.drift_status + '</td><td>' + r.event_count + '</td></tr>'
      ).join('');

      document.querySelector('#alerts tbody').innerHTML = (data.monitor.recentAlerts || []).slice(0, 8).map(a =>
        '<tr><td><span class="badge ' + a.severity + '">' + a.severity + '</span></td><td>' + a.alertType + '</td><td>' + a.message + '</td></tr>'
      ).join('');

      document.querySelector('#dlq tbody').innerHTML = (data.warehouse.recentDlq || []).slice(0, 8).map(d =>
        '<tr><td>' + d.record_id + '</td><td>' + d.error_code + '</td><td>' + d.reason + '</td></tr>'
      ).join('');
    }
    refresh();
    setInterval(refresh, 2000);
  </script>
</body>
</html>`;
}

/**
 * Lightweight HTTP observability server exposing `/health`, `/metrics` (Prometheus),
 * `/api/snapshot`, and an interactive HTML monitoring UI.
 */
export class DashboardServer {
  constructor({ pipeline, port = 8080 }) {
    this.pipeline = pipeline;
    this.port = port;
    this.server = null;
  }

  handleRequest(req, res) {
    const url = req.url?.split('?')[0] ?? '/';
    if (url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', running: this.pipeline.consumer.running }));
      return;
    }
    if (url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
      res.end(this.pipeline.monitor.toPrometheusText());
      return;
    }
    if (url === '/api/snapshot') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(this.pipeline.getStatus()));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderDashboardHtml());
  }

  start() {
    this.server = http.createServer((req, res) => this.handleRequest(req, res));

    return new Promise((resolve) => {
      this.server.listen(this.port, '127.0.0.1', () => {
        const addr = this.server.address();
        resolve({ port: addr.port, url: `http://127.0.0.1:${addr.port}` });
      });
    });
  }

  stop() {
    if (!this.server) return Promise.resolve();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}
