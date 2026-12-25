import mongoose, { Document, Schema } from 'mongoose';

export interface IPrizePayout extends Document {
  _id: mongoose.Types.ObjectId;
  tournamentId: mongoose.Types.ObjectId;
  matchId: mongoose.Types.ObjectId;
  registrationId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  rank: number;
  amount: number;
  payoutType: 'rank_prize' | 'mvp' | 'adjustment';
  payoutReference: string;
  ledgerId?: mongoose.Types.ObjectId;
  status: 'credited' | 'reversed';
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
}

const prizePayoutSchema = new Schema<IPrizePayout>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament', required: true },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match', required: true },
    registrationId: { type: Schema.Types.ObjectId, ref: 'Registration', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    rank: { type: Number, required: true },
    amount: { type: Number, required: true, min: 0 },
    payoutType: {
      type: String,
      enum: ['rank_prize', 'mvp', 'adjustment'],
      default: 'rank_prize',
    },
    payoutReference: { type: String, required: true, unique: true },
    ledgerId: { type: Schema.Types.ObjectId, ref: 'WalletLedger' },
    status: { type: String, enum: ['credited', 'reversed'], default: 'credited' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

prizePayoutSchema.index({ matchId: 1, registrationId: 1, payoutType: 1 }, { unique: true });

export const PrizePayout = mongoose.model<IPrizePayout>('PrizePayout', prizePayoutSchema);
