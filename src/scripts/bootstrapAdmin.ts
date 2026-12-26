import { connectDB, disconnectDB } from '../config/db';
import { env } from '../config/env';
import { isUsableAdminPassword, upsertSuperAdmin } from '../services/bootstrapService';
import { seedDefaults } from './seedData';

async function bootstrap() {
  if (!isUsableAdminPassword(env.BOOTSTRAP_ADMIN_PASSWORD)) {
    throw new Error('Set BOOTSTRAP_ADMIN_PASSWORD to a private password of at least 12 characters');
  }

  await connectDB();
  await seedDefaults();
  console.log(`Super admin ready: ${await upsertSuperAdmin()}`);
  await disconnectDB();
}

bootstrap().catch((err) => {
  console.error('Bootstrap admin failed:', err);
  process.exit(1);
});
