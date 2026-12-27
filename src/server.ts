import http from 'http';
import { createApp } from './app';
import { connectDB, supportsTransactions } from './config/db';
import { env } from './config/env';
import { initSocketIO } from './services/socketService';
import { seedDatabaseIfEmpty } from './scripts/seedData';

async function start() {
  await connectDB();

  // Without transactions, concurrent requests can pay or refund the same money twice
  if (env.NODE_ENV === 'production' && !(await supportsTransactions())) {
    throw new Error('Production requires a MongoDB replica set or Atlas cluster (transactions)');
  }

  if (env.USE_IN_MEMORY_DB) {
    await seedDatabaseIfEmpty();
  }

  const app = createApp();
  const server = http.createServer(app);
  initSocketIO(server);

  server.listen(env.PORT, () => {
    console.log(`E SPORTS Hub API running on http://localhost:${env.PORT}`);
    console.log(`Swagger Docs available at http://localhost:${env.PORT}/api/docs`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
