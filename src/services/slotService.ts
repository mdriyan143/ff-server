import mongoose, { ClientSession } from 'mongoose';
import { Slot, ISlot } from '../models/Slot';
import { Lobby } from '../models/Lobby';
import { Registration } from '../models/Registration';
import { AppError, ConflictError, NotFoundError } from '../utils/errors';
import { emitToMatch } from './socketService';

export interface SlotSummary {
  totalSlots: number;
  bookedSlots: number;
  checkedInSlots: number;
  reservedSlots: number;
  blockedSlots: number;
  availableSlots: number;
  remainingSlots: number;
  waitlistCount: number;
}

export async function releaseExpiredReservations(matchId?: string): Promise<number> {
  const now = new Date();
  const filter: Record<string, unknown> = {
    status: 'reserved',
    reservedUntil: { $lt: now },
  };
  if (matchId) {
    filter.matchId = new mongoose.Types.ObjectId(matchId);
  }

  const expiredSlots = await Slot.find(filter);
  if (expiredSlots.length === 0) return 0;

  const regIds = expiredSlots
    .map((s) => s.registrationId)
    .filter((id): id is mongoose.Types.ObjectId => Boolean(id));

  await Slot.updateMany(
    {
      _id: { $in: expiredSlots.map((s) => s._id) },
      status: 'reserved',
      reservedUntil: { $lt: now },
    },
    {
      $set: { status: 'available' },
      $unset: { registrationId: '', reservedUntil: '' },
    }
  );

  if (regIds.length > 0) {
    await Registration.updateMany(
      { _id: { $in: regIds }, status: 'pending_payment' },
      { $set: { status: 'expired', paymentStatus: 'failed' } }
    );
  }

  const affectedMatchIds = Array.from(
    new Set(expiredSlots.map((s) => s.matchId.toString()))
  );
  for (const mId of affectedMatchIds) {
    const summary = await getMatchSlotSummary(mId);
    emitToMatch(mId, 'match:slots_updated', summary);
  }

  return expiredSlots.length;
}

export async function getMatchSlotSummary(matchId: string): Promise<SlotSummary> {
  await releaseExpiredReservations(matchId);

  const objectMatchId = new mongoose.Types.ObjectId(matchId);
  const [counts, waitlistCount] = await Promise.all([
    Slot.aggregate<{ _id: string; count: number }>([
      { $match: { matchId: objectMatchId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Registration.countDocuments({ matchId: objectMatchId, status: 'waitlisted' }),
  ]);

  const map: Record<string, number> = {};
  for (const item of counts) {
    map[item._id] = item.count;
  }

  const booked = map['booked'] || 0;
  const checkedIn = map['checked_in'] || 0;
  const reserved = map['reserved'] || 0;
  const blocked = map['blocked'] || 0;
  const available = (map['available'] || 0) + (map['released'] || 0);
  const totalSlots = booked + checkedIn + reserved + blocked + available;

  return {
    totalSlots,
    bookedSlots: booked + checkedIn,
    checkedInSlots: checkedIn,
    reservedSlots: reserved,
    blockedSlots: blocked,
    availableSlots: available,
    remainingSlots: available,
    waitlistCount,
  };
}

export async function createLobbiesAndSlots(params: {
  tournamentId: string;
  matchId: string;
  lobbyCount: number;
  slotsPerLobby: number;
  session?: ClientSession | null;
}): Promise<void> {
  const { tournamentId, matchId, lobbyCount, slotsPerLobby, session } = params;
  const tObjId = new mongoose.Types.ObjectId(tournamentId);
  const mObjId = new mongoose.Types.ObjectId(matchId);

  for (let i = 0; i < lobbyCount; i++) {
    const letter = String.fromCharCode(65 + i); // A, B, C...
    const [lobby] = await Lobby.create(
      [
        {
          tournamentId: tObjId,
          matchId: mObjId,
          name: `Lobby ${letter}`,
          code: `LOBBY_${letter}`,
          capacity: slotsPerLobby,
          status: 'open',
        },
      ],
      { session: session ?? undefined }
    );

    const slotDocs = Array.from({ length: slotsPerLobby }, (_, idx) => ({
      tournamentId: tObjId,
      matchId: mObjId,
      lobbyId: lobby._id,
      slotNumber: idx + 1,
      status: 'available',
    }));

    await Slot.insertMany(slotDocs, { session: session ?? undefined });
  }
}

export async function claimSlotAtomically(params: {
  matchId: string;
  registrationId: string;
  targetStatus: 'reserved' | 'booked';
  preferredSlotId?: string;
  preferredLobbyId?: string;
  reservedUntil?: Date;
  session?: ClientSession | null;
}): Promise<ISlot | null> {
  const {
    matchId,
    registrationId,
    targetStatus,
    preferredSlotId,
    preferredLobbyId,
    reservedUntil,
    session,
  } = params;

  const query: Record<string, unknown> = {
    matchId: new mongoose.Types.ObjectId(matchId),
    status: { $in: ['available', 'released'] },
  };

  if (preferredSlotId) {
    query._id = new mongoose.Types.ObjectId(preferredSlotId);
  } else if (preferredLobbyId) {
    query.lobbyId = new mongoose.Types.ObjectId(preferredLobbyId);
  }

  const update: Record<string, unknown> = {
    $set: {
      status: targetStatus,
      registrationId: new mongoose.Types.ObjectId(registrationId),
      ...(reservedUntil ? { reservedUntil } : {}),
    },
    ...(targetStatus === 'booked' ? { $unset: { reservedUntil: '' } } : {}),
  };

  const claimed = await Slot.findOneAndUpdate(query, update, {
    new: true,
    sort: { lobbyId: 1, slotNumber: 1 },
    session: session ?? undefined,
  });

  if (!claimed && preferredSlotId) {
    throw new ConflictError('Selected slot is no longer available');
  }

  return claimed;
}

export async function releaseSlotByRegistration(
  registrationId: string,
  session?: ClientSession | null
): Promise<ISlot | null> {
  return Slot.findOneAndUpdate(
    { registrationId: new mongoose.Types.ObjectId(registrationId) },
    {
      $set: { status: 'available' },
      $unset: { registrationId: '', reservedUntil: '' },
    },
    { new: true, session: session ?? undefined }
  );
}

export async function adminBlockOrUnblockSlot(params: {
  slotId: string;
  action: 'block' | 'unblock';
  reason: string;
  adminId: string;
}): Promise<ISlot> {
  const slot = await Slot.findById(params.slotId);
  if (!slot) throw new NotFoundError('Slot not found');

  if (params.action === 'block') {
    if (slot.status === 'booked' || slot.status === 'checked_in' || slot.status === 'reserved') {
      throw new AppError(
        'Cannot block an occupied or reserved slot. Release registration first.',
        400,
        'SLOT_OCCUPIED'
      );
    }
    slot.status = 'blocked';
    slot.blockReason = params.reason;
    slot.updatedBy = new mongoose.Types.ObjectId(params.adminId);
  } else {
    if (slot.status !== 'blocked') {
      throw new AppError('Slot is not blocked', 400, 'SLOT_NOT_BLOCKED');
    }
    slot.status = 'available';
    slot.blockReason = undefined;
    slot.updatedBy = new mongoose.Types.ObjectId(params.adminId);
  }

  await slot.save();
  const summary = await getMatchSlotSummary(slot.matchId.toString());
  emitToMatch(slot.matchId.toString(), 'match:slots_updated', summary);
  return slot;
}
