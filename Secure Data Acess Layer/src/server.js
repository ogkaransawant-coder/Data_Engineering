import { createAbacApplication } from './appFactory.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';

const app = createAbacApplication({
  seedAuditBaseline: true
});

app.server.listen(PORT, HOST, () => {
  console.log(`ABAC Secure Data Access Platform running at http://${HOST}:${PORT}`);
});

process.on('SIGINT', () => {
  app.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  app.close();
  process.exit(0);
});
