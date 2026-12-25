import mongoose, { Document, Schema } from 'mongoose';

export type StageType = 'qualifier' | 'group' | 'semifinal' | 'final' | 'single';

export interface ITournamentStage extends Document {
  _id: mongoose.Types.ObjectId;
  tournamentId: mongoose.Types.ObjectId;
  name: string;
  stageType: StageType;
  order: number;
  capacity: number;
  advancingCount: number;
  map?: string;
  rulesOverride?: string;
  startsAt: Date;
  endsAt?: Date;
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
  createdAt: Date;
  updatedAt: Date;
}

const tournamentStageSchema = new Schema<ITournamentStage>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament', required: true },
    name: { type: String, required: true, trim: true },
    stageType: {
      type: String,
      enum: ['qualifier', 'group', 'semifinal', 'final', 'single'],
      required: true,
    },
    order: { type: Number, required: true, min: 1 },
    capacity: { type: Number, required: true, min: 2 },
    advancingCount: { type: Number, default: 0, min: 0 },
    map: { type: String },
    rulesOverride: { type: String },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date },
    status: {
      type: String,
      enum: ['scheduled', 'in_progress', 'completed', 'cancelled'],
      default: 'scheduled',
    },
  },
  { timestamps: true }
);

tournamentStageSchema.index({ tournamentId: 1, order: 1 }, { unique: true });

export const TournamentStage = mongoose.model<ITournamentStage>(
  'TournamentStage',
  tournamentStageSchema
);
