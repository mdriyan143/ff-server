import mongoose, { Document, Schema } from 'mongoose';

export type RegistrationStatus =
  | 'pending_payment'
  | 'pending_approval'
  | 'confirmed'
  | 'checked_in'
  | 'waitlisted'
  | 'cancelled'
  | 'rejected'
  | 'expired'
  | 'disqualified';

export interface IParticipantSnapshot {
  userId?: mongoose.Types.ObjectId;
  inGameName: string;
  freeFireUid: string;
  role: 'captain' | 'player';
}

export interface IRegistration extends Document {
  _id: mongoose.Types.ObjectId;
  registrationCode: string;
  tournamentId: mongoose.Types.ObjectId;
  stageId: mongoose.Types.ObjectId;
  matchId: mongoose.Types.ObjectId;
  lobbyId?: mongoose.Types.ObjectId;
  slotId?: mongoose.Types.ObjectId;
  slotNumber?: number;
  userId: mongoose.Types.ObjectId;
  teamId?: mongoose.Types.ObjectId;
  teamName?: string;
  registrationUnit: 'player' | 'team';
  participants: IParticipantSnapshot[];
  status: RegistrationStatus;
  paymentStatus: 'free' | 'pending' | 'paid' | 'refunded' | 'failed';
  entryFeePaid: number;
  paymentId?: mongoose.Types.ObjectId;
  reservedUntil?: Date;
  waitlistPosition?: number;
  checkedInAt?: Date;
  cancelledAt?: Date;
  cancelReason?: string;
  advancedFromStageId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const participantSnapshotSchema = new Schema<IParticipantSnapshot>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    inGameName: { type: String, required: true, trim: true },
    freeFireUid: { type: String, required: true, trim: true },
    role: { type: String, enum: ['captain', 'player'], default: 'player' },
  },
  { _id: false }
);

const registrationSchema = new Schema<IRegistration>(
  {
    registrationCode: { type: String, required: true, unique: true, uppercase: true },
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament', required: true },
    stageId: { type: Schema.Types.ObjectId, ref: 'TournamentStage', required: true },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match', required: true },
    lobbyId: { type: Schema.Types.ObjectId, ref: 'Lobby' },
    slotId: { type: Schema.Types.ObjectId, ref: 'Slot' },
    slotNumber: { type: Number },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team' },
    teamName: { type: String, trim: true },
    registrationUnit: { type: String, enum: ['player', 'team'], required: true },
    participants: { type: [participantSnapshotSchema], required: true },
    status: {
      type: String,
      enum: [
        'pending_payment',
        'pending_approval',
        'confirmed',
        'checked_in',
        'waitlisted',
        'cancelled',
        'rejected',
        'expired',
        'disqualified',
      ],
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: ['free', 'pending', 'paid', 'refunded', 'failed'],
      default: 'free',
    },
    entryFeePaid: { type: Number, default: 0, min: 0 },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    reservedUntil: { type: Date },
    waitlistPosition: { type: Number },
    checkedInAt: { type: Date },
    cancelledAt: { type: Date },
    cancelReason: { type: String },
    advancedFromStageId: { type: Schema.Types.ObjectId, ref: 'TournamentStage' },
  },
  { timestamps: true }
);

registrationSchema.index({ matchId: 1, status: 1 });
registrationSchema.index({ userId: 1, tournamentId: 1 });
registrationSchema.index(
  { matchId: 1, userId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      registrationUnit: 'player',
      status: { $in: ['pending_payment', 'pending_approval', 'confirmed', 'checked_in', 'waitlisted'] },
    },
  }
);
registrationSchema.index(
  { matchId: 1, teamId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      registrationUnit: 'team',
      teamId: { $exists: true, $type: 'objectId' },
      status: { $in: ['pending_payment', 'pending_approval', 'confirmed', 'checked_in', 'waitlisted'] },
    },
  }
);

export const Registration = mongoose.model<IRegistration>(
  'Registration',
  registrationSchema
);
