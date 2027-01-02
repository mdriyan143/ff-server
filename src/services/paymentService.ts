import { Payment, IPayment } from '../models/Payment';
import { AppError, NotFoundError } from '../utils/errors';
import { runInTransaction } from '../utils/transactions';
import { creditWallet } from './walletService';
import { payReferralBonus } from './referralService';
import { confirmPendingPaymentRegistration } from './registrationService';
import { createNotification } from './notificationService';
import { emitToMatch } from './socketService';
import { getMatchSlotSummary } from './slotService';
import { escapeRegex } from '../utils/regex';

// Case-insensitive because ids saved earlier were not normalised
const sameTransactionId = (id: string) => ({ $regex: `^${escapeRegex(id)}$`, $options: 'i' });

/**
 * Single place where a pending payment becomes verified or failed, so that the
 * status change and the money movement always happen together and only once.
 */
export async function settlePayment(params: {
  paymentId: string;
  approved: boolean;
  gatewayTransactionId?: string;
  verifiedBy?: string;
}): Promise<IPayment> {
  const outcome = await runInTransaction(async (session) => {
    // Atomic claim: only one caller can move a payment out of 'pending'
    const payment = await Payment.findOneAndUpdate(
      { _id: params.paymentId, status: 'pending' },
      {
        $set: {
          status: params.approved ? 'verified' : 'failed',
          ...(params.approved ? { verifiedAt: new Date() } : {}),
          ...(params.verifiedBy ? { verifiedBy: params.verifiedBy } : {}),
          ...(params.gatewayTransactionId
            ? { gatewayTransactionId: params.gatewayTransactionId }
            : {}),
        },
      },
      { new: true, session: session ?? undefined }
    );

    if (!payment) {
      const exists = await Payment.exists({ _id: params.paymentId }).session(session ?? null);
      if (!exists) throw new NotFoundError('Payment not found');
      throw new AppError('Payment is already processed', 400, 'ALREADY_PROCESSED');
    }

    if (!params.approved) return { payment, matchId: undefined, toWallet: false };

    if (payment.gatewayTransactionId) {
      const alreadyCredited = await Payment.exists({
        _id: { $ne: payment._id },
        status: 'verified',
        gatewayTransactionId: sameTransactionId(payment.gatewayTransactionId),
      }).session(session ?? null);
      if (alreadyCredited) {
        // Thrown inside the transaction, so the claim above is rolled back
        throw new AppError('This transaction ID was already credited', 409, 'DUPLICATE_TRANSACTION');
      }
    }

    let matchId: string | undefined;
    let toWallet = payment.purpose === 'wallet_deposit';
    if (payment.purpose === 'tournament_entry' && payment.referenceId) {
      const registration = await confirmPendingPaymentRegistration(
        payment.referenceId.toString(),
        payment._id.toString(),
        payment.amount,
        session
      );
      // Reservation expired, cancelled or already paid: keep the player's money in the wallet
      if (registration) matchId = registration.matchId.toString();
      else toWallet = true;
    }

    if (toWallet) {
      await creditWallet({
        userId: payment.userId.toString(),
        amount: payment.amount,
        type: 'deposit',
        idempotencyKey: `deposit:${payment._id.toString()}`,
        description: `Verified payment via ${payment.provider} (Ref: ${payment.gatewayTransactionId || payment._id})`,
        referenceType: 'Payment',
        referenceId: payment._id.toString(),
        actorId: params.verifiedBy,
        session,
      });
    }
    return { payment, matchId, toWallet };
  });

  const { payment, matchId, toWallet } = outcome;
  if (matchId) {
    emitToMatch(matchId, 'match:slots_updated', await getMatchSlotSummary(matchId));
  }
  if (params.approved) {
    // The payment is already settled, so a bonus problem must not turn it into an error
    await payReferralBonus(payment.userId.toString()).catch((err) =>
      console.error('Referral bonus failed:', err)
    );
  }
  await createNotification({
    userId: payment.userId.toString(),
    type: 'payment',
    title: params.approved ? 'Payment Verified' : 'Payment Rejected',
    message: !params.approved
      ? `Your payment of BDT ${payment.amount} could not be verified.`
      : toWallet
      ? `BDT ${payment.amount} has been credited to your wallet.`
      : `Your entry fee of BDT ${payment.amount} is confirmed.`,
    link: '/dashboard?tab=wallet',
  });

  return payment;
}

/** A gateway transaction id may only back one live payment, whatever provider label is used. */
export async function assertTransactionIdUnused(gatewayTransactionId: string): Promise<void> {
  const used = await Payment.exists({
    gatewayTransactionId: sameTransactionId(gatewayTransactionId),
    status: { $in: ['pending', 'verified'] },
  });
  if (used) {
    throw new AppError('This transaction ID was already submitted', 409, 'DUPLICATE_TRANSACTION');
  }
}
