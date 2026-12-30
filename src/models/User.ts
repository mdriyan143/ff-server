import mongoose, { Document, Schema } from 'mongoose';

export type UserRole =
  | 'player'
  | 'moderator'
  | 'finance_admin'
  | 'tournament_manager'
  | 'super_admin';

export type UserStatus = 'active' | 'suspended' | 'banned';

export interface IUser extends Document {
  _id: mongoose.Types.ObjectId;
  username: string;
  email: string;
  passwordHash: string;
  googleId?: string;
  resetTokenHash?: string;
  resetTokenExpires?: Date;
  role: UserRole;
  status: UserStatus;
  isVerified: boolean;
  referralCode: string;
  referredBy?: mongoose.Types.ObjectId;
  refreshTokenHashes: string[];
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 3,
      maxlength: 30,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    // Google's permanent account id, set once the player uses Google sign-in
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      select: false,
    },
    // Only the hash of the emailed reset token is stored
    resetTokenHash: {
      type: String,
      index: true,
      sparse: true,
      select: false,
    },
    resetTokenExpires: {
      type: Date,
      select: false,
    },
    role: {
      type: String,
      enum: ['player', 'moderator', 'finance_admin', 'tournament_manager', 'super_admin'],
      default: 'player',
    },
    status: {
      type: String,
      enum: ['active', 'suspended', 'banned'],
      default: 'active',
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    referralCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    referredBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    refreshTokenHashes: {
      type: [String],
      default: [],
      select: false,
    },
    lastLoginAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

userSchema.index({ role: 1, status: 1 });

export const User = mongoose.model<IUser>('User', userSchema);
