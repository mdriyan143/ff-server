import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { env } from '../config/env';
import { GameMode } from '../models/GameMode';
import { User } from '../models/User';
import { UserProfile } from '../models/UserProfile';
import { seedDefaults } from '../scripts/seedData';
import { ensureWallet } from './walletService';

export function isUsableAdminPassword(password: string): boolean {
  return password.length >= 12 && password !== 'Admin@FFTourBD2026!';
}

/** Creates the BOOTSTRAP_ADMIN_* account, or takes over the account that has that email. */
export async function upsertSuperAdmin(): Promise<string> {
  const email = env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  const passwordHash = await bcrypt.hash(env.BOOTSTRAP_ADMIN_PASSWORD, 12);

  let admin = await User.findOne({ email });
  if (!admin) {
    // A player may already hold the default username or referral code
    const taken = await User.exists({
      $or: [{ username: 'superadmin' }, { referralCode: 'SUPERADMIN' }],
    });
    const suffix = taken ? crypto.randomBytes(3).toString('hex') : '';
    admin = await User.create({
      username: `superadmin${suffix}`,
      email,
      passwordHash,
      referralCode: `SUPERADMIN${suffix}`,
    });
  }

  // Game UIDs are unique and an earlier admin may hold the default one
  const uidTaken = await UserProfile.exists({ freeFireUid: '100000000', userId: { $ne: admin._id } });
  await UserProfile.updateOne(
    { userId: admin._id },
    {
      $setOnInsert: {
        fullName: env.BOOTSTRAP_ADMIN_NAME,
        inGameName: 'FFBD_Admin',
        freeFireUid: uidTaken ? String(crypto.randomInt(100_000_000, 999_999_999)) : '100000000',
        region: 'BD',
      },
    },
    { upsert: true },
  );
  await ensureWallet(admin._id.toString());

  // The role is set last, so a half finished run is retried on the next start.
  // Someone may have pre-registered this email: never keep their password or sessions
  admin.role = 'super_admin';
  admin.status = 'active';
  admin.isVerified = true;
  admin.passwordHash = passwordHash;
  admin.refreshTokenHashes = [];
  await admin.save();
  return admin.email;
}

/**
 * First-run setup for hosts where no command can be run (e.g. Vercel).
 * Leaves existing data alone, unless RESET_ADMIN=true asks to reset the admin.
 */
export async function autoBootstrap(): Promise<void> {
  if (!env.BOOTSTRAP_ADMIN_PASSWORD) return;

  if (!(await GameMode.exists({}))) {
    await seedDefaults();
    console.log('Created the default game modes.');
  }

  if (!env.RESET_ADMIN && (await User.exists({ role: 'super_admin' }))) return;
  if (!isUsableAdminPassword(env.BOOTSTRAP_ADMIN_PASSWORD)) {
    console.warn('Admin not set up: BOOTSTRAP_ADMIN_PASSWORD needs at least 12 characters.');
    return;
  }
  console.log(`Super admin ready: ${await upsertSuperAdmin()}`);
  if (env.RESET_ADMIN) console.warn('Remove RESET_ADMIN now, or the password resets on every start.');
}
