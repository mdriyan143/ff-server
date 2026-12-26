import { Router, Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Lobby } from '../../models/Lobby';
import { Slot } from '../../models/Slot';
import { Registration } from '../../models/Registration';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { AppError, ConflictError, NotFoundError } from '../../utils/errors';
import { runInTransaction } from '../../utils/transactions';
import { recordAdminAction } from '../../services/auditService';
import { emitToMatch } from '../../services/socketService';
import { getMatchSlotSummary } from '../../services/slotService';

const router = Router();

router.get('/match/:matchId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const lobbies = await Lobby.find({ matchId: req.params.matchId }).sort({ code: 1 });
    res.json({ success: true, data: lobbies });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/move-participant',
  authenticate,
  requireTournamentManager,
  validateBody(
    z.object({
      registrationId: z.string(),
      targetSlotId: z.string(),
      reason: z.string().optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { registrationId, targetSlotId, reason } = req.body as {
        registrationId: string;
        targetSlotId: string;
        reason?: string;
      };

      const updated = await runInTransaction(async (session) => {
        const reg = await Registration.findById(registrationId).session(session ?? null);
        if (!reg) throw new NotFoundError('Registration not found');

        if (!reg.slotId || !['pending_payment', 'pending_approval', 'confirmed', 'checked_in'].includes(reg.status)) {
          throw new AppError('Only active registrations with a slot can be moved', 400, 'INVALID_STATE');
        }

        const free = {
          _id: new mongoose.Types.ObjectId(targetSlotId),
          matchId: reg.matchId,
          status: { $in: ['available', 'released'] },
        };
        if (!(await Slot.exists(free).session(session ?? null))) {
          throw new ConflictError('Target slot is not available in this match');
        }

        // Free the old slot first: a registration may only occupy one slot per match
        const oldSlot = await Slot.findByIdAndUpdate(
          reg.slotId,
          { $set: { status: 'available' }, $unset: { registrationId: '', reservedUntil: '' } },
          { session: session ?? undefined }
        );

        const status =
          reg.status === 'checked_in' ? 'checked_in' : reg.status === 'pending_payment' ? 'reserved' : 'booked';
        const targetSlot = await Slot.findOneAndUpdate(
          free,
          {
            $set: {
              status,
              registrationId: reg._id,
              ...(status === 'reserved' && oldSlot?.reservedUntil
                ? { reservedUntil: oldSlot.reservedUntil }
                : {}),
            },
          },
          { new: true, session: session ?? undefined }
        );
        if (!targetSlot) {
          throw new ConflictError('Target slot is not available in this match');
        }

        reg.lobbyId = targetSlot.lobbyId;
        reg.slotId = targetSlot._id;
        reg.slotNumber = targetSlot.slotNumber;
        await reg.save({ session: session ?? undefined });

        return reg;
      });

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'MOVE_PARTICIPANT_SLOT',
        entityType: 'Registration',
        entityId: registrationId,
        reason,
        details: { targetSlotId },
      });

      const summary = await getMatchSlotSummary(updated.matchId.toString());
      emitToMatch(updated.matchId.toString(), 'match:slots_updated', summary);

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
