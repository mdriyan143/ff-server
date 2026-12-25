import { Router } from 'express';
import authRoutes from './auth.routes';
import userRoutes from './user.routes';
import teamRoutes from './team.routes';
import gameModeRoutes from './gameMode.routes';
import tournamentRoutes from './tournament.routes';
import matchRoutes from './match.routes';
import registrationRoutes from './registration.routes';
import lobbyRoutes from './lobby.routes';
import slotRoutes from './slot.routes';
import roomRoutes from './room.routes';
import resultRoutes from './result.routes';
import leaderboardRoutes from './leaderboard.routes';
import walletRoutes from './wallet.routes';
import paymentRoutes from './payment.routes';
import withdrawalRoutes from './withdrawal.routes';
import announcementRoutes from './announcement.routes';
import notificationRoutes from './notification.routes';
import supportRoutes from './support.routes';
import adminRoutes from './admin.routes';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({ success: true, status: 'ok', service: 'ff-tour-bd-api', timestamp: new Date().toISOString() });
});

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/teams', teamRoutes);
router.use('/game-modes', gameModeRoutes);
router.use('/tournaments', tournamentRoutes);
router.use('/matches', matchRoutes);
router.use('/registrations', registrationRoutes);
router.use('/lobbies', lobbyRoutes);
router.use('/slots', slotRoutes);
router.use('/room-details', roomRoutes);
router.use('/results', resultRoutes);
router.use('/leaderboards', leaderboardRoutes);
router.use('/wallet', walletRoutes);
router.use('/payments', paymentRoutes);
router.use('/withdrawals', withdrawalRoutes);
router.use('/announcements', announcementRoutes);
router.use('/notifications', notificationRoutes);
router.use('/support', supportRoutes);
router.use('/admin', adminRoutes);

export default router;
