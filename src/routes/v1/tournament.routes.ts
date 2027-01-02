import { Router, Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Tournament } from '../../models/Tournament';
import { TournamentStage } from '../../models/TournamentStage';
import { Match } from '../../models/Match';
import { GameMode } from '../../models/GameMode';
import { ScoringProfile } from '../../models/ScoringProfile';
import { Registration } from '../../models/Registration';
import { authenticate, AuthenticatedRequest, optionalAuthenticate } from '../../middleware/auth';
import { requireTournamentManager } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { AppError, ConflictError, NotFoundError } from '../../utils/errors';
import { createLobbiesAndSlots, getMatchSlotSummary, claimSlotAtomically } from '../../services/slotService';
import { recordAdminAction } from '../../services/auditService';
import { runInTransaction } from '../../utils/transactions';
import { getTournamentStandings } from '../../services/scoringService';
import { cancelMatchRegistrations } from '../../services/registrationService';
import { escapeRegex } from '../../utils/regex';

const router = Router();

const HIDDEN_STATUSES = ['draft', 'archived'];
const isStaff = (req: AuthenticatedRequest) =>
  ['moderator', 'tournament_manager', 'super_admin'].includes(req.user?.role ?? '');

const prizeAllocationSchema = z.object({
  position: z.number().int().min(1),
  label: z.string().min(1),
  amount: z.number().min(0),
  percentage: z.number().min(0).max(100).optional(),
});

const createTournamentSchema = z.object({
  title: z.string().min(3).max(140),
  shortDescription: z.string().min(5).max(400),
  fullRules: z.string().min(10),
  bannerUrl: z.string().optional(),
  tournamentType: z.enum(['free', 'paid', 'daily', 'championship', 'sponsored']),
  structureType: z.enum(['single_match', 'multi_round']).default('single_match'),
  gameModeId: z.string(),
  teamSize: z.number().int().min(1).max(12).optional(),
  registrationUnit: z.enum(['player', 'team']).optional(),
  region: z.string().default('Bangladesh / Asia'),
  map: z.string().default('Bermuda'),
  organizerName: z.string().default('E SPORTS Hub Official'),
  sponsorName: z.string().optional(),
  isFeatured: z.boolean().default(false),
  isInviteOnly: z.boolean().default(false),
  requiresApproval: z.boolean().default(false),
  allowManualSlotSelection: z.boolean().default(false),
  waitingListEnabled: z.boolean().default(true),
  checkInEnabled: z.boolean().default(false),
  lobbyCount: z.number().int().min(1).max(20).default(1),
  slotsPerLobby: z.number().int().min(2).max(100),
  maxRegistrationsPerAccount: z.number().int().min(1).max(5).default(1),
  entryFee: z.number().min(0).default(0),
  entryFeeUnit: z.enum(['player', 'team']).default('player'),
  prizePoolType: z.enum(['fixed', 'sponsored', 'calculated', 'mixed']).default('fixed'),
  isGuaranteedPrize: z.boolean().default(false),
  totalPrizePool: z.number().min(0).default(0),
  sponsorContribution: z.number().min(0).default(0),
  platformFeePercent: z.number().min(0).max(50).default(0),
  prizeDistribution: z.array(prizeAllocationSchema).default([]),
  mvpAwardAmount: z.number().min(0).default(0),
  refundPolicy: z.string().optional(),
  scoringProfileId: z.string().optional(),
  registrationOpensAt: z.coerce.date(),
  registrationClosesAt: z.coerce.date(),
  startsAt: z.coerce.date(),
  credentialReleaseMinutesBefore: z.number().int().min(0).max(180).default(15),
  publishImmediately: z.boolean().default(true),
  stages: z
    .array(
      z.object({
        name: z.string().min(2),
        stageType: z.enum(['qualifier', 'group', 'semifinal', 'final', 'single']),
        order: z.number().int().min(1),
        capacity: z.number().int().min(2),
        advancingCount: z.number().int().min(0).default(0),
        startsAt: z.coerce.date(),
        map: z.string().optional(),
      })
    )
    .optional(),
});

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') +
    '-' +
    Math.random().toString(36).slice(2, 6)
  );
}

router.get('/', optionalAuthenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      type,
      mode,
      status,
      isFree,
      featured,
      search,
      limit = '24',
      page = '1',
    } = req.query as Record<string, string | undefined>;

    const filter: Record<string, unknown> = {};
    const staff = isStaff(req as AuthenticatedRequest);
    if (status && (staff || !HIDDEN_STATUSES.includes(status))) {
      filter.status = status;
    } else if (!(staff && req.query.includeAll === 'true')) {
      filter.status = { $nin: HIDDEN_STATUSES };
    }
    if (type) filter.tournamentType = type;
    if (mode) filter.gameModeCode = mode;
    if (isFree === 'true') filter.entryFee = 0;
    if (isFree === 'false') filter.entryFee = { $gt: 0 };
    if (featured === 'true') filter.isFeatured = true;
    if (search) {
      filter.title = { $regex: escapeRegex(search.slice(0, 60)), $options: 'i' };
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 24));

    const [tournaments, total] = await Promise.all([
      Tournament.find(filter)
        .populate('gameModeId', 'name code category teamSize registrationUnit')
        .sort({ isFeatured: -1, startsAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum),
      Tournament.countDocuments(filter),
    ]);

    // Attach authoritative slot summary from primary match for each tournament
    const enriched = await Promise.all(
      tournaments.map(async (t) => {
        const primaryMatch = await Match.findOne({ tournamentId: t._id }).sort({
          scheduledAt: 1,
        });
        const slotSummary = primaryMatch
          ? await getMatchSlotSummary(primaryMatch._id.toString())
          : null;
        return {
          ...t.toObject(),
          primaryMatchId: primaryMatch?._id,
          slotSummary,
        };
      })
    );

    res.json({
      success: true,
      data: enriched,
      meta: { total, page: pageNum, limit: limitNum },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:idOrSlug', optionalAuthenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const idOrSlug = String(req.params.idOrSlug);
    const isObjId = /^[a-f0-9]{24}$/i.test(idOrSlug);
    const tournament = await Tournament.findOne(
      isObjId ? { _id: idOrSlug } : { slug: idOrSlug }
    ).populate('gameModeId');

    if (
      !tournament ||
      (HIDDEN_STATUSES.includes(tournament.status) && !isStaff(req as AuthenticatedRequest))
    ) {
      throw new NotFoundError('Tournament not found');
    }

    const stages = await TournamentStage.find({ tournamentId: tournament._id }).sort({
      order: 1,
    });
    const matches = await Match.find({ tournamentId: tournament._id }).sort({
      scheduledAt: 1,
    });

    const matchesWithSlots = await Promise.all(
      matches.map(async (m) => ({
        ...m.toObject(),
        slotSummary: await getMatchSlotSummary(m._id.toString()),
      }))
    );

    const standings = await getTournamentStandings(tournament._id.toString());

    res.json({
      success: true,
      data: {
        tournament,
        stages,
        matches: matchesWithSlots,
        standings,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  authenticate,
  requireTournamentManager,
  validateBody(createTournamentSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createTournamentSchema>;

      if (body.registrationClosesAt <= body.registrationOpensAt) {
        throw new AppError(
          'Registration close time must be after open time',
          400,
          'INVALID_SCHEDULE'
        );
      }

      const distributedSum = body.prizeDistribution.reduce((acc, p) => acc + p.amount, 0) + body.mvpAwardAmount;
      if (distributedSum > body.totalPrizePool && body.totalPrizePool > 0) {
        throw new AppError(
          `Sum of prize allocations (${distributedSum}) exceeds total prize pool (${body.totalPrizePool})`,
          400,
          'INVALID_PRIZE_ALLOCATION'
        );
      }

      const gameMode = await GameMode.findById(body.gameModeId);
      if (!gameMode) throw new NotFoundError('Game mode not found');

      const scoringProfile = body.scoringProfileId
        ? await ScoringProfile.findById(body.scoringProfileId)
        : await ScoringProfile.findOne({ isDefault: true });
      if (!scoringProfile) {
        throw new NotFoundError('Scoring profile not found');
      }

      const totalCapacity = body.lobbyCount * body.slotsPerLobby;
      const placementMapObj: Record<string, number> = {};
      scoringProfile.placementPoints.forEach((val, key) => {
        placementMapObj[key] = val;
      });

      const created = await runInTransaction(async (session) => {
        const [tournament] = await Tournament.create(
          [
            {
              title: body.title,
              slug: slugify(body.title),
              shortDescription: body.shortDescription,
              fullRules: body.fullRules,
              bannerUrl: body.bannerUrl,
              tournamentType: body.tournamentType,
              structureType: body.structureType,
              gameModeId: gameMode._id,
              gameModeCode: gameMode.code,
              teamSize: body.teamSize ?? gameMode.teamSize,
              registrationUnit: body.registrationUnit ?? gameMode.registrationUnit,
              region: body.region,
              map: body.map,
              organizerName: body.organizerName,
              sponsorName: body.sponsorName,
              isFeatured: body.isFeatured,
              isInviteOnly: body.isInviteOnly,
              requiresApproval: body.requiresApproval,
              allowManualSlotSelection: body.allowManualSlotSelection,
              waitingListEnabled: body.waitingListEnabled,
              checkInEnabled: body.checkInEnabled,
              totalCapacity,
              lobbyCount: body.lobbyCount,
              slotsPerLobby: body.slotsPerLobby,
              maxRegistrationsPerAccount: body.maxRegistrationsPerAccount,
              entryFee: body.tournamentType === 'free' ? 0 : body.entryFee,
              entryFeeUnit: body.entryFeeUnit,
              prizePoolType: body.prizePoolType,
              isGuaranteedPrize: body.isGuaranteedPrize,
              totalPrizePool: body.totalPrizePool,
              sponsorContribution: body.sponsorContribution,
              platformFeePercent: body.platformFeePercent,
              prizeDistribution: body.prizeDistribution,
              mvpAwardAmount: body.mvpAwardAmount,
              refundPolicy: body.refundPolicy,
              scoringProfileId: scoringProfile._id,
              scoringSnapshot: {
                profileName: scoringProfile.name,
                version: scoringProfile.version,
                pointsPerKill: scoringProfile.pointsPerKill,
                placementPoints: placementMapObj,
                tieBreakerOrder: scoringProfile.tieBreakerOrder,
              },
              registrationOpensAt: body.registrationOpensAt,
              registrationClosesAt: body.registrationClosesAt,
              startsAt: body.startsAt,
              status: body.publishImmediately ? 'registration_open' : 'draft',
              createdBy: new mongoose.Types.ObjectId(req.user!.id),
            },
          ],
          { session: session ?? undefined }
        );

        const stageInputs =
          body.stages && body.stages.length > 0
            ? body.stages
            : [
                {
                  name: body.structureType === 'multi_round' ? 'Qualifiers' : 'Main Match',
                  stageType: (body.structureType === 'multi_round' ? 'qualifier' : 'single') as
                    | 'qualifier'
                    | 'single',
                  order: 1,
                  capacity: totalCapacity,
                  advancingCount: 0,
                  startsAt: body.startsAt,
                  map: body.map,
                },
              ];

        const createdStages = [];
        const createdMatches = [];

        for (let i = 0; i < stageInputs.length; i++) {
          const st = stageInputs[i];
          const [stage] = await TournamentStage.create(
            [
              {
                tournamentId: tournament._id,
                name: st.name,
                stageType: st.stageType,
                order: st.order,
                capacity: st.capacity,
                advancingCount: st.advancingCount,
                map: st.map || body.map,
                startsAt: st.startsAt,
              },
            ],
            { session: session ?? undefined }
          );
          createdStages.push(stage);

          // Create initial match for first stage (or each stage)
          const stageLobbyCount =
            i === 0
              ? body.lobbyCount
              : Math.max(1, Math.ceil(st.capacity / body.slotsPerLobby));
          const stageSlotsPerLobby =
            i === 0 ? body.slotsPerLobby : Math.min(st.capacity, body.slotsPerLobby);
          const stageMatchCapacity = stageLobbyCount * stageSlotsPerLobby;

          const credRelease = new Date(
            st.startsAt.getTime() - body.credentialReleaseMinutesBefore * 60 * 1000
          );

          const [match] = await Match.create(
            [
              {
                tournamentId: tournament._id,
                stageId: stage._id,
                matchNumber: 1,
                title: `${tournament.title} — ${st.name} #1`,
                map: st.map || body.map,
                scheduledAt: st.startsAt,
                registrationOpensAt: body.registrationOpensAt,
                registrationClosesAt: body.registrationClosesAt,
                credentialReleaseTime: credRelease,
                totalSlots: stageMatchCapacity,
                status: body.publishImmediately && i === 0 ? 'registration_open' : 'scheduled',
              },
            ],
            { session: session ?? undefined }
          );
          createdMatches.push(match);

          await createLobbiesAndSlots({
            tournamentId: tournament._id.toString(),
            matchId: match._id.toString(),
            lobbyCount: stageLobbyCount,
            slotsPerLobby: stageSlotsPerLobby,
            session,
          });
        }

        return { tournament, stages: createdStages, matches: createdMatches };
      });

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'CREATE_TOURNAMENT',
        entityType: 'Tournament',
        entityId: created.tournament._id.toString(),
      });

      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:id/status',
  authenticate,
  requireTournamentManager,
  validateBody(
    z.object({
      status: z.enum([
        'draft',
        'published',
        'registration_open',
        'registration_closed',
        'full',
        'paused',
        'in_progress',
        'completed',
        'cancelled',
        'archived',
      ]),
      reason: z.string().optional(),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const tournament = await Tournament.findById(req.params.id);
      if (!tournament) throw new NotFoundError('Tournament not found');

      if (tournament.status === 'cancelled' && !['cancelled', 'archived'].includes(req.body.status)) {
        throw new AppError('A cancelled tournament cannot be reopened', 400, 'INVALID_STATE');
      }

      tournament.status = req.body.status;
      await tournament.save();

      if (req.body.status === 'registration_open') {
        // Only the first stage opens to the public; later stages are filled by advancing
        const firstStage = await TournamentStage.findOne({ tournamentId: tournament._id }).sort({
          order: 1,
        });
        await Match.updateMany(
          { tournamentId: tournament._id, stageId: firstStage?._id, status: 'scheduled' },
          { $set: { status: 'registration_open' } }
        );
      }

      if (req.body.status === 'cancelled') {
        const matches = await Match.find({
          tournamentId: tournament._id,
          payoutsProcessed: { $ne: true },
          status: { $ne: 'completed' },
        });
        for (const match of matches) {
          match.status = 'cancelled';
          await match.save();
          await cancelMatchRegistrations(match._id.toString(), req.user!.id);
        }
      }

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'UPDATE_TOURNAMENT_STATUS',
        entityType: 'Tournament',
        entityId: tournament._id.toString(),
        reason: req.body.reason,
        details: { newStatus: req.body.status },
      });

      res.json({ success: true, data: tournament });
    } catch (err) {
      next(err);
    }
  }
);

// Advance qualified participants from one stage to the next stage's match
router.post(
  '/:id/stages/:stageId/advance',
  authenticate,
  requireTournamentManager,
  validateBody(
    z.object({
      targetMatchId: z.string(),
      registrationIds: z.array(z.string()).min(1),
    })
  ),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { targetMatchId, registrationIds } = req.body as {
        targetMatchId: string;
        registrationIds: string[];
      };

      const targetMatch = await Match.findById(targetMatchId);
      if (!targetMatch || targetMatch.tournamentId.toString() !== req.params.id) {
        throw new NotFoundError('Target match not found in this tournament');
      }

      const sourceRegs = await Registration.find({
        _id: { $in: registrationIds.map((id) => new mongoose.Types.ObjectId(id)) },
        tournamentId: targetMatch.tournamentId,
        stageId: new mongoose.Types.ObjectId(String(req.params.stageId)),
        status: { $in: ['confirmed', 'checked_in'] },
      });

      if (sourceRegs.length === 0) {
        throw new AppError('No eligible registrations found to advance', 400, 'NO_ELIGIBLE_REGS');
      }

      const alreadyThere = await Registration.exists({
        matchId: targetMatch._id,
        status: { $nin: ['cancelled', 'expired', 'rejected'] },
        userId: { $in: sourceRegs.map((r) => r.userId) },
      });
      if (alreadyThere || String(targetMatch.stageId) === String(req.params.stageId)) {
        throw new ConflictError('These participants are already in the target match');
      }

      const advancedRegs = await runInTransaction(async (session) => {
        const results = [];
        for (const src of sourceRegs) {
          const newRegId = new mongoose.Types.ObjectId();
          const slot = await claimSlotAtomically({
            matchId: targetMatch._id.toString(),
            registrationId: newRegId.toString(),
            targetStatus: 'booked',
            session,
          });
          if (!slot) {
            throw new AppError(
              'Target match does not have enough available slots',
              409,
              'TARGET_MATCH_FULL'
            );
          }

          const [newReg] = await Registration.create(
            [
              {
                _id: newRegId,
                registrationCode: 'ADV-' + newRegId.toString().slice(-6).toUpperCase(),
                tournamentId: targetMatch.tournamentId,
                stageId: targetMatch.stageId,
                matchId: targetMatch._id,
                lobbyId: slot.lobbyId,
                slotId: slot._id,
                slotNumber: slot.slotNumber,
                userId: src.userId,
                teamId: src.teamId,
                teamName: src.teamName,
                registrationUnit: src.registrationUnit,
                participants: src.participants,
                status: 'confirmed',
                paymentStatus: src.paymentStatus,
                entryFeePaid: 0,
                advancedFromStageId: src.stageId,
              },
            ],
            { session: session ?? undefined }
          );
          results.push(newReg);
        }
        return results;
      });

      await recordAdminAction({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'ADVANCE_STAGE_PARTICIPANTS',
        entityType: 'TournamentStage',
        entityId: String(req.params.stageId),
        details: { targetMatchId, count: advancedRegs.length },
      });

      res.status(201).json({ success: true, data: advancedRegs });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
