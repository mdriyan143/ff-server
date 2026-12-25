import mongoose, { Document, Schema } from 'mongoose';

export interface IUserProfile extends Document {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  fullName: string;
  inGameName: string;
  freeFireUid: string;
  phone?: string;
  region: string;
  avatarUrl?: string;
  bio?: string;
  stats: {
    matchesPlayed: number;
    wins: number;
    totalKills: number;
    totalPoints: number;
    totalPrizeWon: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

const userProfileSchema = new Schema<IUserProfile>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    fullName: {
      type: String,
      trim: true,
      default: '',
    },
    inGameName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },
    freeFireUid: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: /^[0-9]{6,15}$/,
    },
    phone: {
      type: String,
      trim: true,
    },
    region: {
      type: String,
      default: 'BD',
      trim: true,
    },
    avatarUrl: {
      type: String,
      trim: true,
    },
    bio: {
      type: String,
      maxlength: 300,
    },
    stats: {
      matchesPlayed: { type: Number, default: 0 },
      wins: { type: Number, default: 0 },
      totalKills: { type: Number, default: 0 },
      totalPoints: { type: Number, default: 0 },
      totalPrizeWon: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

userProfileSchema.index({ inGameName: 1 });
userProfileSchema.index({ 'stats.totalPoints': -1 });

export const UserProfile = mongoose.model<IUserProfile>('UserProfile', userProfileSchema);
