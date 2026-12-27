import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { Payment } from '../../models/Payment';
import { Registration } from '../../models/Registration';
import { AppError, NotFoundError } from '../../utils/errors';
import { settlePayment, assertTransactionIdUnused } from '../../services/paymentService';
import { startDeposit, confirmDeposit, abandonDeposit } from '../../services/sslcommerzService';
import { env } from '../../config/env';

const router = Router();

router.post(
  '/initiate',
  authenticate,
  validateBody(
    z.object({
      registrationId: z.string(),
      provider: z.enum(['bkash', 'nagad', 'manual_bkash', 'manual_nagad']),
      gatewayTransactionId: z.string().trim().toUpperCase().min(4).max(60).optional(),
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

      if (gatewayTransactionId) await assertTransactionIdUnused(gatewayTransactionId);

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

router.post(
  '/sslcommerz/init',
  authenticate,
  validateBody(z.object({ amount: z.number().int().min(20).max(50000) })),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const apiBaseUrl = `${req.protocol}://${req.get('host')}`;
      const url = await startDeposit(req.user!.id, req.body.amount, apiBaseUrl);
      res.status(201).json({ success: true, data: { url } });
    } catch (err) {
      next(err);
    }
  }
);

const field = (value: unknown) => (typeof value === 'string' ? value : '');

// SSLCommerz posts the player's browser here, so answer with a redirect to the website
const backToSite = (res: Response, result: string) =>
  res.redirect(303, `${env.CLIENT_URL}/dashboard?tab=wallet&payment=${result}`);

router.post('/sslcommerz/success', async (req: Request, res: Response) => {
  try {
    backToSite(res, await confirmDeposit(field(req.body.tran_id), field(req.body.val_id)));
  } catch (err) {
    console.error('SSLCommerz confirmation failed:', err);
    backToSite(res, 'review');
  }
});

router.post(['/sslcommerz/fail', '/sslcommerz/cancel'], async (req: Request, res: Response, next: NextFunction) => {
  try {
    await abandonDeposit(field(req.body.tran_id));
    backToSite(res, req.path.endsWith('cancel') ? 'cancelled' : 'failed');
  } catch (err) {
    next(err);
  }
});

// Server to server notice, in case the player closes the page before returning
router.post('/sslcommerz/ipn', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = field(req.body.status);
    if (status === 'VALID' || status === 'VALIDATED') {
      await confirmDeposit(field(req.body.tran_id), field(req.body.val_id));
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Server-side gateway callback (e.g. relayed SSLCommerz IPN / bKash webhook).
// Never callable by players: requires the shared secret in the x-callback-secret header.
function requireCallbackSecret(req: Request, _res: Response, next: NextFunction): void {
  if (env.PAYMENT_CALLBACK_SECRET.length < 16) {
    return next(new AppError('Gateway callback is not configured', 503, 'CALLBACK_DISABLED'));
  }
  const digest = (v: string) => crypto.createHash('sha256').update(v).digest();
  const given = String(req.headers['x-callback-secret'] || '');
  if (!crypto.timingSafeEqual(digest(given), digest(env.PAYMENT_CALLBACK_SECRET))) {
    return next(new AppError('Invalid callback signature', 401, 'UNAUTHORIZED'));
  }
  next();
}

router.post(
  '/verify-callback',
  requireCallbackSecret,
  validateBody(
    z.object({
      paymentId: z.string().regex(/^[a-f0-9]{24}$/i),
      gatewayTransactionId: z.string().trim().toUpperCase().min(4).max(60),
      status: z.enum(['VALID', 'FAILED']),
    })
  ),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { paymentId, gatewayTransactionId, status } = req.body;
      const existing = await Payment.findById(paymentId);
      if (!existing) throw new NotFoundError('Payment record not found');
      if (existing.status === 'verified') {
        return res.json({ success: true, data: existing, message: 'Already verified' });
      }
      const payment = await settlePayment({
        paymentId,
        approved: status === 'VALID',
        gatewayTransactionId,
      });
      res.json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/my', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const payments = await Payment.find({ userId: req.user!.id }).sort({ createdAt: -1 });
    res.json({ success: true, data: payments });
  } catch (err) {
    next(err);
  }
});

export default router;
