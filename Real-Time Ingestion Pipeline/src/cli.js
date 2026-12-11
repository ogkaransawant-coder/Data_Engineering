import fs from 'node:fs';
import path from 'node:path';
import { IngestionPipeline } from './pipeline/orchestrator.js';
import { DashboardServer } from './monitoring/dashboardServer.js';
import { buildPhaseMessages } from './simulator/iotProducer.js';

function loadConfig() {
  const cfgPath = path.resolve(process.cwd(), 'config/pipeline.config.json');
  return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
}

function printBanner(title) {
  console.log(`\n=== ${title} ===`);
}

function printSummary(status) {
  const { counters, byDriftCategory, byErrorCode } = status.monitor;
  printBanner('PIPELINE EXECUTION SUMMARY');
  console.log(`Events Consumed:     ${counters.eventsConsumed}`);
  console.log(`Warehouse Loaded:    ${counters.eventsSucceeded}`);
  console.log(`DLQ Quarantined:     ${counters.eventsQuarantined} (rate: ${(counters.dlqRate * 100).toFixed(1)}%)`);
  console.log(`Schema Evolutions:   ${counters.schemaEvolutions} (active versions: ${status.schemas.length})`);
  console.log(`Coerced Records:     ${counters.coercedRecords}`);
  console.log(`Unit Conversions:    ${counters.unitConvertedRecords}`);
  console.log(`Batches Committed:   ${counters.batchesCommitted}`);
  console.log(`Drift Categories:    ${JSON.stringify(byDriftCategory)}`);
  console.log(`DLQ Error Codes:     ${JSON.stringify(byErrorCode)}`);

  printBanner('SCHEMA VERSIONS');
  for (const s of status.schemas) {
    console.log(
      `  v${s.version} [${s.fingerprint}] (${s.compatibility}) -> fields: ${Object.keys(s.fields).join(', ')}`
    );
  }

  printBanner('WAREHOUSE SITE SUMMARY (vw_site_telemetry_summary)');
  console.table(status.warehouse.siteSummary);

  printBanner('LAKEHOUSE PARTITIONS');
  console.log(
    `Commits: ${status.lakehouse.commits}, Total Records: ${status.lakehouse.totalRecords}, Files: ${status.lakehouse.files.length}`
  );
}

async function runDemo() {
  // Clean demo state so each demo run starts fresh and deterministic
  fs.rmSync(path.resolve(process.cwd(), 'data'), { recursive: true, force: true });
  const config = loadConfig();
  const pipeline = new IngestionPipeline(config);

  console.log('Starting Real-Time IoT Streaming Pipeline...');
  await pipeline.start();

  const phases = [
    { phase: 1, count: 12, label: 'Phase 1: Baseline Telemetry (Schema v1)' },
    { phase: 2, count: 12, label: 'Phase 2: Firmware 2.1 Additive + Coercible Drift' },
    { phase: 3, count: 12, label: 'Phase 3: Firmware 2.2 Fahrenheit + Field Rename Drift' },
    { phase: 4, count: 10, label: 'Phase 4: Breaking Drift & Data Quality Anomalies' },
  ];

  for (const p of phases) {
    console.log(`\n-> Producing ${p.label} (${p.count} events)...`);
    const msgs = buildPhaseMessages(p.phase, p.count);
    pipeline.broker.produce(config.pipeline.topic, msgs);
    // Allow streaming consumer & micro-batch flush to process live
    await new Promise((r) => setTimeout(r, 700));
  }

  // Ensure any remaining buffered messages are flushed before shutdown
  await pipeline.drainAll();
  const status = pipeline.getStatus();
  printSummary(status);
  await pipeline.stop();
}

async function runProduce() {
  const phaseArg = process.argv[3] ?? 'all';
  const config = loadConfig();
  const pipeline = new IngestionPipeline(config, { logAlertsToConsole: false });
  const phases = phaseArg === 'all' ? [1, 2, 3, 4] : [Number(phaseArg)];
  let total = 0;

  for (const ph of phases) {
    const msgs = buildPhaseMessages(ph, 10);
    pipeline.broker.produce(config.pipeline.topic, msgs);
    total += msgs.length;
  }
  console.log(`Produced ${total} messages to topic '${config.pipeline.topic}'.`);
  await pipeline.stop();
}

async function runConsume() {
  const config = loadConfig();
  const pipeline = new IngestionPipeline(config);
  const count = await pipeline.drainAll();
  console.log(`Consumed and flushed ${count} pending records.`);
  printSummary(pipeline.getStatus());
  await pipeline.stop();
}

async function runDashboard() {
  const config = loadConfig();
  const pipeline = new IngestionPipeline(config);
  const server = new DashboardServer({
    pipeline,
    port: config.monitoring.dashboardPort,
  });

  await pipeline.start();
  const info = await server.start();
  console.log(`Pipeline running. Dashboard listening at ${info.url}`);

  if (process.argv.includes('--simulate')) {
    let phase = 1;
    setInterval(() => {
      const msgs = buildPhaseMessages(phase, 5);
      pipeline.broker.produce(config.pipeline.topic, msgs);
      phase = (phase % 4) + 1;
    }, 2500);
  }

  process.on('SIGINT', async () => {
    await server.stop();
    await pipeline.stop();
    process.exit(0);
  });
}

async function runInspect() {
  const config = loadConfig();
  const pipeline = new IngestionPipeline(config, { logAlertsToConsole: false });
  printSummary(pipeline.getStatus());
  await pipeline.stop();
}

const cmd = process.argv[2] ?? 'demo';

if (cmd === 'demo') await runDemo();
else if (cmd === 'produce') await runProduce();
else if (cmd === 'consume') await runConsume();
else if (cmd === 'dashboard') await runDashboard();
else if (cmd === 'inspect') await runInspect();
else {
  console.error(`Unknown command '${cmd}'. Use: demo | produce | consume | dashboard | inspect`);
  process.exit(1);
}
