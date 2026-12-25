import mongoose, { Document, Schema } from 'mongoose';

export interface IGameMode extends Document {
  _id: mongoose.Types.ObjectId;
  code: string;
  name: string;
  category: 'battle_royale' | 'clash_squad' | 'lone_wolf' | 'custom' | 'special';
  description: string;
  teamSize: number;
  minTeamSize: number;
  maxTeamSize: number;
  registrationUnit: 'player' | 'team';
  defaultSlotsPerLobby: number;
  allowedMaps: string[];
  isEnabled: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const gameModeSchema = new Schema<IGameMode>(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      enum: ['battle_royale', 'clash_squad', 'lone_wolf', 'custom', 'special'],
      required: true,
    },
    description: {
      type: String,
      default: '',
    },
    teamSize: {
      type: Number,
      required: true,
      min: 1,
      max: 12,
    },
    minTeamSize: {
      type: Number,
      required: true,
      min: 1,
    },
    maxTeamSize: {
      type: Number,
      required: true,
      min: 1,
    },
    registrationUnit: {
      type: String,
      enum: ['player', 'team'],
      required: true,
    },
    defaultSlotsPerLobby: {
      type: Number,
      required: true,
      min: 2,
    },
    allowedMaps: {
      type: [String],
      default: ['Bermuda', 'Purgatory', 'Kalahari', 'Alpine', 'Nexterra'],
    },
    isEnabled: {
      type: Boolean,
      default: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

gameModeSchema.index({ isEnabled: 1, sortOrder: 1 });

export const GameMode = mongoose.model<IGameMode>('GameMode', gameModeSchema);
