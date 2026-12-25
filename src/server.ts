import http from 'http';
import { createApp } from './app';
import { connectDB } from './config/db';
import { env } from './config/env';
import { initSocketIO } from './services/socketService';
import { seedDatabaseIfEmpty } from './scripts/seedData';

async function start() {
  await connectDB();

  if (env.USE_IN_MEMORY_DB) {
    await seedDatabaseIfEmpty();
  }

  const app = createApp();
  const server = http.createServer(app);
  initSocketIO(server);

  server.listen(env.PORT, () => {
    console.log(`FF TOUR BD API running on http://localhost:${env.PORT}`);
    console.log(`Swagger Docs available at http://localhost:${env.PORT}/api/docs`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
