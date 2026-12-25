import mongoose, { Document, Schema } from 'mongoose';

export interface ITeam extends Document {
  _id: mongoose.Types.ObjectId;
  name: string;
  tag: string;
  captainId: mongoose.Types.ObjectId;
  logoUrl?: string;
  maxSize: number;
  status: 'active' | 'disbanded' | 'suspended';
  inviteCode: string;
  createdAt: Date;
  updatedAt: Date;
}

const teamSchema = new Schema<ITeam>(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 2,
      maxlength: 40,
    },
    tag: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 6,
    },
    captainId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    logoUrl: {
      type: String,
    },
    maxSize: {
      type: Number,
      default: 6,
      min: 2,
      max: 10,
    },
    status: {
      type: String,
      enum: ['active', 'disbanded', 'suspended'],
      default: 'active',
    },
    inviteCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
    },
  },
  { timestamps: true }
);

teamSchema.index({ captainId: 1 });
teamSchema.index({ tag: 1 });

export const Team = mongoose.model<ITeam>('Team', teamSchema);
