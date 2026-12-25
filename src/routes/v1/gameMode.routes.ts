import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { GameMode } from '../../models/GameMode';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { NotFoundError } from '../../utils/errors';
import { recordAdminAction } from '../../services/auditService';

const router = Router();

const gameModeSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(60),
  category: z.enum(['battle_royale', 'clash_squad', 'lone_wolf', 'custom', 'special']),
  description: z.string().optional().default(''),
  teamSize: z.number().int().min(1).max(12),
  minTeamSize: z.number().int().min(1).max(12),
  maxTeamSize: z.number().int().min(1).max(12),
  registrationUnit: z.enum(['player', 'team']),
  defaultSlotsPerLobby: z.number().int().min(2).max(100),
  allowedMaps: z.array(z.string()).optional(),
  isEnabled: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const includeDisabled = req.query.includeDisabled === 'true';
    const filter = includeDisabled ? {} : { isEnabled: true };
    const modes = await GameMode.find(filter).sort({ sortOrder: 1, name: 1 });
    res.json({ success: true, data: modes });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  authenticate,
  requireTournamentManager,
  validateBody(gameModeSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const mode = await GameMode.create(req.body);
      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'CREATE_GAME_MODE',
        entityType: 'GameMode',
        entityId: mode._id.toString(),
      });
      res.status(201).json({ success: true, data: mode });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:id',
  authenticate,
  requireTournamentManager,
  validateBody(gameModeSchema.partial()),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const mode = await GameMode.findByIdAndUpdate(
        req.params.id,
        { $set: req.body },
        { new: true }
      );
      if (!mode) throw new NotFoundError('Game mode not found');
      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UPDATE_GAME_MODE',
        entityType: 'GameMode',
        entityId: mode._id.toString(),
      });
      res.json({ success: true, data: mode });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
