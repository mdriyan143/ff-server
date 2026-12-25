import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { Payment } from '../../models/Payment';
import { Registration } from '../../models/Registration';
import { AppError, NotFoundError } from '../../utils/errors';
import { confirmPendingPaymentRegistration } from '../../services/registrationService';
import { creditWallet } from '../../services/walletService';

const router = Router();

router.post(
  '/initiate',
  authenticate,
  validateBody(
    z.object({
      registrationId: z.string(),
      provider: z.enum(['sslcommerz', 'bkash', 'nagad', 'manual_bkash', 'manual_nagad']),
      gatewayTransactionId: z.string().optional(),
      senderPhone: z.string().optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { registrationId, provider, gatewayTransactionId, senderPhone } = req.body;
      const reg = await Registration.findById(registrationId).populate('tournamentId');
      if (!reg) throw new NotFoundError('Registration not found');
      if (reg.userId.toString() !== req.user!.id) {
        throw new AppError('Unauthorized registration access', 403, 'FORBIDDEN');
      }
      if (reg.status !== 'pending_payment') {
        throw new AppError('Registration does not require payment', 400, 'INVALID_STATE');
      }

      const t = reg.tournamentId as unknown as { entryFee: number; entryFeeUnit: string; teamSize: number };
      const amount = t.entryFeeUnit === 'team' ? t.entryFee : t.entryFee * t.teamSize;

      const payment = await Payment.create({
        userId: req.user!.id,
        purpose: 'tournament_entry',
        provider,
        amount,
        currency: 'BDT',
        idempotencyKey: `regpay:${reg._id.toString()}:${crypto.randomUUID().slice(0, 8)}`,
        gatewayTransactionId,
        senderPhone,
        referenceType: 'Registration',
        referenceId: reg._id,
        status: 'pending',
      });

      res.status(201).json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }
);

// Server-side gateway callback verification (e.g., SSLCommerz IPN / bKash webhook)
router.post('/verify-callback', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { paymentId, gatewayTransactionId, status } = req.body as {
      paymentId: string;
      gatewayTransactionId: string;
      status: 'VALID' | 'FAILED';
    };

    const payment = await Payment.findById(paymentId);
    if (!payment) throw new NotFoundError('Payment record not found');
    if (payment.status === 'verified') {
      return res.json({ success: true, data: payment, message: 'Already verified' });
    }

    if (status !== 'VALID') {
      payment.status = 'failed';
      await payment.save();
      return res.json({ success: true, data: payment });
    }

    payment.status = 'verified';
    payment.gatewayTransactionId = gatewayTransactionId;
    payment.verifiedAt = new Date();
    await payment.save();

    if (payment.purpose === 'tournament_entry' && payment.referenceId) {
      await confirmPendingPaymentRegistration(
        payment.referenceId.toString(),
        payment._id.toString(),
        payment.amount
      );
    } else if (payment.purpose === 'wallet_deposit') {
      await creditWallet({
        userId: payment.userId.toString(),
        amount: payment.amount,
        type: 'deposit',
        idempotencyKey: `deposit:${payment._id.toString()}`,
        description: `Verified deposit via ${payment.provider}`,
        referenceType: 'Payment',
        referenceId: payment._id.toString(),
      });
    }

    res.json({ success: true, data: payment });
  } catch (err) {
    next(err);
  }
});

router.get('/my', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const payments = await Payment.find({ userId: req.user!.id }).sort({ createdAt: -1 });
    res.json({ success: true, data: payments });
  } catch (err) {
    next(err);
  }
});

export default router;
