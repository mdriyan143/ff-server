import mongoose, { Document, Schema } from 'mongoose';

export type LedgerEntryType =
  | 'deposit'
  | 'entry_fee'
  | 'refund'
  | 'prize_payout'
  | 'withdrawal_lock'
  | 'withdrawal_complete'
  | 'withdrawal_reject'
  | 'referral_bonus'
  | 'admin_adjustment';

export interface IWalletLedger extends Document {
  _id: mongoose.Types.ObjectId;
  walletId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  type: LedgerEntryType;
  direction: 'credit' | 'debit';
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  idempotencyKey: string;
  referenceType?: string;
  referenceId?: mongoose.Types.ObjectId;
  description: string;
  actorId?: mongoose.Types.ObjectId;
  createdAt: Date;
}

const walletLedgerSchema = new Schema<IWalletLedger>(
  {
    walletId: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      enum: [
        'deposit',
        'entry_fee',
        'refund',
        'prize_payout',
        'withdrawal_lock',
        'withdrawal_complete',
        'withdrawal_reject',
        'referral_bonus',
        'admin_adjustment',
      ],
      required: true,
    },
    direction: { type: String, enum: ['credit', 'debit'], required: true },
    amount: { type: Number, required: true, min: 0 },
    balanceBefore: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    idempotencyKey: { type: String, required: true, unique: true },
    referenceType: { type: String },
    referenceId: { type: Schema.Types.ObjectId },
    description: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

walletLedgerSchema.index({ userId: 1, createdAt: -1 });
walletLedgerSchema.index({ walletId: 1, createdAt: -1 });

export const WalletLedger = mongoose.model<IWalletLedger>(
  'WalletLedger',
  walletLedgerSchema
);
