import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import { Match } from '../models/Match';
import { Tournament } from '../models/Tournament';
import { Registration, IRegistration, IParticipantSnapshot } from '../models/Registration';
import { Team } from '../models/Team';
import { TeamMember } from '../models/TeamMember';
import { UserProfile } from '../models/UserProfile';
import { Slot } from '../models/Slot';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../utils/errors';
import { runInTransaction } from '../utils/transactions';
import {
  claimSlotAtomically,
  getMatchSlotSummary,
  releaseExpiredReservations,
  releaseSlotByRegistration,
} from './slotService';
import { stagePosition } from './stageService';
import { debitWallet, creditWallet } from './walletService';
import { createNotification } from './notificationService';
import { emitToMatch } from './socketService';

export interface RegisterMatchInput {
  userId: string;
  matchId: string;
  teamId?: string;
  participants?: IParticipantSnapshot[];
  preferredSlotId?: string;
  preferredLobbyId?: string;
  paymentMethod?: 'wallet' | 'reserve_for_gateway';
}

function generateRegistrationCode(): string {
  return 'REG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

export async function registerForMatch(
  input: RegisterMatchInput
): Promise<{ registration: IRegistration; slotSummary: Awaited<ReturnType<typeof getMatchSlotSummary>> }> {
  await releaseExpiredReservations(input.matchId);

  const match = await Match.findById(input.matchId);
  if (!match) throw new NotFoundError('Match not found');

  const tournament = await Tournament.findById(match.tournamentId);
  if (!tournament) throw new NotFoundError('Tournament not found');

  if (
    !['published', 'registration_open'].includes(tournament.status) ||
    !['scheduled', 'registration_open'].includes(match.status)
  ) {
    throw new AppError(
      'Registration is not currently open for this match',
      400,
      'REGISTRATION_CLOSED'
    );
  }

  // Later stages are filled only by advancing players from the stage before
  if (!(await stagePosition(tournament._id, match.stageId)).isFirst) {
    throw new AppError('Players enter this stage by qualifying', 403, 'QUALIFIERS_ONLY');
  }
  if (tournament.isInviteOnly) {
    throw new AppError('This tournament is invite only', 403, 'INVITE_ONLY');
  }

  const now = new Date();
  if (now < match.registrationOpensAt) {
    throw new AppError('Registration has not opened yet', 400, 'REGISTRATION_NOT_OPEN');
  }
  if (now > match.registrationClosesAt) {
    throw new AppError('Registration deadline has passed', 400, 'REGISTRATION_EXPIRED');
  }

  const profile = await UserProfile.findOne({ userId: input.userId });
  if (!profile) {
    throw new AppError(
      'Please complete your Free Fire player profile before registering',
      400,
      'PROFILE_REQUIRED'
    );
  }

  // Check max registrations per account in this tournament
  const activeStatuses = [
    'pending_payment',
    'pending_approval',
    'confirmed',
    'checked_in',
    'waitlisted',
  ];
  const accountCount = await Registration.countDocuments({
    tournamentId: tournament._id,
    userId: new mongoose.Types.ObjectId(input.userId),
    status: { $in: activeStatuses },
  });
  if (accountCount >= tournament.maxRegistrationsPerAccount) {
    throw new ConflictError(
      `Maximum ${tournament.maxRegistrationsPerAccount} registration(s) allowed per account`
    );
  }

  // Validate participants based on registrationUnit / teamSize
  let finalParticipants: IParticipantSnapshot[] = [];
  let teamName: string | undefined;
  let teamObjId: mongoose.Types.ObjectId | undefined;

  if (tournament.registrationUnit === 'player') {
    finalParticipants = [
      {
        userId: new mongoose.Types.ObjectId(input.userId),
        inGameName: profile.inGameName,
        freeFireUid: profile.freeFireUid,
        role: 'captain',
      },
    ];
  } else {
    if (input.teamId) {
      const team = await Team.findById(input.teamId);
      if (!team || team.status !== 'active') {
        throw new NotFoundError('Active team not found');
      }
      const members = await TeamMember.find({
        teamId: team._id,
        status: 'active',
      });
      const isMember =
        team.captainId.toString() === input.userId ||
        members.some((m) => m.userId?.toString() === input.userId);
      if (!isMember) {
        throw new ForbiddenError('You are not a member of this team');
      }

      if (input.participants && input.participants.length > 0) {
        finalParticipants = input.participants;
      } else {
        finalParticipants = members.filter((m) => m.role !== 'substitute').map((m) => ({
          userId: m.userId,
          inGameName: m.inGameName,
          freeFireUid: m.freeFireUid,
          role: m.role === 'captain' ? 'captain' : 'player',
        }));
      }
      teamName = team.name;
      teamObjId = team._id;
    } else if (input.participants && input.participants.length > 0) {
      finalParticipants = input.participants;
    } else {
      throw new AppError(
        `This ${tournament.gameModeCode} match requires a team of ${tournament.teamSize} players`,
        400,
        'TEAM_REQUIRED'
      );
    }

    if (finalParticipants.length !== tournament.teamSize) {
      throw new AppError(
        `Exactly ${tournament.teamSize} participants are required for this format`,
        400,
        'INVALID_TEAM_SIZE'
      );
    }

    // Ensure unique Free Fire UIDs within the team
    const uids = finalParticipants.map((p) => p.freeFireUid.trim());
    if (new Set(uids).size !== uids.length) {
      throw new AppError(
        'Duplicate Free Fire UIDs are not allowed in a team registration',
        400,
        'DUPLICATE_UID'
      );
    }
  }

  // A Free Fire UID can only play once per match
  const uidTaken = await Registration.exists({
    matchId: match._id,
    status: { $in: activeStatuses },
    'participants.freeFireUid': { $in: finalParticipants.map((p) => p.freeFireUid.trim()) },
  });
  if (uidTaken) {
    throw new ConflictError('One of these Free Fire UIDs is already registered for this match');
  }

  // Link roster entries to accounts so team mates can see the room details
  const linked = await UserProfile.find({
    freeFireUid: { $in: finalParticipants.map((p) => p.freeFireUid.trim()) },
  }).select('userId freeFireUid');
  const userByUid = new Map(linked.map((p) => [p.freeFireUid, p.userId]));
  finalParticipants = finalParticipants.map((p) => ({
    inGameName: p.inGameName,
    freeFireUid: p.freeFireUid.trim(),
    role: p.role,
    userId: userByUid.get(p.freeFireUid.trim()) ?? p.userId,
  }));

  // Prevent manual slot selection unless configured
  const preferredSlotId = tournament.allowManualSlotSelection
    ? input.preferredSlotId
    : undefined;

  // Calculate entry fee
  const totalFee =
    tournament.entryFee <= 0
      ? 0
      : tournament.entryFeeUnit === 'team'
      ? tournament.entryFee
      : tournament.entryFee * tournament.teamSize;

  const isPaid = totalFee > 0;

  const registration = await runInTransaction(async (session) => {
    const regId = new mongoose.Types.ObjectId();
    const isWalletPayment = isPaid && input.paymentMethod !== 'reserve_for_gateway';
    const isGatewayReserve = isPaid && input.paymentMethod === 'reserve_for_gateway';

    // Registrations for one tournament take turns, so the limits checked above still hold
    if (session) {
      await Tournament.collection.updateOne(
        { _id: tournament._id },
        { $inc: { registrationSeq: 1 } },
        { session }
      );
      const mine = await Registration.countDocuments({
          tournamentId: tournament._id,
          userId: new mongoose.Types.ObjectId(input.userId),
          status: { $in: activeStatuses },
        }).session(session);
      const uidUsed = await Registration.exists({
          matchId: match._id,
          status: { $in: activeStatuses },
          'participants.freeFireUid': { $in: finalParticipants.map((p) => p.freeFireUid) },
        }).session(session);
      if (mine >= tournament.maxRegistrationsPerAccount) {
        throw new ConflictError(
          `Maximum ${tournament.maxRegistrationsPerAccount} registration(s) allowed per account`
        );
      }
      if (uidUsed) {
        throw new ConflictError('One of these Free Fire UIDs is already registered for this match');
      }
    }

    const targetSlotStatus = isGatewayReserve ? 'reserved' : 'booked';
    const reservedUntil = isGatewayReserve
      ? new Date(Date.now() + 10 * 60 * 1000)
      : undefined;

    const claimedSlot = await claimSlotAtomically({
      matchId: match._id.toString(),
      registrationId: regId.toString(),
      targetStatus: targetSlotStatus,
      preferredSlotId,
      preferredLobbyId: input.preferredLobbyId,
      reservedUntil,
      session,
    });

    if (!claimedSlot) {
      if (!tournament.waitingListEnabled) {
        throw new ConflictError('All slots for this match are currently full');
      }

      const waitlistPos =
        (await Registration.countDocuments({
          matchId: match._id,
          status: 'waitlisted',
        }).session(session ?? null)) + 1;

      const [waitlistedReg] = await Registration.create(
        [
          {
            _id: regId,
            registrationCode: generateRegistrationCode(),
            tournamentId: tournament._id,
            stageId: match.stageId,
            matchId: match._id,
            userId: new mongoose.Types.ObjectId(input.userId),
            teamId: teamObjId,
            teamName,
            registrationUnit: tournament.registrationUnit,
            participants: finalParticipants,
            status: 'waitlisted',
            paymentStatus: isPaid ? 'pending' : 'free',
            entryFeePaid: 0,
            waitlistPosition: waitlistPos,
          },
        ],
        { session: session ?? undefined }
      );
      return waitlistedReg;
    }

    let finalStatus: IRegistration['status'] = tournament.requiresApproval
      ? 'pending_approval'
      : 'confirmed';
    let paymentStatus: IRegistration['paymentStatus'] = 'free';
    let entryFeePaid = 0;

    if (isPaid) {
      if (isWalletPayment) {
        // Server-generated only: a client-chosen key could make a paid entry free
        const idemKey = `entry:${match._id.toString()}:${regId.toString()}`;
        await debitWallet({
          userId: input.userId,
          amount: totalFee,
          type: 'entry_fee',
          idempotencyKey: idemKey,
          description: `Entry fee for ${tournament.title} (${match.title})`,
          referenceType: 'Registration',
          referenceId: regId.toString(),
          session,
        });
        paymentStatus = 'paid';
        entryFeePaid = totalFee;
        finalStatus = tournament.requiresApproval ? 'pending_approval' : 'confirmed';
      } else {
        paymentStatus = 'pending';
        finalStatus = 'pending_payment';
      }
    }

    const [createdReg] = await Registration.create(
      [
        {
          _id: regId,
          registrationCode: generateRegistrationCode(),
          tournamentId: tournament._id,
          stageId: match.stageId,
          matchId: match._id,
          lobbyId: claimedSlot.lobbyId,
          slotId: claimedSlot._id,
          slotNumber: claimedSlot.slotNumber,
          userId: new mongoose.Types.ObjectId(input.userId),
          teamId: teamObjId,
          teamName,
          registrationUnit: tournament.registrationUnit,
          participants: finalParticipants,
          status: finalStatus,
          paymentStatus,
          entryFeePaid,
          reservedUntil,
        },
      ],
      { session: session ?? undefined }
    );

    return createdReg;
  });

  const slotSummary = await getMatchSlotSummary(match._id.toString());
  emitToMatch(match._id.toString(), 'match:slots_updated', slotSummary);

  await createNotification({
    userId: input.userId,
    type: 'registration',
    title:
      registration.status === 'waitlisted'
        ? 'Added to Waitlist'
        : registration.status === 'pending_payment'
        ? 'Slot Reserved — Complete Payment'
        : 'Registration Confirmed',
    message:
      registration.status === 'waitlisted'
        ? `You are #${registration.waitlistPosition} on the waitlist for ${tournament.title}.`
        : registration.status === 'pending_payment'
        ? `Slot #${registration.slotNumber} reserved for 10 minutes. Complete payment to confirm.`
        : `Registration ${registration.registrationCode} confirmed! Assigned Slot #${registration.slotNumber}.`,
    link: `/tournaments/${tournament.slug}`,
  });

  return { registration, slotSummary };
}

/** Returns null when this payment can no longer be applied to the registration. */
export async function confirmPendingPaymentRegistration(
  registrationId: string,
  paymentId: string,
  amountPaid: number,
  session: ClientSession | null
): Promise<IRegistration | null> {
  const registration = await Registration.findById(registrationId).session(session);
  if (!registration || registration.status !== 'pending_payment') return null;

  const slot = await Slot.findOneAndUpdate(
    { _id: registration.slotId, registrationId: registration._id },
    { $set: { status: 'booked' }, $unset: { reservedUntil: '' } },
    { session: session ?? undefined }
  );
  if (!slot) return null;

  const tournament = await Tournament.findById(registration.tournamentId).session(session);
  registration.status = tournament?.requiresApproval ? 'pending_approval' : 'confirmed';
  registration.paymentStatus = 'paid';
  registration.entryFeePaid = amountPaid;
  registration.paymentId = new mongoose.Types.ObjectId(paymentId);
  registration.reservedUntil = undefined;
  await registration.save({ session: session ?? undefined });
  return registration;
}

/** Cancels every live registration of a cancelled match and refunds paid entries. */
export async function cancelMatchRegistrations(matchId: string, actorId: string): Promise<void> {
  const registrations = await Registration.find({
    matchId,
    status: { $nin: ['cancelled', 'expired', 'rejected'] },
  }).select('_id');
  for (const reg of registrations) {
    await cancelRegistration({
      registrationId: reg._id.toString(),
      actorId,
      isAdmin: true,
      reason: 'Match cancelled by organizer',
    });
  }
}

export async function cancelRegistration(params: {
  registrationId: string;
  actorId: string;
  isAdmin: boolean;
  reason?: string;
}): Promise<IRegistration> {
  const result = await runInTransaction(async (session) => {
    const reg = await Registration.findById(params.registrationId).session(session ?? null);
    if (!reg) throw new NotFoundError('Registration not found');

    if (!params.isAdmin && reg.userId.toString() !== params.actorId) {
      throw new ForbiddenError('You cannot cancel this registration');
    }

    if (
      ['cancelled', 'expired', 'rejected'].includes(reg.status) ||
      (!params.isAdmin && reg.status === 'disqualified')
    ) {
      throw new AppError('Registration is already inactive', 400, 'ALREADY_CANCELLED');
    }

    const match = await Match.findById(reg.matchId).session(session ?? null);
    if (
      !params.isAdmin &&
      match &&
      ['room_published', 'check_in', 'live', 'awaiting_results', 'results_published', 'completed'].includes(
        match.status
      )
    ) {
      throw new AppError(
        'Cannot cancel after room details are published or match has started',
        400,
        'CANCELLATION_WINDOW_CLOSED'
      );
    }

    await releaseSlotByRegistration(reg._id.toString(), session);

    if (reg.paymentStatus === 'paid' && reg.entryFeePaid > 0) {
      await creditWallet({
        userId: reg.userId.toString(),
        amount: reg.entryFeePaid,
        type: 'refund',
        idempotencyKey: `refund:${reg._id.toString()}`,
        description: `Refund for cancelled registration ${reg.registrationCode}`,
        referenceType: 'Registration',
        referenceId: reg._id.toString(),
        actorId: params.actorId,
        session,
      });
      reg.paymentStatus = 'refunded';
    }

    reg.status = 'cancelled';
    reg.cancelledAt = new Date();
    reg.cancelReason = params.reason || 'Cancelled by user';
    await reg.save({ session: session ?? undefined });

    return reg;
  });

  const summary = await getMatchSlotSummary(result.matchId.toString());
  emitToMatch(result.matchId.toString(), 'match:slots_updated', summary);

  return result;
}
