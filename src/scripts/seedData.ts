import { env } from '../config/env';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { User } from '../models/User';
import { UserProfile } from '../models/UserProfile';
import { GameMode } from '../models/GameMode';
import { ScoringProfile } from '../models/ScoringProfile';
import { Tournament } from '../models/Tournament';
import { TournamentStage } from '../models/TournamentStage';
import { Match } from '../models/Match';
import { Announcement } from '../models/Announcement';
import { Team } from '../models/Team';
import { TeamMember } from '../models/TeamMember';
import { ensureWallet, creditWallet } from '../services/walletService';
import { createLobbiesAndSlots } from '../services/slotService';
import { registerForMatch } from '../services/registrationService';

export async function seedDefaults() {
  const modes = [
    {
      code: 'br_solo',
      name: 'Battle Royale — Solo',
      category: 'battle_royale' as const,
      description: 'Classic 48-player Free Fire Battle Royale Solo survival.',
      teamSize: 1,
      minTeamSize: 1,
      maxTeamSize: 1,
      registrationUnit: 'player' as const,
      defaultSlotsPerLobby: 48,
      sortOrder: 1,
    },
    {
      code: 'br_duo',
      name: 'Battle Royale — Duo',
      category: 'battle_royale' as const,
      description: '24-team Duo Battle Royale.',
      teamSize: 2,
      minTeamSize: 2,
      maxTeamSize: 2,
      registrationUnit: 'team' as const,
      defaultSlotsPerLobby: 24,
      sortOrder: 2,
    },
    {
      code: 'br_squad',
      name: 'Battle Royale — Squad',
      category: 'battle_royale' as const,
      description: '12-team 4v4v4 Battle Royale Squad championship format.',
      teamSize: 4,
      minTeamSize: 4,
      maxTeamSize: 4,
      registrationUnit: 'team' as const,
      defaultSlotsPerLobby: 12,
      sortOrder: 3,
    },
    {
      code: 'clash_squad',
      name: 'Clash Squad 4v4',
      category: 'clash_squad' as const,
      description: 'Head-to-head tactical 4v4 Clash Squad bracket.',
      teamSize: 4,
      minTeamSize: 4,
      maxTeamSize: 4,
      registrationUnit: 'team' as const,
      defaultSlotsPerLobby: 2,
      allowedMaps: ['Bermuda', 'Kalahari', 'Nexterra'],
      sortOrder: 4,
    },
    {
      code: 'lone_wolf',
      name: 'Lone Wolf 1v1',
      category: 'lone_wolf' as const,
      description: 'Fast-paced 1v1 Iron Cage duel.',
      teamSize: 1,
      minTeamSize: 1,
      maxTeamSize: 1,
      registrationUnit: 'player' as const,
      defaultSlotsPerLobby: 2,
      allowedMaps: ['Iron Cage'],
      sortOrder: 5,
    },
  ];

  for (const m of modes) {
    await GameMode.findOneAndUpdate({ code: m.code }, m, { upsert: true, new: true });
  }

  let scoring = await ScoringProfile.findOne({ isDefault: true });
  if (!scoring) {
    scoring = await ScoringProfile.create({
      name: 'FFCS Official BD Standard',
      description: '1 pt per kill, 12 pts Booyah, 9/8/7/6/5/4/3/2/1 for ranks 2-10.',
      version: 1,
      pointsPerKill: 1,
      placementPoints: new Map([
        ['1', 12],
        ['2', 9],
        ['3', 8],
        ['4', 7],
        ['5', 6],
        ['6', 5],
        ['7', 4],
        ['8', 3],
        ['9', 2],
        ['10', 1],
      ]),
      isDefault: true,
      isActive: true,
    });
  }

  return { scoring };
}

export async function seedDatabaseIfEmpty() {
  if (env.NODE_ENV === 'production') {
    console.warn('Demo seed skipped: it is not allowed in production.');
    return;
  }
  const existingTournaments = await Tournament.countDocuments();
  if (existingTournaments > 0) return;

  const { scoring } = await seedDefaults();

  const adminPassword = env.BOOTSTRAP_ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  const playerPassword = crypto.randomBytes(9).toString('base64url');
  console.log(`Demo seed logins: admin@fftourbd.com / ${adminPassword} ; demo players / ${playerPassword}`);
  const adminPass = await bcrypt.hash(adminPassword, 12);
  const playerPass = await bcrypt.hash(playerPassword, 12);

  const admin = await User.findOneAndUpdate(
    { email: 'admin@fftourbd.com' },
    {
      username: 'ffbd_superadmin',
      email: 'admin@fftourbd.com',
      passwordHash: adminPass,
      role: 'super_admin',
      status: 'active',
      isVerified: true,
      referralCode: 'FFBDADMIN',
    },
    { upsert: true, new: true }
  );

  await UserProfile.findOneAndUpdate(
    { userId: admin._id },
    {
      userId: admin._id,
      fullName: 'E SPORTS Hub Super Admin',
      inGameName: 'FFBD_Marshal',
      freeFireUid: '100000001',
      region: 'BD',
    },
    { upsert: true, new: true }
  );
  await ensureWallet(admin._id.toString());

  const demoPlayers = [
    { username: 'rafi_gg', email: 'rafi@fftourbd.com', ign: 'BD_RafiOP', uid: '204819201', kills: 42, pts: 185, wins: 3, prize: 1500 },
    { username: 'tanvir_ff', email: 'tanvir@fftourbd.com', ign: 'Dhaka_Sniper', uid: '204819202', kills: 36, pts: 162, wins: 2, prize: 900 },
    { username: 'shakib_rusher', email: 'shakib@fftourbd.com', ign: 'Ctg_Rusher99', uid: '204819203', kills: 29, pts: 138, wins: 1, prize: 500 },
    { username: 'mahmud_igl', email: 'mahmud@fftourbd.com', ign: 'Sylhet_IGL', uid: '204819204', kills: 24, pts: 112, wins: 1, prize: 300 },
  ];

  const createdPlayers = [];
  for (const p of demoPlayers) {
    const u = await User.findOneAndUpdate(
      { email: p.email },
      {
        username: p.username,
        email: p.email,
        passwordHash: playerPass,
        role: 'player',
        status: 'active',
        isVerified: true,
        referralCode: p.username.slice(0, 4).toUpperCase() + '26',
      },
      { upsert: true, new: true }
    );
    await UserProfile.findOneAndUpdate(
      { userId: u._id },
      {
        userId: u._id,
        inGameName: p.ign,
        freeFireUid: p.uid,
        region: 'BD',
        stats: {
          matchesPlayed: 8,
          wins: p.wins,
          totalKills: p.kills,
          totalPoints: p.pts,
          totalPrizeWon: p.prize,
        },
      },
      { upsert: true, new: true }
    );
    await ensureWallet(u._id.toString());
    await creditWallet({
      userId: u._id.toString(),
      amount: 500,
      type: 'deposit',
      idempotencyKey: `seed_init:${u._id.toString()}`,
      description: 'Demo starting wallet balance (Seed)',
    });
    createdPlayers.push(u);
  }

  // Create a demo Squad team for Rafi
  const demoTeam = await Team.create({
    name: 'Bengal Tigers',
    tag: 'BGT',
    captainId: createdPlayers[0]._id,
    maxSize: 6,
    inviteCode: 'TM-BGT2026',
  });
  await TeamMember.insertMany([
    { teamId: demoTeam._id, userId: createdPlayers[0]._id, inGameName: 'BD_RafiOP', freeFireUid: '204819201', role: 'captain' },
    { teamId: demoTeam._id, userId: createdPlayers[1]._id, inGameName: 'Dhaka_Sniper', freeFireUid: '204819202', role: 'player' },
    { teamId: demoTeam._id, userId: createdPlayers[2]._id, inGameName: 'Ctg_Rusher99', freeFireUid: '204819203', role: 'player' },
    { teamId: demoTeam._id, userId: createdPlayers[3]._id, inGameName: 'Sylhet_IGL', freeFireUid: '204819204', role: 'player' },
  ]);

  const soloMode = await GameMode.findOne({ code: 'br_solo' });
  const duoMode = await GameMode.findOne({ code: 'br_duo' });
  const squadMode = await GameMode.findOne({ code: 'br_squad' });

  const placementObj: Record<string, number> = {};
  scoring.placementPoints.forEach((v, k) => {
    placementObj[k] = v;
  });
  const scoringSnap = {
    profileName: scoring.name,
    version: scoring.version,
    pointsPerKill: scoring.pointsPerKill,
    placementPoints: placementObj,
    tieBreakerOrder: scoring.tieBreakerOrder,
  };

  const now = Date.now();
  const hour = 3600 * 1000;

  // 1. Featured Championship (Multi-round Squad)
  if (squadMode) {
    const t1 = await Tournament.create({
      title: 'Dhaka Winter Major Championship 2026',
      slug: 'dhaka-winter-major-2026',
      shortDescription: 'Flagship 24-team Squad Championship with Qualifiers and Grand Final. Guaranteed BDT 25,000 prize pool.',
      fullRules: 'No emulators or third-party scripts allowed. All 4 squad members must have verified Bangladesh Free Fire UIDs. Room ID & Password released 15 minutes before start.',
      tournamentType: 'championship',
      structureType: 'multi_round',
      gameModeId: squadMode._id,
      gameModeCode: squadMode.code,
      teamSize: 4,
      registrationUnit: 'team',
      map: 'Bermuda',
      organizerName: 'E SPORTS Hub Esports',
      sponsorName: 'bKash Esports Arena',
      isFeatured: true,
      waitingListEnabled: true,
      totalCapacity: 24,
      lobbyCount: 2,
      slotsPerLobby: 12,
      entryFee: 200,
      entryFeeUnit: 'team',
      prizePoolType: 'mixed',
      isGuaranteedPrize: true,
      totalPrizePool: 25000,
      sponsorContribution: 15000,
      prizeDistribution: [
        { position: 1, label: 'Champions', amount: 12000 },
        { position: 2, label: '1st Runner-Up', amount: 7000 },
        { position: 3, label: '2nd Runner-Up', amount: 4000 },
      ],
      mvpAwardAmount: 2000,
      scoringProfileId: scoring._id,
      scoringSnapshot: scoringSnap,
      registrationOpensAt: new Date(now - 24 * hour),
      registrationClosesAt: new Date(now + 48 * hour),
      startsAt: new Date(now + 50 * hour),
      status: 'registration_open',
      createdBy: admin._id,
    });

    const st1 = await TournamentStage.create({
      tournamentId: t1._id,
      name: 'Qualifiers',
      stageType: 'qualifier',
      order: 1,
      capacity: 24,
      advancingCount: 12,
      startsAt: new Date(now + 50 * hour),
    });
    const st2 = await TournamentStage.create({
      tournamentId: t1._id,
      name: 'Grand Final',
      stageType: 'final',
      order: 2,
      capacity: 12,
      advancingCount: 0,
      startsAt: new Date(now + 74 * hour),
    });

    const m1 = await Match.create({
      tournamentId: t1._id,
      stageId: st1._id,
      matchNumber: 1,
      title: 'Dhaka Winter Major — Qualifiers',
      map: 'Bermuda',
      scheduledAt: new Date(now + 50 * hour),
      registrationOpensAt: new Date(now - 24 * hour),
      registrationClosesAt: new Date(now + 48 * hour),
      credentialReleaseTime: new Date(now + 49.75 * hour),
      totalSlots: 24,
      status: 'registration_open',
    });
    await createLobbiesAndSlots({
      tournamentId: t1._id.toString(),
      matchId: m1._id.toString(),
      lobbyCount: 2,
      slotsPerLobby: 12,
    });

    const m2 = await Match.create({
      tournamentId: t1._id,
      stageId: st2._id,
      matchNumber: 1,
      title: 'Dhaka Winter Major — Grand Final',
      map: 'Purgatory',
      scheduledAt: new Date(now + 74 * hour),
      registrationOpensAt: new Date(now - 24 * hour),
      registrationClosesAt: new Date(now + 72 * hour),
      credentialReleaseTime: new Date(now + 73.75 * hour),
      totalSlots: 12,
      status: 'scheduled',
    });
    await createLobbiesAndSlots({
      tournamentId: t1._id.toString(),
      matchId: m2._id.toString(),
      lobbyCount: 1,
      slotsPerLobby: 12,
    });
  }

  // 2. Free Daily Solo Match
  if (soloMode) {
    const t2 = await Tournament.create({
      title: 'Daily Free Solo Rush — Evening Lobby',
      slug: 'daily-free-solo-evening',
      shortDescription: 'Zero entry fee! Practice your solo survival skills and win BDT 500 in community rewards.',
      fullRules: 'Standard Free Fire Solo rules. Teaming with other players results in immediate ban.',
      tournamentType: 'free',
      structureType: 'single_match',
      gameModeId: soloMode._id,
      gameModeCode: soloMode.code,
      teamSize: 1,
      registrationUnit: 'player',
      map: 'Bermuda',
      organizerName: 'E SPORTS Hub Community',
      isFeatured: true,
      allowManualSlotSelection: true,
      waitingListEnabled: true,
      totalCapacity: 48,
      lobbyCount: 1,
      slotsPerLobby: 48,
      entryFee: 0,
      entryFeeUnit: 'player',
      prizePoolType: 'fixed',
      isGuaranteedPrize: true,
      totalPrizePool: 500,
      prizeDistribution: [
        { position: 1, label: 'Booyah', amount: 300 },
        { position: 2, label: '2nd Place', amount: 150 },
        { position: 3, label: '3rd Place', amount: 50 },
      ],
      scoringProfileId: scoring._id,
      scoringSnapshot: scoringSnap,
      registrationOpensAt: new Date(now - 12 * hour),
      registrationClosesAt: new Date(now + 4 * hour),
      startsAt: new Date(now + 5 * hour),
      status: 'registration_open',
      createdBy: admin._id,
    });

    const st = await TournamentStage.create({
      tournamentId: t2._id,
      name: 'Main Match',
      stageType: 'single',
      order: 1,
      capacity: 48,
      advancingCount: 0,
      startsAt: new Date(now + 5 * hour),
    });

    const m = await Match.create({
      tournamentId: t2._id,
      stageId: st._id,
      matchNumber: 1,
      title: 'Daily Free Solo — Lobby A',
      map: 'Bermuda',
      scheduledAt: new Date(now + 5 * hour),
      registrationOpensAt: new Date(now - 12 * hour),
      registrationClosesAt: new Date(now + 4 * hour),
      credentialReleaseTime: new Date(now + 4.75 * hour),
      totalSlots: 48,
      status: 'registration_open',
    });
    await createLobbiesAndSlots({
      tournamentId: t2._id.toString(),
      matchId: m._id.toString(),
      lobbyCount: 1,
      slotsPerLobby: 48,
    });

    // Register 2 demo players so slot grid shows real occupied slots
    await registerForMatch({ userId: createdPlayers[0]._id.toString(), matchId: m._id.toString() });
    await registerForMatch({ userId: createdPlayers[1]._id.toString(), matchId: m._id.toString() });
  }

  // 3. Paid Duo Match
  if (duoMode) {
    const t3 = await Tournament.create({
      title: 'Chattogram Night Duo Showdown',
      slug: 'chattogram-night-duo-showdown',
      shortDescription: 'Fast-paced 24-team Duo battle on Kalahari. BDT 50 per team, BDT 1,200 prize pool.',
      fullRules: 'Duo team registration only. Both players must join the lobby 10 minutes before start.',
      tournamentType: 'paid',
      structureType: 'single_match',
      gameModeId: duoMode._id,
      gameModeCode: duoMode.code,
      teamSize: 2,
      registrationUnit: 'team',
      map: 'Kalahari',
      organizerName: 'E SPORTS Hub Official',
      isFeatured: false,
      waitingListEnabled: true,
      totalCapacity: 24,
      lobbyCount: 1,
      slotsPerLobby: 24,
      entryFee: 50,
      entryFeeUnit: 'team',
      prizePoolType: 'fixed',
      isGuaranteedPrize: true,
      totalPrizePool: 1200,
      prizeDistribution: [
        { position: 1, label: 'Booyah Duo', amount: 700 },
        { position: 2, label: '2nd Place', amount: 350 },
        { position: 3, label: '3rd Place', amount: 150 },
      ],
      scoringProfileId: scoring._id,
      scoringSnapshot: scoringSnap,
      registrationOpensAt: new Date(now - 6 * hour),
      registrationClosesAt: new Date(now + 10 * hour),
      startsAt: new Date(now + 12 * hour),
      status: 'registration_open',
      createdBy: admin._id,
    });

    const st = await TournamentStage.create({
      tournamentId: t3._id,
      name: 'Main Match',
      stageType: 'single',
      order: 1,
      capacity: 24,
      advancingCount: 0,
      startsAt: new Date(now + 12 * hour),
    });

    const m = await Match.create({
      tournamentId: t3._id,
      stageId: st._id,
      matchNumber: 1,
      title: 'Chattogram Night Duo — Main Lobby',
      map: 'Kalahari',
      scheduledAt: new Date(now + 12 * hour),
      registrationOpensAt: new Date(now - 6 * hour),
      registrationClosesAt: new Date(now + 10 * hour),
      credentialReleaseTime: new Date(now + 11.75 * hour),
      totalSlots: 24,
      status: 'registration_open',
    });
    await createLobbiesAndSlots({
      tournamentId: t3._id.toString(),
      matchId: m._id.toString(),
      lobbyCount: 1,
      slotsPerLobby: 24,
    });
  }

  await Announcement.create([
    {
      title: 'Welcome to E SPORTS Hub — Season 1',
      body: 'Registration is now open for the Dhaka Winter Major Championship (BDT 25,000 Guaranteed) and Daily Free Solo lobbies. Verify your Free Fire UID in your profile before joining!',
      scope: 'global',
      priority: 'important',
      isPinned: true,
      createdBy: admin._id,
    },
    {
      title: 'bKash & Nagad Wallet Deposits Active',
      body: 'You can now top up your E SPORTS Hub wallet and withdraw tournament winnings directly to bKash, Nagad, or Rocket.',
      scope: 'global',
      priority: 'normal',
      isPinned: false,
      createdBy: admin._id,
    },
  ]);

  // Avoid unused import warning
  void crypto;
}
