import crypto from 'crypto';
import { IUser, User } from '../models/User';
import { UserProfile } from '../models/UserProfile';
import { ConflictError } from '../utils/errors';
import { ensureWallet, creditWallet } from './walletService';
import { runInTransaction } from '../utils/transactions';

/** Creates a player with profile and wallet, and pays the referral bonus. */
export async function createPlayer(input: {
  username: string;
  email: string;
  passwordHash: string;
  googleId?: string;
  inGameName: string;
  freeFireUid: string;
  phone?: string;
  referralCode?: string;
}) {
  if (await UserProfile.exists({ freeFireUid: input.freeFireUid })) {
    throw new ConflictError('This Free Fire UID is already linked to an account');
  }

  const referrer = input.referralCode
    ? await User.findOne({ referralCode: input.referralCode.trim().toUpperCase() })
    : null;
  const referredBy = referrer?._id.toString();

  const myReferralCode =
    input.username.slice(0, 4).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();

  return runInTransaction(async (session) => {
    const [user] = await User.create(
      [
        {
          username: input.username,
          email: input.email.toLowerCase(),
          passwordHash: input.passwordHash,
          googleId: input.googleId,
          role: 'player',
          status: 'active',
          referralCode: myReferralCode,
          referredBy,
        },
      ],
      { session: session ?? undefined }
    );

    const [profile] = await UserProfile.create(
      [
        {
          userId: user._id,
          inGameName: input.inGameName,
          freeFireUid: input.freeFireUid,
          phone: input.phone,
          region: 'BD',
        },
      ],
      { session: session ?? undefined }
    );

    await ensureWallet(user._id.toString(), session);

    if (referredBy) {
      await creditWallet({
        userId: referredBy,
        amount: 10,
        type: 'referral_bonus',
        idempotencyKey: `referral:${user._id.toString()}`,
        description: `Referral bonus for inviting ${user.username}`,
        referenceType: 'User',
        referenceId: user._id.toString(),
        session,
      });
    }

    return { user: user as IUser, profile };
  });
}
