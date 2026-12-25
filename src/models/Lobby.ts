import mongoose, { Document, Schema } from 'mongoose';

export interface ILobby extends Document {
  _id: mongoose.Types.ObjectId;
  tournamentId: mongoose.Types.ObjectId;
  matchId: mongoose.Types.ObjectId;
  name: string;
  code: string;
  capacity: number;
  status: 'open' | 'full' | 'closed' | 'completed';
  createdAt: Date;
  updatedAt: Date;
}

const lobbySchema = new Schema<ILobby>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament', required: true },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match', required: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    capacity: { type: Number, required: true, min: 2 },
    status: {
      type: String,
      enum: ['open', 'full', 'closed', 'completed'],
      default: 'open',
    },
  },
  { timestamps: true }
);

lobbySchema.index({ matchId: 1, code: 1 }, { unique: true });

export const Lobby = mongoose.model<ILobby>('Lobby', lobbySchema);
