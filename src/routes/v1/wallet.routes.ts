import { Router, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { WalletLedger } from '../../models/WalletLedger';
import { Payment } from '../../models/Payment';
import { ensureWallet } from '../../services/walletService';
import { assertTransactionIdUnused } from '../../services/paymentService';

const router = Router();

router.get('/', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const wallet = await ensureWallet(req.user!.id);
    res.json({ success: true, data: wallet });
  } catch (err) {
    next(err);
  }
});

router.get('/ledger', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const entries = await WalletLedger.find({ userId: req.user!.id })
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, data: entries });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/deposit-request',
  authenticate,
  validateBody(
    z.object({
      amount: z.number().min(20).max(50000).multipleOf(0.01),
      provider: z.enum(['manual_bkash', 'manual_nagad', 'bkash', 'nagad']),
      gatewayTransactionId: z.string().trim().toUpperCase().min(4).max(60),
      senderPhone: z.string().min(6).max(20).optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { amount, provider, gatewayTransactionId, senderPhone } = req.body;
      const wallet = await ensureWallet(req.user!.id);
      await assertTransactionIdUnused(gatewayTransactionId);

      const payment = await Payment.create({
        userId: req.user!.id,
        purpose: 'wallet_deposit',
        provider,
        amount,
        currency: 'BDT',
        idempotencyKey: `dep:${req.user!.id}:${provider}:${gatewayTransactionId}:${crypto.randomUUID().slice(0, 6)}`,
        gatewayTransactionId,
        senderPhone,
        referenceType: 'Wallet',
        referenceId: wallet._id,
        status: 'pending',
      });

      res.status(201).json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
