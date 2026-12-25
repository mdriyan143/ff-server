import mongoose, { Document, Schema } from 'mongoose';

export interface IMatchResultEntry {
  registrationId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  teamId?: mongoose.Types.ObjectId;
  participantName: string;
  freeFireUid?: string;
  lobbyId?: mongoose.Types.ObjectId;
  rank: number;
  kills: number;
  placementPoints: number;
  killPoints: number;
  penaltyPoints: number;
  totalPoints: number;
  isBooyah: boolean;
  isDisqualified: boolean;
  prizeAmount: number;
}

export interface IMatchResult extends Document {
  _id: mongoose.Types.ObjectId;
  tournamentId: mongoose.Types.ObjectId;
  stageId: mongoose.Types.ObjectId;
  matchId: mongoose.Types.ObjectId;
  scoringSnapshot: {
    profileName: string;
    version: number;
    pointsPerKill: number;
    placementPoints: Record<string, number>;
    tieBreakerOrder: string[];
  };
  entries: IMatchResultEntry[];
  mvpRegistrationId?: mongoose.Types.ObjectId;
  mvpPrizeAmount: number;
  status: 'draft' | 'published';
  revision: number;
  editReason?: string;
  publishedBy?: mongoose.Types.ObjectId;
  publishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const matchResultEntrySchema = new Schema<IMatchResultEntry>(
  {
    registrationId: { type: Schema.Types.ObjectId, ref: 'Registration', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team' },
    participantName: { type: String, required: true },
    freeFireUid: { type: String },
    lobbyId: { type: Schema.Types.ObjectId, ref: 'Lobby' },
    rank: { type: Number, required: true, min: 1 },
    kills: { type: Number, required: true, min: 0 },
    placementPoints: { type: Number, required: true, default: 0 },
    killPoints: { type: Number, required: true, default: 0 },
    penaltyPoints: { type: Number, default: 0 },
    totalPoints: { type: Number, required: true, default: 0 },
    isBooyah: { type: Boolean, default: false },
    isDisqualified: { type: Boolean, default: false },
    prizeAmount: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const matchResultSchema = new Schema<IMatchResult>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament', required: true },
    stageId: { type: Schema.Types.ObjectId, ref: 'TournamentStage', required: true },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match', required: true, unique: true },
    scoringSnapshot: {
      profileName: { type: String, required: true },
      version: { type: Number, required: true },
      pointsPerKill: { type: Number, required: true },
      placementPoints: { type: Schema.Types.Mixed, required: true },
      tieBreakerOrder: { type: [String], default: ['booyah', 'placement_points', 'kills'] },
    },
    entries: { type: [matchResultEntrySchema], default: [] },
    mvpRegistrationId: { type: Schema.Types.ObjectId, ref: 'Registration' },
    mvpPrizeAmount: { type: Number, default: 0 },
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    revision: { type: Number, default: 1 },
    editReason: { type: String },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedAt: { type: Date },
  },
  { timestamps: true }
);

matchResultSchema.index({ tournamentId: 1, stageId: 1 });

export const MatchResult = mongoose.model<IMatchResult>('MatchResult', matchResultSchema);
