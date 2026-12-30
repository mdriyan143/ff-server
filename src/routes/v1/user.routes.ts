import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { UserProfile } from '../../models/UserProfile';
import { Registration } from '../../models/Registration';
import { ensureWallet } from '../../services/walletService';
import { AppError } from '../../utils/errors';

const router = Router();

const updateProfileSchema = z.object({
  fullName: z.string().max(80).optional(),
  inGameName: z.string().min(2).max(40).optional(),
  freeFireUid: z.string().regex(/^[0-9]{6,15}$/).optional(),
  phone: z.string().max(20).optional(),
  bio: z.string().max(300).optional(),
  avatarUrl: z.string().url().optional().or(z.literal('')),
});

router.get('/profile', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const profile = await UserProfile.findOne({ userId: req.user!.id });
    res.json({ success: true, data: profile });
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/profile',
  authenticate,
  validateBody(updateProfileSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const profile = await UserProfile.findOneAndUpdate(
        { userId: req.user!.id },
        { $set: req.body },
        // Without both of these a new profile would have no game UID
        { new: true, upsert: Boolean(req.body.inGameName && req.body.freeFireUid), runValidators: true }
      );
      if (!profile) {
        throw new AppError('Enter your in-game name and Free Fire UID', 400, 'PROFILE_REQUIRED');
      }
      res.json({ success: true, data: profile });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/dashboard', authenticate, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const [profile, wallet, registrations] = await Promise.all([
      UserProfile.findOne({ userId: req.user!.id }),
      ensureWallet(req.user!.id),
      Registration.find({
        // Team mates on a roster need to see the match and its room details too
        $or: [{ userId: req.user!.id }, { 'participants.userId': req.user!.id }],
      })
        .populate('tournamentId', 'title slug bannerUrl tournamentType gameModeCode status startsAt entryFee entryFeeUnit totalPrizePool teamSize')
        .populate('matchId', 'title scheduledAt status credentialReleaseTime map')
        .populate('lobbyId', 'name code')
        .sort({ createdAt: -1 })
        .limit(50),
    ]);

    res.json({
      success: true,
      data: { profile, wallet, registrations },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/top-players', async (_req, res: Response, next: NextFunction) => {
  try {
    const profiles = await UserProfile.find()
      // Public endpoint: never expose phone or real name
      .select('userId inGameName freeFireUid region avatarUrl stats')
      .populate('userId', 'username isVerified')
      .sort({ 'stats.totalPoints': -1, 'stats.totalKills': -1 })
      .limit(50);
    res.json({ success: true, data: profiles });
  } catch (err) {
    next(err);
  }
});

export default router;
