import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireFinanceAdmin } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { WithdrawalRequest } from '../../models/WithdrawalRequest';
import { Wallet } from '../../models/Wallet';
import { debitWallet, creditWallet, ensureWallet } from '../../services/walletService';
import { runInTransaction } from '../../utils/transactions';
import { AppError, NotFoundError } from '../../utils/errors';
import { recordAdminAction } from '../../services/auditService';
import { createNotification } from '../../services/notificationService';

const router = Router();

router.get('/my', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const items = await WithdrawalRequest.find({ userId: req.user!.id }).sort({
      createdAt: -1,
    });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  authenticate,
  validateBody(
    z.object({
      amount: z.number().min(50).max(50000).multipleOf(0.01),
      method: z.enum(['bkash', 'nagad', 'rocket', 'bank']),
      accountNumber: z.string().min(6).max(30),
      accountName: z.string().max(80).optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { amount, method, accountNumber, accountName } = req.body;

      const withdrawal = await runInTransaction(async (session) => {
        const wallet = await ensureWallet(req.user!.id, session);
        const [reqDoc] = await WithdrawalRequest.create(
          [
            {
              userId: req.user!.id,
              walletId: wallet._id,
              amount,
              method,
              accountNumber,
              accountName,
              status: 'pending',
            },
          ],
          { session: session ?? undefined }
        );

        await debitWallet({
          userId: req.user!.id,
          amount,
          type: 'withdrawal_lock',
          idempotencyKey: `wd_lock:${reqDoc._id.toString()}`,
          description: `Withdrawal request #${reqDoc._id.toString().slice(-6)} (${method})`,
          referenceType: 'WithdrawalRequest',
          referenceId: reqDoc._id.toString(),
          lockAmount: true,
          session,
        });

        return reqDoc;
      });

      res.status(201).json({ success: true, data: withdrawal });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:id/process',
  authenticate,
  requireFinanceAdmin,
  validateBody(
    z.object({
      action: z.enum(['paid', 'rejected']),
      gatewayRef: z.string().optional(),
      adminNote: z.string().optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { action, gatewayRef, adminNote } = req.body;

      const withdrawal = await runInTransaction(async (session) => {
        const wd = await WithdrawalRequest.findById(req.params.id).session(
          session ?? null
        );
        if (!wd) throw new NotFoundError('Withdrawal request not found');
        if (wd.status !== 'pending' && wd.status !== 'approved') {
          throw new AppError('Withdrawal already processed', 400, 'ALREADY_PROCESSED');
        }

        if (action === 'paid') {
          await Wallet.findByIdAndUpdate(
            wd.walletId,
            { $inc: { lockedBalance: -wd.amount, totalWithdrawn: wd.amount } },
            { session: session ?? undefined }
          );
          wd.status = 'paid';
          wd.gatewayRef = gatewayRef;
        } else {
          await Wallet.findByIdAndUpdate(
            wd.walletId,
            { $inc: { lockedBalance: -wd.amount } },
            { session: session ?? undefined }
          );
          await creditWallet({
            userId: wd.userId.toString(),
            amount: wd.amount,
            type: 'withdrawal_reject',
            idempotencyKey: `wd_reject:${wd._id.toString()}`,
            description: `Withdrawal rejected: ${adminNote || 'Returned to balance'}`,
            referenceType: 'WithdrawalRequest',
            referenceId: wd._id.toString(),
            actorId: req.user!.id,
            session,
          });
          wd.status = 'rejected';
        }

        wd.adminNote = adminNote;
        wd.processedBy = req.user!.id as unknown as typeof wd.processedBy;
        wd.processedAt = new Date();
        await wd.save({ session: session ?? undefined });
        return wd;
      });

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: `WITHDRAWAL_${action.toUpperCase()}`,
        entityType: 'WithdrawalRequest',
        entityId: withdrawal._id.toString(),
        reason: adminNote,
      });

      await createNotification({
        userId: withdrawal.userId.toString(),
        type: 'payment',
        title: action === 'paid' ? 'Withdrawal Sent' : 'Withdrawal Rejected',
        message:
          action === 'paid'
            ? `Your withdrawal of BDT ${withdrawal.amount} via ${withdrawal.method} has been paid.`
            : `Your withdrawal of BDT ${withdrawal.amount} was rejected and refunded to your wallet.`,
        link: '/dashboard?tab=wallet',
      });

      res.json({ success: true, data: withdrawal });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
