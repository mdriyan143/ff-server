import { GameMode } from '../models/GameMode';
import { Match } from '../models/Match';
import { ScoringProfile } from '../models/ScoringProfile';
import { Tournament } from '../models/Tournament';
import { TournamentStage } from '../models/TournamentStage';
import { User } from '../models/User';
import { runInTransaction } from '../utils/transactions';
import { createLobbiesAndSlots } from './slotService';

// Samples are recognised by this name. They are always free and carry no prize,
// because nobody has promised to run them or pay anyone.
const ORGANIZER = 'E SPORTS Hub Practice';

const HOUR = 60 * 60 * 1000;

const PLAN = [
  { mode: 'br_solo', title: 'Solo Practice Night', map: 'Bermuda', hours: 6 },
  { mode: 'br_squad', title: 'Squad Practice Scrim', map: 'Purgatory', hours: 24 },
  { mode: 'clash_squad', title: 'Clash Squad Practice', map: 'Kalahari', hours: 28 },
  { mode: 'lone_wolf', title: 'Lone Wolf Practice Duel', map: 'Iron Cage', hours: 48 },
  { mode: 'br_duo', title: 'Duo Practice Rush', map: 'Alpine', hours: 52 },
  { mode: 'br_solo', title: 'Weekend Solo Practice', map: 'Kalahari', hours: 72 },
  { mode: 'br_squad', title: 'Weekend Squad Practice', map: 'Bermuda', hours: 96 },
  { mode: 'clash_squad', title: 'Friday Clash Practice', map: 'Bermuda', hours: 120 },
];

/** Keeps a few upcoming practice matches listed. Adds nothing while any are still upcoming. */
export async function ensureSampleMatches(now = new Date()): Promise<number> {
  if (await Tournament.exists({ organizerName: ORGANIZER, startsAt: { $gt: now } })) return 0;

  const [admin, scoring, modes] = await Promise.all([
    User.findOne({ role: 'super_admin' }),
    ScoringProfile.findOne({ isDefault: true }),
    GameMode.find({ isEnabled: true }),
  ]);
  if (!admin || !scoring) return 0;

  // Take earlier samples off the open list
  await Tournament.updateMany(
    { organizerName: ORGANIZER, startsAt: { $lte: now }, status: 'registration_open' },
    { status: 'completed' }
  );

  const placementPoints: Record<string, number> = {};
  scoring.placementPoints.forEach((value, key) => {
    placementPoints[key] = value;
  });
  const stamp = now.toISOString().slice(0, 13).replace(/\D/g, '');
  let created = 0;

  for (const [index, item] of PLAN.entries()) {
    const mode = modes.find((m) => m.code === item.mode);
    if (!mode) continue;
    const startsAt = new Date(now.getTime() + item.hours * HOUR);
    const closesAt = new Date(startsAt.getTime() - HOUR / 2);
    const slots = mode.defaultSlotsPerLobby;

    await runInTransaction(async (session) => {
      const options = { session: session ?? undefined };
      const [tournament] = await Tournament.create(
        [
          {
            title: item.title,
            slug: `practice-${stamp}-${index + 1}`,
            shortDescription: 'Free practice match. No entry fee and no prize money.',
            fullRules:
              'Join with your own Free Fire UID. No hacks or emulators. Room ID and password appear in My Matches 15 minutes before the start.',
            tournamentType: 'free',
            structureType: 'single_match',
            gameModeId: mode._id,
            gameModeCode: mode.code,
            teamSize: mode.teamSize,
            registrationUnit: mode.registrationUnit,
            map: item.map,
            organizerName: ORGANIZER,
            totalCapacity: slots,
            lobbyCount: 1,
            slotsPerLobby: slots,
            entryFee: 0,
            totalPrizePool: 0,
            scoringProfileId: scoring._id,
            scoringSnapshot: {
              profileName: scoring.name,
              version: scoring.version,
              pointsPerKill: scoring.pointsPerKill,
              placementPoints,
              tieBreakerOrder: scoring.tieBreakerOrder,
            },
            registrationOpensAt: now,
            registrationClosesAt: closesAt,
            startsAt,
            status: 'registration_open',
            createdBy: admin._id,
          },
        ],
        options
      );
      const [stage] = await TournamentStage.create(
        [
          {
            tournamentId: tournament._id,
            name: 'Main Match',
            stageType: 'single',
            order: 1,
            capacity: slots,
            advancingCount: 0,
            map: item.map,
            startsAt,
          },
        ],
        options
      );
      const [match] = await Match.create(
        [
          {
            tournamentId: tournament._id,
            stageId: stage._id,
            matchNumber: 1,
            title: `${item.title} #1`,
            map: item.map,
            scheduledAt: startsAt,
            registrationOpensAt: now,
            registrationClosesAt: closesAt,
            credentialReleaseTime: new Date(startsAt.getTime() - HOUR / 4),
            totalSlots: slots,
            status: 'registration_open',
          },
        ],
        options
      );
      await createLobbiesAndSlots({
        tournamentId: tournament._id.toString(),
        matchId: match._id.toString(),
        lobbyCount: 1,
        slotsPerLobby: slots,
        session,
      });
    });
    created += 1;
  }
  return created;
}
