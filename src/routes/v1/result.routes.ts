import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { MatchResult } from '../../models/MatchResult';
import { authenticate, AuthenticatedRequest, optionalAuthenticate } from '../../middleware/auth';
import { requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { previewOrSaveDraftResults } from '../../services/scoringService';
import { publishResultsAndPayout } from '../../services/payoutService';

const router = Router();

const resultEntriesSchema = z.object({
  entries: z
    .array(
      z.object({
        registrationId: z.string(),
        rank: z.number().int().min(1),
        kills: z.number().int().min(0),
        penaltyPoints: z.number().min(0).optional(),
        isDisqualified: z.boolean().optional(),
      })
    )
    .min(1),
  mvpRegistrationId: z.string().optional(),
  editReason: z.string().optional(),
});

router.get('/match/:matchId', optionalAuthenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const result = await MatchResult.findOne({ matchId: req.params.matchId });
    if (!result) {
      return res.json({ success: true, data: null });
    }
    const isStaff =
      req.user &&
      ['moderator', 'tournament_manager', 'super_admin'].includes(req.user.role);
    if (result.status !== 'published' && !isStaff) {
      return res.json({ success: true, data: null });
    }
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/match/:matchId/preview',
  authenticate,
  requireTournamentManager,
  validateBody(resultEntriesSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const preview = await previewOrSaveDraftResults({
        matchId: String(req.params.matchId),
        entries: req.body.entries,
        mvpRegistrationId: req.body.mvpRegistrationId,
        saveDraft: false,
      });
      res.json({ success: true, data: preview });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/match/:matchId/draft',
  authenticate,
  requireTournamentManager,
  validateBody(resultEntriesSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const saved = await previewOrSaveDraftResults({
        matchId: String(req.params.matchId),
        entries: req.body.entries,
        mvpRegistrationId: req.body.mvpRegistrationId,
        editReason: req.body.editReason,
        saveDraft: true,
      });
      res.json({ success: true, data: saved });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/match/:matchId/publish',
  authenticate,
  requireTournamentManager,
  validateBody(
    z.object({
      distributePrizes: z.boolean().default(true),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const published = await publishResultsAndPayout({
        matchId: String(req.params.matchId),
        adminId: req.user!.id,
        adminRole: req.user!.role,
        distributePrizes: req.body.distributePrizes,
      });
      res.json({ success: true, data: published });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
