import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import {
  getAuthorizedRoomDetails,
  publishRoomDetails,
} from '../../services/roomService';

const router = Router();

const publishRoomSchema = z.object({
  roomId: z.string().min(3).max(40),
  roomPassword: z.string().min(1).max(40),
  credentialReleaseTime: z.coerce.date().optional(),
});

router.get('/:matchId', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const details = await getAuthorizedRoomDetails({
      matchId: String(req.params.matchId),
      userId: req.user!.id,
      userRole: req.user!.role,
    });
    res.json({ success: true, data: details });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:matchId/publish',
  authenticate,
  requireTournamentManager,
  validateBody(publishRoomSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await publishRoomDetails({
        matchId: String(req.params.matchId),
        roomId: req.body.roomId,
        roomPassword: req.body.roomPassword,
        credentialReleaseTime: req.body.credentialReleaseTime,
        adminId: req.user!.id,
        adminRole: req.user!.role,
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
