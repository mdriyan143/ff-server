import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { User } from '../models/User';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import { hashToken } from '../utils/jwt';
import { sendEmail } from './emailService';

const LIFETIME_MS = 30 * 60 * 1000;
const RESEND_AFTER_MS = 2 * 60 * 1000;

/**
 * Emails a one-time link. Staff are left out: their password is reset with RESET_ADMIN,
 * so a mailbox alone can never take over an admin account.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  // One atomic update, so repeated requests cannot flood a mailbox
  const user = await User.findOneAndUpdate(
    {
      email: email.trim().toLowerCase(),
      role: 'player',
      status: 'active',
      $or: [
        { resetTokenExpires: null },
        { resetTokenExpires: { $lt: new Date(now + LIFETIME_MS - RESEND_AFTER_MS) } },
      ],
    },
    { $set: { resetTokenHash: hashToken(token), resetTokenExpires: new Date(now + LIFETIME_MS) } }
  );
  if (!user) return;

  // After # the token is never sent to a web server or written to its logs
  const link = `${env.CLIENT_URL}/reset-password#token=${token}`;
  await sendEmail({
    to: user.email,
    subject: 'E-SPORTS Hub: password reset / পাসওয়ার্ড রিসেট',
    text: [
      `Hello ${user.username},`,
      '',
      'Open this link to set a new password. It works once, for 30 minutes.',
      'নতুন পাসওয়ার্ড দিতে লিংকটি খুলুন। লিংকটি একবার কাজ করবে, ৩০ মিনিট পর্যন্ত।',
      '',
      link,
      '',
      'If you did not ask for this, ignore this email.',
    ].join('\n'),
  });
}

export async function resetPassword(token: string, password: string): Promise<void> {
  const passwordHash = await bcrypt.hash(password, 12);
  // Matching and clearing in one step makes the link single use
  const user = await User.findOneAndUpdate(
    {
      resetTokenHash: hashToken(token),
      resetTokenExpires: { $gt: new Date() },
      role: 'player',
      status: 'active',
    },
    {
      // Signs out every device that used the old password
      $set: { passwordHash, refreshTokenHashes: [] },
      $unset: { resetTokenHash: '', resetTokenExpires: '' },
    }
  );
  if (!user) {
    throw new AppError('This reset link is invalid or has expired', 400, 'INVALID_RESET_LINK');
  }
}
