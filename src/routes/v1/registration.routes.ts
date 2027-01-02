import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireModerator, requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { Registration } from '../../models/Registration';
import { Slot } from '../../models/Slot';
import {
  registerForMatch,
  cancelRegistration,
} from '../../services/registrationService';
import { AppError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { recordAdminAction } from '../../services/auditService';

const router = Router();

const registerSchema = z.object({
  matchId: z.string(),
  teamId: z.string().optional(),
  participants: z
    .array(
      z.object({
        inGameName: z.string().min(2).max(40),
        freeFireUid: z.string().regex(/^[0-9]{6,15}$/),
        role: z.enum(['captain', 'player']).default('player'),
      })
    )
    .optional(),
  preferredSlotId: z.string().optional(),
  preferredLobbyId: z.string().optional(),
  paymentMethod: z.enum(['wallet', 'reserve_for_gateway']).optional(),
});

router.post(
  '/',
  authenticate,
  validateBody(registerSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await registerForMatch({
        userId: req.user!.id,
        ...req.body,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/my', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const registrations = await Registration.find({ userId: req.user!.id })
      .populate('tournamentId', 'title slug tournamentType gameModeCode entryFee totalPrizePool')
      .populate('matchId', 'title scheduledAt status credentialReleaseTime map')
      .populate('lobbyId', 'name code')
      .sort({ createdAt: -1 });
    res.json({ success: true, data: registrations });
  } catch (err) {
    next(err);
  }
});

router.get(
  '/match/:matchId',
  authenticate,
  requireModerator,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const registrations = await Registration.find({ matchId: req.params.matchId })
        .populate('userId', 'username email')
        .populate('lobbyId', 'name code')
        .sort({ slotNumber: 1, createdAt: 1 });
      res.json({ success: true, data: registrations });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/:id/cancel', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const isAdmin = ['moderator', 'tournament_manager', 'super_admin'].includes(
      req.user!.role
    );
    const updated = await cancelRegistration({
      registrationId: String(req.params.id),
      actorId: req.user!.id,
      isAdmin,
      reason: req.body?.reason,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/check-in', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const reg = await Registration.findById(req.params.id);
    if (!reg) throw new NotFoundError('Registration not found');
    if (reg.userId.toString() !== req.user!.id) {
      throw new ForbiddenError('Not authorized to check in this registration');
    }
    if (reg.status !== 'confirmed') {
      throw new AppError('Only confirmed registrations can check in', 400, 'INVALID_STATE');
    }
    // Matching on the old status stops a cancel (with its refund) being overwritten
    const updated = await Registration.findOneAndUpdate(
      { _id: reg._id, status: 'confirmed' },
      { $set: { status: 'checked_in', checkedInAt: new Date() } },
      { new: true }
    );
    if (!updated) {
      throw new AppError('Only confirmed registrations can check in', 400, 'INVALID_STATE');
    }

    if (updated.slotId) {
      await Slot.updateOne(
        { _id: updated.slotId, registrationId: updated._id },
        { $set: { status: 'checked_in' } }
      );
    }

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/approve',
  authenticate,
  requireTournamentManager,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const reg = await Registration.findById(req.params.id);
      if (!reg) throw new NotFoundError('Registration not found');
      if (reg.status !== 'pending_approval') {
        throw new AppError('Registration is not awaiting approval', 400, 'INVALID_STATE');
      }
      const approved = await Registration.findOneAndUpdate(
        { _id: reg._id, status: 'pending_approval' },
        { $set: { status: 'confirmed' } },
        { new: true }
      );
      if (!approved) {
        throw new AppError('Registration is not awaiting approval', 400, 'INVALID_STATE');
      }

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'APPROVE_REGISTRATION',
        entityType: 'Registration',
        entityId: reg._id.toString(),
      });

      res.json({ success: true, data: approved });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
