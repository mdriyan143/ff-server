import mongoose, { Document, Schema } from 'mongoose';

export interface IScoringProfile extends Document {
  _id: mongoose.Types.ObjectId;
  name: string;
  description: string;
  version: number;
  pointsPerKill: number;
  placementPoints: Map<string, number>;
  tieBreakerOrder: ('booyah' | 'placement_points' | 'kills' | 'head_to_head' | 'last_match')[];
  isDefault: boolean;
  isActive: boolean;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const scoringProfileSchema = new Schema<IScoringProfile>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
    pointsPerKill: {
      type: Number,
      required: true,
      default: 1,
      min: 0,
    },
    placementPoints: {
      type: Map,
      of: Number,
      default: new Map([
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
    },
    tieBreakerOrder: {
      type: [String],
      enum: ['booyah', 'placement_points', 'kills', 'head_to_head', 'last_match'],
      default: ['booyah', 'placement_points', 'kills'],
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  { timestamps: true }
);

export const ScoringProfile = mongoose.model<IScoringProfile>(
  'ScoringProfile',
  scoringProfileSchema
);
