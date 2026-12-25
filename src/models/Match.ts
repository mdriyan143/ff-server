import mongoose, { Document, Schema } from 'mongoose';

export type MatchStatus =
  | 'scheduled'
  | 'registration_open'
  | 'registration_closed'
  | 'room_scheduled'
  | 'room_published'
  | 'check_in'
  | 'live'
  | 'awaiting_results'
  | 'results_published'
  | 'completed'
  | 'cancelled';

export interface IMatch extends Document {
  _id: mongoose.Types.ObjectId;
  tournamentId: mongoose.Types.ObjectId;
  stageId: mongoose.Types.ObjectId;
  matchNumber: number;
  title: string;
  map: string;
  scheduledAt: Date;
  registrationOpensAt: Date;
  registrationClosesAt: Date;
  credentialReleaseTime: Date;
  totalSlots: number;
  status: MatchStatus;
  roomId?: string;
  roomPassword?: string;
  roomPublishedAt?: Date;
  roomPublishedBy?: mongoose.Types.ObjectId;
  startedAt?: Date;
  completedAt?: Date;
  resultsPublishedAt?: Date;
  payoutsProcessed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const matchSchema = new Schema<IMatch>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament', required: true },
    stageId: { type: Schema.Types.ObjectId, ref: 'TournamentStage', required: true },
    matchNumber: { type: Number, required: true, min: 1 },
    title: { type: String, required: true, trim: true },
    map: { type: String, default: 'Bermuda' },
    scheduledAt: { type: Date, required: true },
    registrationOpensAt: { type: Date, required: true },
    registrationClosesAt: { type: Date, required: true },
    credentialReleaseTime: { type: Date, required: true },
    totalSlots: { type: Number, required: true, min: 2 },
    status: {
      type: String,
      enum: [
        'scheduled',
        'registration_open',
        'registration_closed',
        'room_scheduled',
        'room_published',
        'check_in',
        'live',
        'awaiting_results',
        'results_published',
        'completed',
        'cancelled',
      ],
      default: 'scheduled',
    },
    roomId: { type: String, select: false },
    roomPassword: { type: String, select: false },
    roomPublishedAt: { type: Date },
    roomPublishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    startedAt: { type: Date },
    completedAt: { type: Date },
    resultsPublishedAt: { type: Date },
    payoutsProcessed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

matchSchema.index({ tournamentId: 1, stageId: 1, matchNumber: 1 }, { unique: true });
matchSchema.index({ status: 1, scheduledAt: 1 });

export const Match = mongoose.model<IMatch>('Match', matchSchema);
