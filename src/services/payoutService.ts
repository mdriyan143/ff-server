import { Registration } from '../models/Registration';
import mongoose from 'mongoose';
import { Match } from '../models/Match';
import { MatchResult } from '../models/MatchResult';
import { PrizePayout } from '../models/PrizePayout';
import { UserProfile } from '../models/UserProfile';
import { AppError, NotFoundError } from '../utils/errors';
import { stagePosition } from './stageService';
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
    payoutsCreated = 0; // the transaction callback can be retried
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

    if (match.status === 'cancelled') {
      throw new AppError('This match was cancelled', 400, 'MATCH_CANCELLED');
    }

    const { isLast } = await stagePosition(match.tournamentId, match.stageId, session);

    // A player cancelled (and refunded) after the draft was saved must not be paid
    if (matchResult.status !== 'published') {
      const stillIn = await Registration.countDocuments({
        _id: { $in: matchResult.entries.map((e) => e.registrationId) },
        matchId: match._id,
        status: { $in: ['confirmed', 'checked_in'] },
      }).session(session ?? null);
      if (stillIn !== matchResult.entries.length) {
        throw new AppError(
          'A player in these results is no longer registered. Save the draft again.',
          409,
          'STALE_DRAFT'
        );
      }
    }

    // Stats count every ranked player once, not only prize winners
    if (matchResult.status !== 'published') {
      for (const entry of matchResult.entries) {
        await UserProfile.findOneAndUpdate(
          { userId: entry.userId },
          {
            $inc: {
              'stats.matchesPlayed': 1,
              'stats.wins': entry.isBooyah ? 1 : 0,
              'stats.totalKills': entry.isDisqualified ? 0 : entry.kills,
              'stats.totalPoints': entry.totalPoints,
            },
          },
          { session: session ?? undefined }
        );
      }
    }

    matchResult.status = 'published';
    matchResult.publishedBy = new mongoose.Types.ObjectId(params.adminId);
    matchResult.publishedAt = new Date();
    await matchResult.save({ session: session ?? undefined });

    match.status = 'results_published';
    match.resultsPublishedAt = new Date();

    if (params.distributePrizes && isLast && !match.payoutsProcessed) {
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
          { $inc: { 'stats.totalPrizeWon': entry.prizeAmount } },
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
            await UserProfile.findOneAndUpdate(
              { userId: mvpEntry.userId },
              { $inc: { 'stats.totalPrizeWon': matchResult.mvpPrizeAmount } },
              { session: session ?? undefined }
            );
            payoutsCreated += 1;
          }
        }
      }

      match.payoutsProcessed = true;
      match.status = 'completed';
    }

    // An earlier stage has nothing to pay, so publishing its results completes it
    if (!isLast) match.status = 'completed';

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

  const match = await Match.findById(params.matchId).populate<{ tournamentId: { slug: string } }>(
    'tournamentId',
    'slug'
  );

  const userIds = result.entries.map((e) => e.userId.toString());
  await notifyManyUsers(userIds, {
    type: 'result',
    title: 'Match Results Published',
    message: 'Official match results and standings are now live.',
    link: `/tournaments/${match?.tournamentId?.slug ?? ''}`,
  });

  for (const entry of result.entries) {
    if (!entry.isDisqualified && entry.prizeAmount > 0 && payoutsCreated > 0) {
      await createNotification({
        userId: entry.userId.toString(),
        type: 'prize',
        title: 'Prize Credited!',
        message: `BDT ${entry.prizeAmount} has been credited to your wallet for Rank #${entry.rank}.`,
        link: '/dashboard?tab=wallet',
      });
    }
  }

  emitToMatch(params.matchId, 'match:results_published', {
    matchId: params.matchId,
    status: result.status,
  });

  return { result, payoutsCreated };
}
