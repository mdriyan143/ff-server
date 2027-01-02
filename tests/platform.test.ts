import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { connectDB, disconnectDB } from '../src/config/db';
import { seedDefaults } from '../src/scripts/seedData';
import { User } from '../src/models/User';
import { UserProfile } from '../src/models/UserProfile';
import { GameMode } from '../src/models/GameMode';
import { Slot } from '../src/models/Slot';
import { Match } from '../src/models/Match';
import { Wallet } from '../src/models/Wallet';
import { PrizePayout } from '../src/models/PrizePayout';
import { AdminActivityLog } from '../src/models/AdminActivityLog';
import { creditWallet, ensureWallet } from '../src/services/walletService';
import { Payment } from '../src/models/Payment';
import { settlePayment } from '../src/services/paymentService';

const app = createApp();

let superAdminToken = '';
let moderatorToken = '';
let player1Token = '';
let player1Id = '';
let player2Token = '';
let player2Id = '';
let player3Token = '';
let soloModeId = '';
let duoModeId = '';
let squadModeId = '';

describe('FF TOUR BD — Critical Tournament, Slot, Wallet, Room & Payout Workflows', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    await connectDB();
    await seedDefaults();

    const solo = await GameMode.findOne({ code: 'br_solo' });
    const duo = await GameMode.findOne({ code: 'br_duo' });
    const squad = await GameMode.findOne({ code: 'br_squad' });
    soloModeId = solo!._id.toString();
    duoModeId = duo!._id.toString();
    squadModeId = squad!._id.toString();

    const hash = await bcrypt.hash('TestPass123!', 10);
    const admin = await User.create({
      username: 'test_superadmin',
      email: 'super@test.bd',
      passwordHash: hash,
      role: 'super_admin',
      status: 'active',
      referralCode: 'SUPERTEST',
    });
    await ensureWallet(admin._id.toString());

    const mod = await User.create({
      username: 'test_mod',
      email: 'mod@test.bd',
      passwordHash: hash,
      role: 'moderator',
      status: 'active',
      referralCode: 'MODTEST',
    });
    await ensureWallet(mod._id.toString());

    const loginAdmin = await request(app).post('/api/v1/auth/login').send({
      emailOrUsername: 'super@test.bd',
      password: 'TestPass123!',
    });
    superAdminToken = loginAdmin.body.data.accessToken;

    const loginMod = await request(app).post('/api/v1/auth/login').send({
      emailOrUsername: 'mod@test.bd',
      password: 'TestPass123!',
    });
    moderatorToken = loginMod.body.data.accessToken;

    // Register 3 players via API
    const p1 = await request(app).post('/api/v1/auth/register').send({
      username: 'player_one',
      email: 'p1@test.bd',
      password: 'Password123!',
      inGameName: 'BD_Alpha',
      freeFireUid: '300000001',
    });
    player1Token = p1.body.data.accessToken;
    player1Id = p1.body.data.user.id;

    const p2 = await request(app).post('/api/v1/auth/register').send({
      username: 'player_two',
      email: 'p2@test.bd',
      password: 'Password123!',
      inGameName: 'BD_Bravo',
      freeFireUid: '300000002',
    });
    player2Token = p2.body.data.accessToken;
    player2Id = p2.body.data.user.id;

    const p3 = await request(app).post('/api/v1/auth/register').send({
      username: 'player_three',
      email: 'p3@test.bd',
      password: 'Password123!',
      inGameName: 'BD_Charlie',
      freeFireUid: '300000003',
    });
    player3Token = p3.body.data.accessToken;

    // Top up wallets for paid match tests
    await creditWallet({
      userId: player1Id,
      amount: 1000,
      type: 'deposit',
      idempotencyKey: 'test_topup_p1',
      description: 'Test topup',
    });
    await creditWallet({
      userId: player2Id,
      amount: 1000,
      type: 'deposit',
      idempotencyKey: 'test_topup_p2',
      description: 'Test topup',
    });
  });

  afterAll(async () => {
    await disconnectDB();
  });

  it('1 & 2. Admin creates free Solo match; players register & slot counts update accurately', async () => {
    const now = Date.now();
    const createRes = await request(app)
      .post('/api/v1/tournaments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        title: 'Free Solo Test Cup',
        shortDescription: 'Test free solo match',
        fullRules: 'Standard free solo test rules.',
        tournamentType: 'free',
        structureType: 'single_match',
        gameModeId: soloModeId,
        lobbyCount: 1,
        slotsPerLobby: 4,
        entryFee: 0,
        totalPrizePool: 100,
        prizeDistribution: [{ position: 1, label: 'Winner', amount: 100 }],
        registrationOpensAt: new Date(now - 60000).toISOString(),
        registrationClosesAt: new Date(now + 3600000).toISOString(),
        startsAt: new Date(now + 7200000).toISOString(),
      });

    expect(createRes.status).toBe(201);
    const matchId = createRes.body.data.matches[0]._id;

    const reg1 = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player1Token}`)
      .send({ matchId });
    expect(reg1.status).toBe(201);
    expect(reg1.body.data.registration.status).toBe('confirmed');
    expect(reg1.body.data.slotSummary.bookedSlots).toBe(1);
    expect(reg1.body.data.slotSummary.availableSlots).toBe(3);

    const reg2 = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ matchId });
    expect(reg2.status).toBe(201);
    expect(reg2.body.data.registration.slotNumber).not.toBe(reg1.body.data.registration.slotNumber);
    expect(reg2.body.data.slotSummary.bookedSlots).toBe(2);
    expect(reg2.body.data.slotSummary.availableSlots).toBe(2);
  });

  it('3. Admin creates paid Duo match; team pays once according to team fee', async () => {
    const now = Date.now();
    const createRes = await request(app)
      .post('/api/v1/tournaments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        title: 'Paid Duo Cup',
        shortDescription: 'Paid duo test',
        fullRules: 'Duo rules here.',
        tournamentType: 'paid',
        structureType: 'single_match',
        gameModeId: duoModeId,
        lobbyCount: 1,
        slotsPerLobby: 4,
        entryFee: 100,
        entryFeeUnit: 'team',
        totalPrizePool: 300,
        prizeDistribution: [{ position: 1, label: '1st', amount: 300 }],
        registrationOpensAt: new Date(now - 60000).toISOString(),
        registrationClosesAt: new Date(now + 3600000).toISOString(),
        startsAt: new Date(now + 7200000).toISOString(),
      });

    expect(createRes.status).toBe(201);
    const matchId = createRes.body.data.matches[0]._id;

    const walletBefore = await Wallet.findOne({ userId: player1Id });

    const regRes = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player1Token}`)
      .send({
        matchId,
        paymentMethod: 'wallet',
        participants: [
          { inGameName: 'BD_Alpha', freeFireUid: '300000001', role: 'captain' },
          { inGameName: 'BD_Partner', freeFireUid: '300000099', role: 'player' },
        ],
      });

    expect(regRes.status).toBe(201);
    expect(regRes.body.data.registration.status).toBe('confirmed');
    expect(regRes.body.data.registration.entryFeePaid).toBe(100);

    const walletAfter = await Wallet.findOne({ userId: player1Id });
    expect(walletAfter!.availableBalance).toBe(walletBefore!.availableBalance - 100);
  });

  it('4. Squad match validates exact 4 team members before confirmation', async () => {
    const now = Date.now();
    const createRes = await request(app)
      .post('/api/v1/tournaments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        title: 'Squad Validation Cup',
        shortDescription: 'Squad validation test',
        fullRules: 'Squad rules.',
        tournamentType: 'free',
        structureType: 'single_match',
        gameModeId: squadModeId,
        lobbyCount: 1,
        slotsPerLobby: 4,
        entryFee: 0,
        totalPrizePool: 0,
        registrationOpensAt: new Date(now - 60000).toISOString(),
        registrationClosesAt: new Date(now + 3600000).toISOString(),
        startsAt: new Date(now + 7200000).toISOString(),
      });

    const matchId = createRes.body.data.matches[0]._id;

    // Attempt with only 2 players in a Squad match -> must fail
    const badReg = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player1Token}`)
      .send({
        matchId,
        participants: [
          { inGameName: 'P1', freeFireUid: '300000001', role: 'captain' },
          { inGameName: 'P2', freeFireUid: '300000002', role: 'player' },
        ],
      });
    expect(badReg.status).toBe(400);
    expect(badReg.body.error.code).toBe('INVALID_TEAM_SIZE');

    // Attempt with 4 valid players -> succeeds
    const goodReg = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player1Token}`)
      .send({
        matchId,
        participants: [
          { inGameName: 'P1', freeFireUid: '300000001', role: 'captain' },
          { inGameName: 'P2', freeFireUid: '300000002', role: 'player' },
          { inGameName: 'P3', freeFireUid: '300000003', role: 'player' },
          { inGameName: 'P4', freeFireUid: '300000004', role: 'player' },
        ],
      });
    expect(goodReg.status).toBe(201);
  });

  it('5. Concurrent booking of final slot: only one registration succeeds, other waitlisted or rejected', async () => {
    const now = Date.now();
    const createRes = await request(app)
      .post('/api/v1/tournaments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        title: 'Concurrency Last Slot Match',
        shortDescription: '2-slot match with waitlist disabled',
        fullRules: 'Concurrency test rules.',
        tournamentType: 'free',
        structureType: 'single_match',
        gameModeId: soloModeId,
        lobbyCount: 1,
        slotsPerLobby: 2,
        waitingListEnabled: false,
        entryFee: 0,
        totalPrizePool: 0,
        registrationOpensAt: new Date(now - 60000).toISOString(),
        registrationClosesAt: new Date(now + 3600000).toISOString(),
        startsAt: new Date(now + 7200000).toISOString(),
      });
    const matchId = createRes.body.data.matches[0]._id;

    // Fill slot 1
    await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player1Token}`)
      .send({ matchId });

    // Player 2 and Player 3 race for the final slot (slot 2)
    const [r2, r3] = await Promise.all([
      request(app)
        .post('/api/v1/registrations')
        .set('Authorization', `Bearer ${player2Token}`)
        .send({ matchId }),
      request(app)
        .post('/api/v1/registrations')
        .set('Authorization', `Bearer ${player3Token}`)
        .send({ matchId }),
    ]);

    const statuses = [r2.status, r3.status].sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('6. Expired payment reservation is released and not counted as confirmed', async () => {
    const now = Date.now();
    const createRes = await request(app)
      .post('/api/v1/tournaments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        title: 'Reservation Expiry Test',
        shortDescription: 'Test expired reservation release',
        fullRules: 'Rules for expiry test.',
        tournamentType: 'paid',
        structureType: 'single_match',
        gameModeId: soloModeId,
        lobbyCount: 1,
        slotsPerLobby: 2,
        entryFee: 50,
        totalPrizePool: 100,
        prizeDistribution: [{ position: 1, label: '1st', amount: 100 }],
        registrationOpensAt: new Date(now - 60000).toISOString(),
        registrationClosesAt: new Date(now + 3600000).toISOString(),
        startsAt: new Date(now + 7200000).toISOString(),
      });
    const matchId = createRes.body.data.matches[0]._id;

    const resv = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player1Token}`)
      .send({ matchId, paymentMethod: 'reserve_for_gateway' });

    expect(resv.status).toBe(201);
    expect(resv.body.data.registration.status).toBe('pending_payment');
    expect(resv.body.data.slotSummary.reservedSlots).toBe(1);
    expect(resv.body.data.slotSummary.bookedSlots).toBe(0);

    // Force reservation expiry in DB
    await Slot.updateOne(
      { _id: resv.body.data.registration.slotId },
      { $set: { reservedUntil: new Date(Date.now() - 5000) } }
    );

    const slotCheck = await request(app).get(`/api/v1/slots/match/${matchId}`);
    expect(slotCheck.body.data.summary.reservedSlots).toBe(0);
    expect(slotCheck.body.data.summary.availableSlots).toBe(2);
  });

  it('7, 8, 9, 10, 11, 12, 13. Multi-round, room security, scoring, idempotent payouts, audit & RBAC', async () => {
    const now = Date.now();
    // Create Championship with Qualifier + Final
    const champRes = await request(app)
      .post('/api/v1/tournaments')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        title: 'National Solo Championship',
        shortDescription: 'Multi-round championship',
        fullRules: 'Championship rules.',
        tournamentType: 'championship',
        structureType: 'multi_round',
        gameModeId: soloModeId,
        lobbyCount: 1,
        slotsPerLobby: 4,
        entryFee: 0,
        totalPrizePool: 500,
        prizeDistribution: [
          { position: 1, label: '1st', amount: 300 },
          { position: 2, label: '2nd', amount: 200 },
        ],
        registrationOpensAt: new Date(now - 60000).toISOString(),
        registrationClosesAt: new Date(now + 3600000).toISOString(),
        startsAt: new Date(now + 7200000).toISOString(),
        stages: [
          {
            name: 'Qualifiers',
            stageType: 'qualifier',
            order: 1,
            capacity: 4,
            advancingCount: 2,
            startsAt: new Date(now + 7200000).toISOString(),
          },
          {
            name: 'Grand Final',
            stageType: 'final',
            order: 2,
            capacity: 4,
            advancingCount: 0,
            startsAt: new Date(now + 10800000).toISOString(),
          },
        ],
      });

    expect(champRes.status).toBe(201);
    const tournamentId = champRes.body.data.tournament._id;
    const qualifierStageId = champRes.body.data.stages[0]._id;
    const qualifierMatchId = champRes.body.data.matches[0]._id;
    const finalMatchId = champRes.body.data.matches[1]._id;

    // Register Player 1 & Player 2 in Qualifiers
    const regP1 = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player1Token}`)
      .send({ matchId: qualifierMatchId });
    const regP2 = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player2Token}`)
      .send({ matchId: qualifierMatchId });

    // 8. Room credentials security: public match endpoint must NOT expose roomId/roomPassword
    await request(app)
      .post(`/api/v1/room-details/${qualifierMatchId}/publish`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        roomId: 'ROOM-998877',
        roomPassword: 'PASS-SECRET',
        credentialReleaseTime: new Date(now + 600000).toISOString(), // Future release
      });

    const publicMatch = await request(app).get(`/api/v1/matches/${qualifierMatchId}`);
    expect(publicMatch.body.data.match.roomId).toBeUndefined();
    expect(publicMatch.body.data.match.roomPassword).toBeUndefined();

    // Non-participant (Player 3) cannot get room details
    const p3Room = await request(app)
      .get(`/api/v1/room-details/${qualifierMatchId}`)
      .set('Authorization', `Bearer ${player3Token}`);
    expect(p3Room.status).toBe(403);

    // Participant (Player 1) before release time -> 403 ROOM_NOT_RELEASED_YET
    const p1Early = await request(app)
      .get(`/api/v1/room-details/${qualifierMatchId}`)
      .set('Authorization', `Bearer ${player1Token}`);
    expect(p1Early.status).toBe(403);
    expect(p1Early.body.error.code).toBe('ROOM_NOT_RELEASED_YET');

    // Update release time to past -> Player 1 gets credentials
    await Match.findByIdAndUpdate(qualifierMatchId, {
      $set: { credentialReleaseTime: new Date(Date.now() - 1000) },
    });
    const p1Allowed = await request(app)
      .get(`/api/v1/room-details/${qualifierMatchId}`)
      .set('Authorization', `Bearer ${player1Token}`);
    expect(p1Allowed.status).toBe(200);
    expect(p1Allowed.body.data.roomId).toBe('ROOM-998877');
    expect(p1Allowed.body.data.roomPassword).toBe('PASS-SECRET');

    // 7. Advance Player 1 to Grand Final
    const advRes = await request(app)
      .post(`/api/v1/tournaments/${tournamentId}/stages/${qualifierStageId}/advance`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        targetMatchId: finalMatchId,
        registrationIds: [regP1.body.data.registration._id],
      });
    expect(advRes.status).toBe(201);
    expect(advRes.body.data.length).toBe(1);

    // 13. RBAC: Moderator CANNOT publish results or adjust wallet
    const modPublish = await request(app)
      .post(`/api/v1/results/match/${qualifierMatchId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ distributePrizes: true });
    expect(modPublish.status).toBe(403);

    const modWallet = await request(app)
      .post('/api/v1/admin/wallet/adjust')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        userId: player1Id,
        direction: 'credit',
        amount: 100,
        reason: 'Unauthorized test',
        idempotencyKey: 'mod_unauth_1',
      });
    expect(modWallet.status).toBe(403);

    // 9 & 10. Preview, save draft, publish results & verify idempotent prize payout
    const entries = [
      { registrationId: regP1.body.data.registration._id, rank: 1, kills: 5 },
      { registrationId: regP2.body.data.registration._id, rank: 2, kills: 3 },
    ];

    const previewRes = await request(app)
      .post(`/api/v1/results/match/${qualifierMatchId}/preview`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ entries });
    expect(previewRes.status).toBe(200);
    // Rank 1 (12 placement + 5 kills = 17)
    expect(previewRes.body.data.entries[0].totalPoints).toBe(17);
    // A qualifier pays nothing: the prize pool belongs to the final
    expect(previewRes.body.data.entries[0].prizeAmount).toBe(0);

    // Nobody can skip the qualifiers and register straight into the final
    const skip = await request(app)
      .post('/api/v1/registrations')
      .set('Authorization', `Bearer ${player3Token}`)
      .send({ matchId: finalMatchId });
    expect(skip.body.error.code).toBe('QUALIFIERS_ONLY');

    await request(app)
      .post(`/api/v1/results/match/${qualifierMatchId}/draft`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ entries });

    const p1WalletBefore = await Wallet.findOne({ userId: player1Id });

    const pub1 = await request(app)
      .post(`/api/v1/results/match/${qualifierMatchId}/publish`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ distributePrizes: true });
    expect(pub1.status).toBe(200);
    expect(pub1.body.data.payoutsCreated).toBe(0);

    // The final pays, and only once
    const finalEntries = [
      { registrationId: advRes.body.data[0]._id, rank: 1, kills: 4 },
    ];
    await request(app)
      .post(`/api/v1/results/match/${finalMatchId}/draft`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ entries: finalEntries });
    const publishFinal = () =>
      request(app)
        .post(`/api/v1/results/match/${finalMatchId}/publish`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ distributePrizes: true });
    expect((await publishFinal()).body.data.payoutsCreated).toBe(1);
    expect((await publishFinal()).body.data.payoutsCreated).toBe(0);

    const p1WalletAfter = await Wallet.findOne({ userId: player1Id });
    expect(p1WalletAfter!.availableBalance).toBe(p1WalletBefore!.availableBalance + 300);
    expect((await PrizePayout.find({ matchId: finalMatchId })).length).toBe(1);

    // 11 & 12. Audit log & user notifications exist
    const logs = await AdminActivityLog.find({ entityId: qualifierMatchId });
    expect(logs.length).toBeGreaterThan(0);

    const notifRes = await request(app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${player1Token}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.items.length).toBeGreaterThan(0);
  });

  it('pays the referral bonus only after the invited player pays, and only once', async () => {
    const referrer = await User.findById(player1Id);
    const balance = async () => (await Wallet.findOne({ userId: player1Id }))!.availableBalance;
    const before = await balance();
    const friend = await request(app).post('/api/v1/auth/register').send({
      username: 'invited_one',
      email: 'invited@test.bd',
      password: 'Password123!',
      inGameName: 'BD_Friend',
      freeFireUid: '300000099',
      referralCode: referrer!.referralCode,
    });
    expect(await balance()).toBe(before);

    for (const trx of ['REFTRX001', 'REFTRX002']) {
      const dep = await request(app)
        .post('/api/v1/wallet/deposit-request')
        .set('Authorization', `Bearer ${friend.body.data.accessToken}`)
        .send({ amount: 50, provider: 'manual_bkash', gatewayTransactionId: trx });
      const payment = await Payment.findOne({ userId: friend.body.data.user.id, gatewayTransactionId: trx });
      expect(dep.status).toBeLessThan(300);
      await settlePayment({ paymentId: payment!._id.toString(), approved: true });
    }
    expect(await balance()).toBe(before + 10);
  });
});
