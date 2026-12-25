import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Slot } from '../../models/Slot';
import { Lobby } from '../../models/Lobby';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import {
  adminBlockOrUnblockSlot,
  getMatchSlotSummary,
  releaseExpiredReservations,
} from '../../services/slotService';
import { recordAdminAction } from '../../services/auditService';

const router = Router();

router.get('/match/:matchId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const summary = await getMatchSlotSummary(String(req.params.matchId));
    const [lobbies, slots] = await Promise.all([
      Lobby.find({ matchId: req.params.matchId }).sort({ code: 1 }),
      Slot.find({ matchId: req.params.matchId })
        .populate('registrationId', 'registrationCode teamName participants status')
        .sort({ lobbyId: 1, slotNumber: 1 }),
    ]);

    res.json({
      success: true,
      data: { summary, lobbies, slots },
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:slotId/block',
  authenticate,
  requireTournamentManager,
  validateBody(z.object({ reason: z.string().min(2).max(200) })),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const slot = await adminBlockOrUnblockSlot({
        slotId: String(req.params.slotId),
        action: 'block',
        reason: req.body.reason,
        adminId: req.user!.id,
      });
      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'BLOCK_SLOT',
        entityType: 'Slot',
        entityId: slot._id.toString(),
        reason: req.body.reason,
      });
      res.json({ success: true, data: slot });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:slotId/unblock',
  authenticate,
  requireTournamentManager,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const slot = await adminBlockOrUnblockSlot({
        slotId: String(req.params.slotId),
        action: 'unblock',
        reason: req.body?.reason || 'Reopened by admin',
        adminId: req.user!.id,
      });
      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UNBLOCK_SLOT',
        entityType: 'Slot',
        entityId: slot._id.toString(),
      });
      res.json({ success: true, data: slot });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/match/:matchId/release-expired',
  authenticate,
  requireTournamentManager,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const releasedCount = await releaseExpiredReservations(String(req.params.matchId));
      const summary = await getMatchSlotSummary(String(req.params.matchId));
      res.json({ success: true, data: { releasedCount, summary } });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
