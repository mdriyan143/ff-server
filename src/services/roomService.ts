import mongoose from 'mongoose';
import { Match } from '../models/Match';
import { Registration } from '../models/Registration';
import { AppError, ForbiddenError, NotFoundError } from '../utils/errors';
import { notifyManyUsers } from './notificationService';
import { recordAdminAction } from './auditService';
import { emitToMatch } from './socketService';

export async function publishRoomDetails(params: {
  matchId: string;
  roomId: string;
  roomPassword: string;
  credentialReleaseTime?: Date;
  adminId: string;
  adminRole: string;
}): Promise<{ matchId: string; status: string; credentialReleaseTime: Date }> {
  const match = await Match.findById(params.matchId).select('+roomId +roomPassword');
  if (!match) throw new NotFoundError('Match not found');

  match.roomId = params.roomId;
  match.roomPassword = params.roomPassword;
  if (params.credentialReleaseTime) {
    match.credentialReleaseTime = params.credentialReleaseTime;
  }
  match.roomPublishedAt = new Date();
  match.roomPublishedBy = new mongoose.Types.ObjectId(params.adminId);
  if (['scheduled', 'registration_open', 'registration_closed', 'room_scheduled'].includes(match.status)) {
    match.status = 'room_published';
  }
  await match.save();

  await recordAdminAction({
    actorId: params.adminId,
    actorRole: params.adminRole,
    action: 'PUBLISH_ROOM_DETAILS',
    entityType: 'Match',
    entityId: match._id.toString(),
    details: { credentialReleaseTime: match.credentialReleaseTime },
  });

  const confirmedRegs = await Registration.find({
    matchId: match._id,
    status: { $in: ['confirmed', 'checked_in'] },
  }).select('userId');

  await notifyManyUsers(
    confirmedRegs.map((r) => r.userId.toString()),
    {
      type: 'room_details',
      title: 'Room Details Available',
      message: `Room credentials for ${match.title} are scheduled for release at ${match.credentialReleaseTime.toISOString()}.`,
      link: '/dashboard',
    }
  );

  // Never emit roomId/roomPassword over public Socket.IO
  emitToMatch(match._id.toString(), 'match:status_updated', {
    matchId: match._id.toString(),
    status: match.status,
    credentialReleaseTime: match.credentialReleaseTime,
  });

  return {
    matchId: match._id.toString(),
    status: match.status,
    credentialReleaseTime: match.credentialReleaseTime,
  };
}

export async function getAuthorizedRoomDetails(params: {
  matchId: string;
  userId: string;
  userRole: string;
}): Promise<{
  roomId: string;
  roomPassword: string;
  lobbyName?: string;
  slotNumber?: number;
  credentialReleaseTime: Date;
}> {
  const match = await Match.findById(params.matchId).select('+roomId +roomPassword');
  if (!match) throw new NotFoundError('Match not found');

  const isStaff = ['moderator', 'tournament_manager', 'super_admin'].includes(
    params.userRole
  );

  if (!isStaff) {
    const registration = await Registration.findOne({
      matchId: match._id,
      $or: [
        { userId: new mongoose.Types.ObjectId(params.userId) },
        { 'participants.userId': new mongoose.Types.ObjectId(params.userId) },
      ],
      status: { $in: ['confirmed', 'checked_in'] },
    }).populate('lobbyId', 'name');

    if (!registration) {
      throw new ForbiddenError(
        'Only confirmed participants can view room credentials'
      );
    }

    const now = new Date();
    if (now < match.credentialReleaseTime) {
      throw new AppError(
        'Room credentials are not released yet',
        403,
        'ROOM_NOT_RELEASED_YET',
        { credentialReleaseTime: match.credentialReleaseTime }
      );
    }

    if (!match.roomId || !match.roomPassword) {
      throw new NotFoundError('Room credentials have not been published by admin yet');
    }

    return {
      roomId: match.roomId,
      roomPassword: match.roomPassword,
      lobbyName: (registration.lobbyId as unknown as { name?: string })?.name,
      slotNumber: registration.slotNumber,
      credentialReleaseTime: match.credentialReleaseTime,
    };
  }

  if (!match.roomId || !match.roomPassword) {
    throw new NotFoundError('Room credentials not set yet');
  }

  return {
    roomId: match.roomId,
    roomPassword: match.roomPassword,
    credentialReleaseTime: match.credentialReleaseTime,
  };
}
