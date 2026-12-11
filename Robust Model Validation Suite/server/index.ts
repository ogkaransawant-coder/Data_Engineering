import { createApp } from './app';

const PORT = Number(process.env.PORT || 3001);
const app = createApp();

app.listen(PORT, () => {
  console.log(`ValiNet API server listening on http://localhost:${PORT}`);
});
