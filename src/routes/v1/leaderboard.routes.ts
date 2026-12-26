import { Router, Request, Response, NextFunction } from 'express';
import { getTournamentStandings } from '../../services/scoringService';
import { UserProfile } from '../../models/UserProfile';

const router = Router();

router.get('/tournament/:tournamentId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stageId = req.query.stageId as string | undefined;
    const standings = await getTournamentStandings(String(req.params.tournamentId), stageId);
    res.json({ success: true, data: standings });
  } catch (err) {
    next(err);
  }
});

router.get('/players', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const players = await UserProfile.find()
      // Public endpoint: never expose phone or real name
      .select('userId inGameName freeFireUid region avatarUrl stats')
      .populate('userId', 'username isVerified')
      .sort({ 'stats.totalPoints': -1, 'stats.wins': -1, 'stats.totalKills': -1 })
      .limit(100);
    res.json({ success: true, data: players });
  } catch (err) {
    next(err);
  }
});

export default router;
