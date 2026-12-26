import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Announcement } from '../../models/Announcement';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { requireModerator } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { NotFoundError } from '../../utils/errors';

const router = Router();

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const filter: Record<string, unknown> = { isPublished: true };
    if (req.query.tournamentId) filter.tournamentId = req.query.tournamentId;
    if (req.query.matchId) filter.matchId = req.query.matchId;
    if (req.query.scope) filter.scope = req.query.scope;

    const items = await Announcement.find(filter)
      .sort({ isPinned: -1, createdAt: -1 })
      .limit(30);
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  authenticate,
  requireModerator,
  validateBody(
    z.object({
      title: z.string().min(3).max(160),
      body: z.string().min(5),
      scope: z.enum(['global', 'tournament', 'match']).default('global'),
      tournamentId: z.string().optional(),
      matchId: z.string().optional(),
      priority: z.enum(['normal', 'important', 'urgent']).default('normal'),
      isPinned: z.boolean().default(false),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const item = await Announcement.create({
        ...req.body,
        createdBy: req.user!.id,
      });
      res.status(201).json({ success: true, data: item });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:id',
  authenticate,
  requireModerator,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const item = await Announcement.findByIdAndDelete(req.params.id);
      if (!item) throw new NotFoundError('Announcement not found');
      res.json({ success: true, message: 'Announcement deleted' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
