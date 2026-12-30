import { Router, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { Team } from '../../models/Team';
import { TeamMember } from '../../models/TeamMember';
import { UserProfile } from '../../models/UserProfile';
import { AppError, ForbiddenError, NotFoundError } from '../../utils/errors';

const router = Router();

const createTeamSchema = z.object({
  name: z.string().min(2).max(40),
  tag: z.string().min(2).max(6),
  maxSize: z.number().int().min(2).max(10).default(6),
});

const addMemberSchema = z.object({
  inGameName: z.string().min(2).max(40),
  freeFireUid: z.string().regex(/^[0-9]{6,15}$/),
  role: z.enum(['player', 'substitute']).default('player'),
});

router.post(
  '/',
  authenticate,
  validateBody(createTeamSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { name, tag, maxSize } = req.body as z.infer<typeof createTeamSchema>;
      const profile = await UserProfile.findOne({ userId: req.user!.id });
      if (!profile) {
        throw new AppError('Complete your player profile before creating a team', 400, 'PROFILE_REQUIRED');
      }

      const inviteCode = 'TM-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const team = await Team.create({
        name,
        tag: tag.toUpperCase(),
        captainId: req.user!.id,
        maxSize,
        inviteCode,
      });

      await TeamMember.create({
        teamId: team._id,
        userId: req.user!.id,
        inGameName: profile.inGameName,
        freeFireUid: profile.freeFireUid,
        role: 'captain',
        status: 'active',
      });

      const members = await TeamMember.find({ teamId: team._id, status: 'active' });
      res.status(201).json({ success: true, data: { team, members } });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/my', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const memberships = await TeamMember.find({
      userId: req.user!.id,
      status: 'active',
    });
    const teamIds = memberships.map((m) => m.teamId);
    const teams = await Team.find({
      $or: [{ _id: { $in: teamIds } }, { captainId: req.user!.id }],
      status: 'active',
    });

    const teamsWithMembers = await Promise.all(
      teams.map(async (team) => {
        const members = await TeamMember.find({ teamId: team._id, status: 'active' });
        return { ...team.toObject(), members };
      })
    );

    res.json({ success: true, data: teamsWithMembers });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/members',
  authenticate,
  validateBody(addMemberSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const team = await Team.findById(req.params.id);
      if (!team) throw new NotFoundError('Team not found');
      if (team.captainId.toString() !== req.user!.id) {
        throw new ForbiddenError('Only team captain can add members');
      }

      const activeCount = await TeamMember.countDocuments({
        teamId: team._id,
        status: 'active',
      });
      if (activeCount >= team.maxSize) {
        throw new AppError('Team has reached maximum size', 400, 'TEAM_FULL');
      }

      const { inGameName, freeFireUid, role } = req.body as z.infer<typeof addMemberSchema>;
      const linkedProfile = await UserProfile.findOne({ freeFireUid });

      if (await TeamMember.exists({ teamId: team._id, freeFireUid, status: 'active' })) {
        throw new AppError('This player is already in the team', 409, 'ALREADY_MEMBER');
      }

      // Upsert so a previously removed member can be added again
      const member = await TeamMember.findOneAndUpdate(
        { teamId: team._id, freeFireUid, status: { $ne: 'active' } },
        { $set: { userId: linkedProfile?.userId, inGameName, role, status: 'active' } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );

      res.status(201).json({ success: true, data: member });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:id/members/:memberId',
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const team = await Team.findById(req.params.id);
      if (!team) throw new NotFoundError('Team not found');
      if (team.captainId.toString() !== req.user!.id) {
        throw new ForbiddenError('Only team captain can remove members');
      }

      const member = await TeamMember.findOne({
        _id: req.params.memberId,
        teamId: team._id,
      });
      if (!member) throw new NotFoundError('Team member not found');
      if (member.role === 'captain') {
        throw new AppError('Cannot remove team captain', 400, 'CANNOT_REMOVE_CAPTAIN');
      }

      member.status = 'removed';
      await member.save();
      res.json({ success: true, message: 'Member removed' });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/join/:inviteCode',
  authenticate,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const team = await Team.findOne({
        inviteCode: String(req.params.inviteCode).toUpperCase(),
        status: 'active',
      });
      if (!team) throw new NotFoundError('Invalid team invite code');

      const profile = await UserProfile.findOne({ userId: req.user!.id });
      if (!profile) throw new AppError('Complete player profile first', 400, 'PROFILE_REQUIRED');

      if (await TeamMember.exists({ teamId: team._id, freeFireUid: profile.freeFireUid, status: 'active' })) {
        throw new AppError('You are already in this team', 409, 'ALREADY_MEMBER');
      }

      const activeCount = await TeamMember.countDocuments({
        teamId: team._id,
        status: 'active',
      });
      if (activeCount >= team.maxSize) {
        throw new AppError('Team is full', 400, 'TEAM_FULL');
      }

      const member = await TeamMember.findOneAndUpdate(
        { teamId: team._id, freeFireUid: profile.freeFireUid, status: { $ne: 'active' } },
        {
          $set: {
            userId: req.user!.id,
            inGameName: profile.inGameName,
            role: 'player',
            status: 'active',
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );

      res.status(201).json({ success: true, data: { team, member } });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
