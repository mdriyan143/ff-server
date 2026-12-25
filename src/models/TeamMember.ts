import mongoose, { Document, Schema } from 'mongoose';

export interface ITeamMember extends Document {
  _id: mongoose.Types.ObjectId;
  teamId: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  inGameName: string;
  freeFireUid: string;
  role: 'captain' | 'player' | 'substitute';
  status: 'active' | 'invited' | 'removed';
  joinedAt: Date;
}

const teamMemberSchema = new Schema<ITeamMember>(
  {
    teamId: {
      type: Schema.Types.ObjectId,
      ref: 'Team',
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    inGameName: {
      type: String,
      required: true,
      trim: true,
    },
    freeFireUid: {
      type: String,
      required: true,
      trim: true,
    },
    role: {
      type: String,
      enum: ['captain', 'player', 'substitute'],
      default: 'player',
    },
    status: {
      type: String,
      enum: ['active', 'invited', 'removed'],
      default: 'active',
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

teamMemberSchema.index({ teamId: 1, freeFireUid: 1 }, { unique: true });
teamMemberSchema.index({ userId: 1 });

export const TeamMember = mongoose.model<ITeamMember>('TeamMember', teamMemberSchema);
