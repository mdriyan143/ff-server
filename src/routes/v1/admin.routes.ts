import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import {
  requireAnyAdmin,
  requireFinanceAdmin,
  requireModerator,
  requireSuperAdmin,
  requireTournamentManager,
} from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { User } from '../../models/User';
import { UserProfile } from '../../models/UserProfile';
import { Tournament } from '../../models/Tournament';
import { Match } from '../../models/Match';
import { Registration } from '../../models/Registration';
import { Slot } from '../../models/Slot';
import { Payment } from '../../models/Payment';
import { WithdrawalRequest } from '../../models/WithdrawalRequest';
import { PrizePayout } from '../../models/PrizePayout';
import { AdminActivityLog } from '../../models/AdminActivityLog';
import { ScoringProfile } from '../../models/ScoringProfile';
import { PlatformSetting } from '../../models/PlatformSetting';
import { SupportTicket } from '../../models/SupportTicket';
import { creditWallet, debitWallet } from '../../services/walletService';
import { recordAdminAction } from '../../services/auditService';
import { createNotification } from '../../services/notificationService';
import { NotFoundError, AppError } from '../../utils/errors';

const router = Router();

router.use(authenticate, requireAnyAdmin);

router.get('/overview', async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const [
      totalUsers,
      activeUsers,
      publishedTournaments,
      openTournaments,
      liveMatches,
      completedMatches,
      totalRegistrations,
      availableSlots,
      bookedSlots,
      pendingDeposits,
      pendingWithdrawals,
      entryRevenueAgg,
      prizePayoutAgg,
      recentLogs,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ status: 'active' }),
      Tournament.countDocuments({ status: { $nin: ['draft', 'archived'] } }),
      Tournament.countDocuments({ status: 'registration_open' }),
      Match.countDocuments({ status: 'live' }),
      Match.countDocuments({ status: 'completed' }),
      Registration.countDocuments({ status: { $in: ['confirmed', 'checked_in'] } }),
      Slot.countDocuments({ status: 'available' }),
      Slot.countDocuments({ status: { $in: ['booked', 'checked_in'] } }),
      Payment.countDocuments({ purpose: 'wallet_deposit', status: 'pending' }),
      WithdrawalRequest.countDocuments({ status: 'pending' }),
      Registration.aggregate<{ total: number }>([
        { $match: { paymentStatus: 'paid' } },
        { $group: { _id: null, total: { $sum: '$entryFeePaid' } } },
      ]),
      PrizePayout.aggregate<{ total: number }>([
        { $match: { status: 'credited' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
      AdminActivityLog.find()
        .populate('actorId', 'username role')
        .sort({ createdAt: -1 })
        .limit(15),
    ]);

    res.json({
      success: true,
      data: {
        totalUsers,
        activeUsers,
        publishedTournaments,
        openTournaments,
        liveMatches,
        completedMatches,
        totalRegistrations,
        availableSlots,
        bookedSlots,
        pendingDeposits,
        pendingWithdrawals,
        entryFeeRevenue: entryRevenueAgg[0]?.total || 0,
        prizePayouts: prizePayoutAgg[0]?.total || 0,
        recentActivity: recentLogs,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/users', requireModerator, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const search = (req.query.search as string) || '';
    const filter = search
      ? {
          $or: [
            { username: { $regex: search, $options: 'i' } },
            { email: { $regex: search, $options: 'i' } },
          ],
        }
      : {};
    const users = await User.find(filter).sort({ createdAt: -1 }).limit(100);
    const profiles = await UserProfile.find({
      userId: { $in: users.map((u) => u._id) },
    });
    const profileMap = new Map(profiles.map((p) => [p.userId.toString(), p]));

    res.json({
      success: true,
      data: users.map((u) => ({
        ...u.toObject(),
        profile: profileMap.get(u._id.toString()) || null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/users/:id',
  requireSuperAdmin,
  validateBody(
    z.object({
      role: z
        .enum(['player', 'moderator', 'finance_admin', 'tournament_manager', 'super_admin'])
        .optional(),
      status: z.enum(['active', 'suspended', 'banned']).optional(),
      isVerified: z.boolean().optional(),
      reason: z.string().optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { reason, ...updates } = req.body;
      const user = await User.findByIdAndUpdate(
        req.params.id,
        { $set: updates },
        { new: true }
      );
      if (!user) throw new NotFoundError('User not found');

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UPDATE_USER_ADMIN',
        entityType: 'User',
        entityId: user._id.toString(),
        reason,
        details: updates,
      });

      res.json({ success: true, data: user });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/payments', requireFinanceAdmin, async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const payments = await Payment.find()
      .populate('userId', 'username email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, data: payments });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/payments/:id/verify',
  requireFinanceAdmin,
  validateBody(z.object({ action: z.enum(['verify', 'reject']), note: z.string().optional() })),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const payment = await Payment.findById(req.params.id);
      if (!payment) throw new NotFoundError('Payment not found');
      if (payment.status !== 'pending') {
        throw new AppError('Payment is already processed', 400, 'ALREADY_PROCESSED');
      }

      if (req.body.action === 'verify') {
        payment.status = 'verified';
        payment.verifiedBy = req.user!.id as unknown as typeof payment.verifiedBy;
        payment.verifiedAt = new Date();
        await payment.save();

        if (payment.purpose === 'wallet_deposit') {
          await creditWallet({
            userId: payment.userId.toString(),
            amount: payment.amount,
            type: 'deposit',
            idempotencyKey: `deposit:${payment._id.toString()}`,
            description: `Approved ${payment.provider} deposit (Ref: ${payment.gatewayTransactionId || payment._id})`,
            referenceType: 'Payment',
            referenceId: payment._id.toString(),
            actorId: req.user!.id,
          });
        }

        await createNotification({
          userId: payment.userId.toString(),
          type: 'payment',
          title: 'Deposit Verified',
          message: `BDT ${payment.amount} has been credited to your wallet.`,
          link: '/dashboard/wallet',
        });
      } else {
        payment.status = 'failed';
        await payment.save();
        await createNotification({
          userId: payment.userId.toString(),
          type: 'payment',
          title: 'Deposit Rejected',
          message: `Your deposit of BDT ${payment.amount} could not be verified.`,
          link: '/dashboard/wallet',
        });
      }

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: `PAYMENT_${req.body.action.toUpperCase()}`,
        entityType: 'Payment',
        entityId: payment._id.toString(),
        reason: req.body.note,
      });

      res.json({ success: true, data: payment });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/withdrawals', requireFinanceAdmin, async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const items = await WithdrawalRequest.find()
      .populate('userId', 'username email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/wallet/adjust',
  requireFinanceAdmin,
  validateBody(
    z.object({
      userId: z.string(),
      direction: z.enum(['credit', 'debit']),
      amount: z.number().positive(),
      reason: z.string().min(3),
      idempotencyKey: z.string().min(4),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { userId, direction, amount, reason, idempotencyKey } = req.body;
      const result =
        direction === 'credit'
          ? await creditWallet({
              userId,
              amount,
              type: 'admin_adjustment',
              idempotencyKey,
              description: `Admin adjustment: ${reason}`,
              actorId: req.user!.id,
            })
          : await debitWallet({
              userId,
              amount,
              type: 'admin_adjustment',
              idempotencyKey,
              description: `Admin adjustment: ${reason}`,
              actorId: req.user!.id,
            });

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'WALLET_ADJUSTMENT',
        entityType: 'Wallet',
        entityId: result.wallet._id.toString(),
        reason,
        details: { direction, amount },
      });

      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/scoring-profiles', async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const profiles = await ScoringProfile.find({ isActive: true }).sort({ isDefault: -1, name: 1 });
    res.json({ success: true, data: profiles });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/scoring-profiles',
  requireTournamentManager,
  validateBody(
    z.object({
      name: z.string().min(2),
      description: z.string().optional().default(''),
      pointsPerKill: z.number().min(0),
      placementPoints: z.record(z.string(), z.number().min(0)),
      isDefault: z.boolean().default(false),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const profile = await ScoringProfile.create({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json({ success: true, data: profile });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/audit-logs', requireModerator, async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const logs = await AdminActivityLog.find()
      .populate('actorId', 'username role')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
});

router.get('/support', requireModerator, async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const tickets = await SupportTicket.find()
      .populate('userId', 'username email')
      .sort({ updatedAt: -1 })
      .limit(100);
    res.json({ success: true, data: tickets });
  } catch (err) {
    next(err);
  }
});

router.get('/settings', async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const settings = await PlatformSetting.find();
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
});

router.put(
  '/settings/:key',
  requireSuperAdmin,
  validateBody(
    z.object({
      value: z.unknown(),
      category: z.enum(['general', 'payment', 'referral', 'maintenance', 'faq']).default('general'),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const setting = await PlatformSetting.findOneAndUpdate(
        { key: req.params.key },
        { $set: { value: req.body.value, category: req.body.category, updatedBy: req.user!.id } },
        { new: true, upsert: true }
      );
      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UPDATE_PLATFORM_SETTING',
        entityType: 'PlatformSetting',
        entityId: String(req.params.key),
      });
      res.json({ success: true, data: setting });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
