import { User } from '../models/User';
import { WalletLedger } from '../models/WalletLedger';
import { creditWallet } from './walletService';

const REFERRAL_BONUS = 10;
const MAX_REWARDED_REFERRALS = 20;

/**
 * Paid once, after the invited player's first verified payment. Paying at sign up
 * let anyone turn throwaway accounts into withdrawable money.
 */
export async function payReferralBonus(userId: string): Promise<void> {
  const user = await User.findById(userId).select('username referredBy');
  if (!user?.referredBy) return;

  const idempotencyKey = `referral:${userId}`;
  if (await WalletLedger.exists({ idempotencyKey })) return;

  const referrerId = String(user.referredBy);
  const rewarded = await WalletLedger.countDocuments({ userId: referrerId, type: 'referral_bonus' });
  if (rewarded >= MAX_REWARDED_REFERRALS) return;

  await creditWallet({
    userId: referrerId,
    amount: REFERRAL_BONUS,
    type: 'referral_bonus',
    idempotencyKey,
    description: `Referral bonus for inviting ${user.username}`,
    referenceType: 'User',
    referenceId: userId,
  });
}
