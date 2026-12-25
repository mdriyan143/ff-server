import mongoose from 'mongoose';
import { Match } from '../models/Match';
import { MatchResult } from '../models/MatchResult';
import { PrizePayout } from '../models/PrizePayout';
import { UserProfile } from '../models/UserProfile';
import { AppError, NotFoundError } from '../utils/errors';
import { runInTransaction } from '../utils/transactions';
import { creditWallet } from './walletService';
import { notifyManyUsers, createNotification } from './notificationService';
import { recordAdminAction } from './auditService';
import { emitToMatch } from './socketService';

export async function publishResultsAndPayout(params: {
  matchId: string;
  adminId: string;
  adminRole: string;
  distributePrizes: boolean;
}): Promise<{ result: InstanceType<typeof MatchResult>; payoutsCreated: number }> {
  let payoutsCreated = 0;

  const result = await runInTransaction(async (session) => {
    const match = await Match.findById(params.matchId).session(session ?? null);
    if (!match) throw new NotFoundError('Match not found');

    const matchResult = await MatchResult.findOne({ matchId: match._id }).session(
      session ?? null
    );
    if (!matchResult) {
      throw new AppError(
        'Save draft results before publishing',
        400,
        'NO_DRAFT_RESULTS'
      );
    }

    matchResult.status = 'published';
    matchResult.publishedBy = new mongoose.Types.ObjectId(params.adminId);
    matchResult.publishedAt = new Date();
    await matchResult.save({ session: session ?? undefined });

    match.status = 'results_published';
    match.resultsPublishedAt = new Date();

    if (params.distributePrizes && !match.payoutsProcessed) {
      for (const entry of matchResult.entries) {
        if (entry.isDisqualified || entry.prizeAmount <= 0) continue;

        const payoutRef = `payout:${match._id.toString()}:${entry.registrationId.toString()}:rank_prize`;
        const existingPayout = await PrizePayout.findOne({
          payoutReference: payoutRef,
        }).session(session ?? null);

        if (existingPayout) continue;

        const { ledger } = await creditWallet({
          userId: entry.userId.toString(),
          amount: entry.prizeAmount,
          type: 'prize_payout',
          idempotencyKey: payoutRef,
          description: `Prize for Rank #${entry.rank} in ${match.title}`,
          referenceType: 'Match',
          referenceId: match._id.toString(),
          actorId: params.adminId,
          session,
        });

        await PrizePayout.create(
          [
            {
              tournamentId: match.tournamentId,
              matchId: match._id,
              registrationId: entry.registrationId,
              userId: entry.userId,
              rank: entry.rank,
              amount: entry.prizeAmount,
              payoutType: 'rank_prize',
              payoutReference: payoutRef,
              ledgerId: ledger._id,
              status: 'credited',
              createdBy: new mongoose.Types.ObjectId(params.adminId),
            },
          ],
          { session: session ?? undefined }
        );

        await UserProfile.findOneAndUpdate(
          { userId: entry.userId },
          {
            $inc: {
              'stats.matchesPlayed': 1,
              'stats.wins': entry.isBooyah ? 1 : 0,
              'stats.totalKills': entry.kills,
              'stats.totalPoints': entry.totalPoints,
              'stats.totalPrizeWon': entry.prizeAmount,
            },
          },
          { session: session ?? undefined }
        );

        payoutsCreated += 1;
      }

      // MVP payout if configured
      if (matchResult.mvpRegistrationId && matchResult.mvpPrizeAmount > 0) {
        const mvpEntry = matchResult.entries.find(
          (e) => e.registrationId.toString() === matchResult.mvpRegistrationId?.toString()
        );
        if (mvpEntry && !mvpEntry.isDisqualified) {
          const mvpRef = `payout:${match._id.toString()}:${mvpEntry.registrationId.toString()}:mvp`;
          const existingMvp = await PrizePayout.findOne({
            payoutReference: mvpRef,
          }).session(session ?? null);

          if (!existingMvp) {
            const { ledger } = await creditWallet({
              userId: mvpEntry.userId.toString(),
              amount: matchResult.mvpPrizeAmount,
              type: 'prize_payout',
              idempotencyKey: mvpRef,
              description: `MVP Award in ${match.title}`,
              referenceType: 'Match',
              referenceId: match._id.toString(),
              actorId: params.adminId,
              session,
            });

            await PrizePayout.create(
              [
                {
                  tournamentId: match.tournamentId,
                  matchId: match._id,
                  registrationId: mvpEntry.registrationId,
                  userId: mvpEntry.userId,
                  rank: mvpEntry.rank,
                  amount: matchResult.mvpPrizeAmount,
                  payoutType: 'mvp',
                  payoutReference: mvpRef,
                  ledgerId: ledger._id,
                  status: 'credited',
                  createdBy: new mongoose.Types.ObjectId(params.adminId),
                },
              ],
              { session: session ?? undefined }
            );
            payoutsCreated += 1;
          }
        }
      }

      match.payoutsProcessed = true;
      match.status = 'completed';
    }

    await match.save({ session: session ?? undefined });
    return matchResult;
  });

  await recordAdminAction({
    actorId: params.adminId,
    actorRole: params.adminRole,
    action: 'PUBLISH_RESULTS',
    entityType: 'Match',
    entityId: params.matchId,
    details: { payoutsCreated, distributePrizes: params.distributePrizes },
  });

  const userIds = result.entries.map((e) => e.userId.toString());
  await notifyManyUsers(userIds, {
    type: 'result',
    title: 'Match Results Published',
    message: 'Official match results and standings are now live.',
    link: `/matches/${params.matchId}`,
  });

  for (const entry of result.entries) {
    if (!entry.isDisqualified && entry.prizeAmount > 0 && payoutsCreated > 0) {
      await createNotification({
        userId: entry.userId.toString(),
        type: 'prize',
        title: 'Prize Credited!',
        message: `BDT ${entry.prizeAmount} has been credited to your wallet for Rank #${entry.rank}.`,
        link: '/dashboard/wallet',
      });
    }
  }

  emitToMatch(params.matchId, 'match:results_published', {
    matchId: params.matchId,
    status: result.status,
  });

  return { result, payoutsCreated };
}
