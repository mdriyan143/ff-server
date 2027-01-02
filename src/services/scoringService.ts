import mongoose from 'mongoose';
import { Match } from '../models/Match';
import { Tournament } from '../models/Tournament';
import { Registration } from '../models/Registration';
import { MatchResult, IMatchResult, IMatchResultEntry } from '../models/MatchResult';
import { AppError, NotFoundError } from '../utils/errors';
import { stagePosition } from './stageService';

export interface RawResultInput {
  registrationId: string;
  rank: number;
  kills: number;
  penaltyPoints?: number;
  isDisqualified?: boolean;
}

export function computeEntryScore(
  input: RawResultInput,
  reg: {
    userId: mongoose.Types.ObjectId;
    teamId?: mongoose.Types.ObjectId;
    teamName?: string;
    lobbyId?: mongoose.Types.ObjectId;
    participants: { inGameName: string; freeFireUid: string }[];
  },
  scoring: {
    pointsPerKill: number;
    placementPoints: Record<string, number>;
  }
): IMatchResultEntry {
  const isDisqualified = Boolean(input.isDisqualified);
  const placementPoints = isDisqualified
    ? 0
    : scoring.placementPoints[String(input.rank)] ?? 0;
  const killPoints = isDisqualified ? 0 : input.kills * scoring.pointsPerKill;
  const penaltyPoints = input.penaltyPoints ?? 0;
  const totalPoints = Math.max(0, placementPoints + killPoints - penaltyPoints);

  const participantName =
    reg.teamName || reg.participants[0]?.inGameName || 'Unknown Participant';

  return {
    registrationId: new mongoose.Types.ObjectId(input.registrationId),
    userId: reg.userId,
    teamId: reg.teamId,
    participantName,
    freeFireUid: reg.participants[0]?.freeFireUid,
    lobbyId: reg.lobbyId,
    rank: input.rank,
    kills: input.kills,
    placementPoints,
    killPoints,
    penaltyPoints,
    totalPoints,
    isBooyah: !isDisqualified && input.rank === 1,
    isDisqualified,
    prizeAmount: 0,
  };
}

export async function previewOrSaveDraftResults(params: {
  matchId: string;
  entries: RawResultInput[];
  mvpRegistrationId?: string;
  saveDraft: boolean;
  editReason?: string;
}): Promise<{
  scoringSnapshot: IMatchResult['scoringSnapshot'];
  entries: IMatchResultEntry[];
  draft?: IMatchResult;
}> {
  const match = await Match.findById(params.matchId);
  if (!match) throw new NotFoundError('Match not found');

  const tournament = await Tournament.findById(match.tournamentId);
  if (!tournament) throw new NotFoundError('Tournament not found');

  if (match.status === 'cancelled') {
    throw new AppError('This match was cancelled', 400, 'MATCH_CANCELLED');
  }
  if (params.mvpRegistrationId && !params.entries.some((e) => e.registrationId === params.mvpRegistrationId)) {
    throw new AppError('MVP must be one of the ranked participants', 400, 'INVALID_PARTICIPANT');
  }

  // Validate no duplicate registrationIds or duplicate non-DQ ranks
  const regIds = params.entries.map((e) => e.registrationId);
  if (new Set(regIds).size !== regIds.length) {
    throw new AppError('Duplicate registration in results payload', 400, 'DUPLICATE_REGISTRATION');
  }

  const activeRanks = params.entries.filter((e) => !e.isDisqualified).map((e) => e.rank);
  if (new Set(activeRanks).size !== activeRanks.length) {
    throw new AppError('Duplicate ranks are not allowed', 400, 'DUPLICATE_RANK');
  }

  const registrations = await Registration.find({
    _id: { $in: regIds.map((id) => new mongoose.Types.ObjectId(id)) },
    matchId: match._id,
    status: { $in: ['confirmed', 'checked_in'] },
  });

  if (registrations.length !== regIds.length) {
    throw new AppError(
      'One or more participants are not confirmed registrations for this match',
      400,
      'INVALID_PARTICIPANT'
    );
  }

  const regMap = new Map(registrations.map((r) => [r._id.toString(), r]));
  const scoringSnapshot = tournament.scoringSnapshot;

  const computedEntries = params.entries.map((entry) => {
    const reg = regMap.get(entry.registrationId)!;
    return computeEntryScore(entry, reg, scoringSnapshot);
  });

  // Sort by totalPoints desc, then tie-breakers (booyah, placementPoints, kills), then rank asc
  computedEntries.sort((a, b) => {
    if (a.isDisqualified !== b.isDisqualified) return a.isDisqualified ? 1 : -1;
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.isBooyah !== a.isBooyah) return b.isBooyah ? 1 : -1;
    if (b.placementPoints !== a.placementPoints) return b.placementPoints - a.placementPoints;
    if (b.kills !== a.kills) return b.kills - a.kills;
    return a.rank - b.rank;
  });

  // Assign prize amounts from tournament prizeDistribution based on rank
  const prizeByPos = new Map(
    tournament.prizeDistribution.map((p) => [p.position, p.amount])
  );
  // Only the last stage pays prizes; earlier stages only decide who advances
  const { isLast } = await stagePosition(tournament._id, match.stageId);
  const mvpPrize = isLast ? tournament.mvpAwardAmount : 0;
  for (const entry of computedEntries) {
    if (isLast && !entry.isDisqualified) {
      entry.prizeAmount = prizeByPos.get(entry.rank) ?? 0;
    }
  }

  if (!params.saveDraft) {
    return { scoringSnapshot, entries: computedEntries };
  }

  let existing = await MatchResult.findOne({ matchId: match._id });
  if (existing?.status === 'published') {
    throw new AppError('Results are already published and cannot be edited', 400, 'RESULTS_LOCKED');
  }
  if (existing) {
    existing.entries = computedEntries;
    existing.mvpRegistrationId = params.mvpRegistrationId
      ? new mongoose.Types.ObjectId(params.mvpRegistrationId)
      : undefined;
    existing.mvpPrizeAmount = mvpPrize;
    existing.revision += 1;
    if (params.editReason) existing.editReason = params.editReason;
    await existing.save();
  } else {
    existing = await MatchResult.create({
      tournamentId: tournament._id,
      stageId: match.stageId,
      matchId: match._id,
      scoringSnapshot,
      entries: computedEntries,
      mvpRegistrationId: params.mvpRegistrationId
        ? new mongoose.Types.ObjectId(params.mvpRegistrationId)
        : undefined,
      mvpPrizeAmount: mvpPrize,
      status: 'draft',
    });
  }

  return { scoringSnapshot, entries: computedEntries, draft: existing };
}

export async function getTournamentStandings(tournamentId: string, stageId?: string) {
  const matchFilter: Record<string, unknown> = {
    tournamentId: new mongoose.Types.ObjectId(tournamentId),
    status: 'published',
  };
  if (stageId) {
    matchFilter.stageId = new mongoose.Types.ObjectId(stageId);
  }

  const results = await MatchResult.find(matchFilter);
  const aggregated = new Map<
    string,
    {
      key: string;
      userId: string;
      teamId?: string;
      participantName: string;
      matchesPlayed: number;
      booyahs: number;
      totalKills: number;
      placementPoints: number;
      killPoints: number;
      totalPoints: number;
      totalPrize: number;
    }
  >();

  for (const res of results) {
    for (const entry of res.entries) {
      const key = entry.teamId ? `team:${entry.teamId.toString()}` : `user:${entry.userId.toString()}`;
      const existing = aggregated.get(key) || {
        key,
        userId: entry.userId.toString(),
        teamId: entry.teamId?.toString(),
        participantName: entry.participantName,
        matchesPlayed: 0,
        booyahs: 0,
        totalKills: 0,
        placementPoints: 0,
        killPoints: 0,
        totalPoints: 0,
        totalPrize: 0,
      };
      existing.matchesPlayed += 1;
      if (entry.isBooyah) existing.booyahs += 1;
      existing.totalKills += entry.kills;
      existing.placementPoints += entry.placementPoints;
      existing.killPoints += entry.killPoints;
      existing.totalPoints += entry.totalPoints;
      existing.totalPrize += entry.prizeAmount;
      aggregated.set(key, existing);
    }
  }

  return Array.from(aggregated.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.booyahs !== a.booyahs) return b.booyahs - a.booyahs;
    if (b.placementPoints !== a.placementPoints) return b.placementPoints - a.placementPoints;
    return b.totalKills - a.totalKills;
  });
}
