import bcrypt from 'bcryptjs';
import { connectDB, disconnectDB } from '../config/db';
import { env } from '../config/env';
import { User } from '../models/User';
import { UserProfile } from '../models/UserProfile';
import { ensureWallet } from '../services/walletService';
import { seedDefaults } from './seedData';

async function bootstrap() {
  const password = env.BOOTSTRAP_ADMIN_PASSWORD;
  if (password.length < 12 || password === 'Admin@FFTourBD2026!') {
    throw new Error('Set BOOTSTRAP_ADMIN_PASSWORD to a private password of at least 12 characters');
  }

  await connectDB();
  await seedDefaults();

  const passwordHash = await bcrypt.hash(password, 12);
  const existing = await User.findOne({ email: env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase() });

  if (existing) {
    existing.role = 'super_admin';
    existing.status = 'active';
    existing.isVerified = true;
    // Someone may have pre-registered this email: never keep their password or sessions
    existing.passwordHash = passwordHash;
    existing.refreshTokenHashes = [];
    await existing.save();
    console.log(`Updated existing user ${existing.email} to super_admin.`);
  } else {
    const admin = await User.create({
      username: 'superadmin',
      email: env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
      passwordHash,
      role: 'super_admin',
      status: 'active',
      isVerified: true,
      referralCode: 'SUPERADMIN',
    });

    await UserProfile.create({
      userId: admin._id,
      fullName: env.BOOTSTRAP_ADMIN_NAME,
      inGameName: 'FFBD_Admin',
      freeFireUid: '100000000',
      region: 'BD',
    });
    await ensureWallet(admin._id.toString());
    console.log(`Bootstrapped new super_admin: ${admin.email}`);
  }

  await disconnectDB();
}

bootstrap().catch((err) => {
  console.error('Bootstrap admin failed:', err);
  process.exit(1);
});
