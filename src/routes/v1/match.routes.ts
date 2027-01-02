import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Match } from '../../models/Match';
import { Lobby } from '../../models/Lobby';
import { Tournament } from '../../models/Tournament';
import { authenticate, optionalAuthenticate, AuthenticatedRequest } from '../../middleware/auth';
import { ADMIN_ROLES, requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { AppError, NotFoundError } from '../../utils/errors';
import { cancelMatchRegistrations } from '../../services/registrationService';
import { getMatchSlotSummary } from '../../services/slotService';
import { recordAdminAction } from '../../services/auditService';
import { emitToMatch } from '../../services/socketService';

const router = Router();

const HIDDEN = ['draft', 'archived'];
const isStaff = (req: AuthenticatedRequest) => Boolean(req.user && ADMIN_ROLES.includes(req.user.role));

router.get('/', optionalAuthenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const filter: Record<string, unknown> = {};
    if (typeof req.query.tournamentId === 'string') filter.tournamentId = req.query.tournamentId;
    if (typeof req.query.status === 'string') filter.status = req.query.status;
    if (!isStaff(req)) {
      const hidden = await Tournament.find({ status: { $in: HIDDEN } }).distinct('_id');
      if (hidden.length) filter.$and = [{ tournamentId: { $nin: hidden } }];
    }

    const matches = await Match.find(filter)
      .populate('tournamentId', 'title slug tournamentType gameModeCode entryFee totalPrizePool')
      .sort({ scheduledAt: 1 })
      .limit(50);

    const enriched = await Promise.all(
      matches.map(async (m) => ({
        ...m.toObject(),
        slotSummary: await getMatchSlotSummary(m._id.toString()),
      }))
    );

    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', optionalAuthenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    // roomId and roomPassword have select: false in schema
    const match = await Match.findById(req.params.id).populate('tournamentId');
    const parent = match?.tournamentId as unknown as { status?: string } | null | undefined;
    if (!match || (!isStaff(req) && HIDDEN.includes(parent?.status ?? ''))) {
      throw new NotFoundError('Match not found');
    }

    const [lobbies, slotSummary] = await Promise.all([
      Lobby.find({ matchId: match._id }).sort({ code: 1 }),
      getMatchSlotSummary(match._id.toString()),
    ]);

    res.json({
      success: true,
      data: { match, lobbies, slotSummary },
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/status',
  authenticate,
  requireTournamentManager,
  validateBody(
    z.object({
      status: z.enum([
        'scheduled',
        'registration_open',
        'registration_closed',
        'room_scheduled',
        'room_published',
        'check_in',
        'live',
        'awaiting_results',
        'results_published',
        'completed',
        'cancelled',
      ]),
      reason: z.string().optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const match = await Match.findById(req.params.id);
      if (!match) throw new NotFoundError('Match not found');

      if (match.status === 'cancelled' && req.body.status !== 'cancelled') {
        throw new AppError('A cancelled match cannot be reopened', 400, 'INVALID_STATE');
      }
      if (req.body.status === 'cancelled' && match.payoutsProcessed) {
        throw new AppError('Prizes were already paid for this match', 400, 'INVALID_STATE');
      }

      match.status = req.body.status;
      if (req.body.status === 'live' && !match.startedAt) {
        match.startedAt = new Date();
      }
      if (req.body.status === 'completed' && !match.completedAt) {
        match.completedAt = new Date();
      }
      await match.save();
      // Safe to repeat: already refunded registrations are skipped
      if (match.status === 'cancelled') {
        await cancelMatchRegistrations(match._id.toString(), req.user!.id);
      }

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UPDATE_MATCH_STATUS',
        entityType: 'Match',
        entityId: match._id.toString(),
        reason: req.body.reason,
        details: { status: req.body.status },
      });

      emitToMatch(match._id.toString(), 'match:status_updated', {
        matchId: match._id.toString(),
        status: match.status,
      });

      res.json({ success: true, data: match });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
