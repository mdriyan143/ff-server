import mongoose, { Document, Schema } from 'mongoose';

export type PaymentPurpose = 'wallet_deposit' | 'tournament_entry';
export type PaymentProvider = 'wallet' | 'sslcommerz' | 'bkash' | 'nagad' | 'manual_bkash' | 'manual_nagad';
export type PaymentStatus = 'pending' | 'verified' | 'failed' | 'refunded' | 'cancelled';

export interface IPayment extends Document {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  purpose: PaymentPurpose;
  provider: PaymentProvider;
  amount: number;
  currency: string;
  idempotencyKey: string;
  gatewayTransactionId?: string;
  senderPhone?: string;
  referenceType?: 'Registration' | 'Wallet';
  referenceId?: mongoose.Types.ObjectId;
  status: PaymentStatus;
  verifiedBy?: mongoose.Types.ObjectId;
  verifiedAt?: Date;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: {
      type: String,
      enum: ['wallet_deposit', 'tournament_entry'],
      required: true,
    },
    provider: {
      type: String,
      enum: ['wallet', 'sslcommerz', 'bkash', 'nagad', 'manual_bkash', 'manual_nagad'],
      required: true,
    },
    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'BDT' },
    idempotencyKey: { type: String, required: true, unique: true },
    gatewayTransactionId: { type: String, trim: true },
    senderPhone: { type: String, trim: true },
    referenceType: { type: String, enum: ['Registration', 'Wallet'] },
    referenceId: { type: Schema.Types.ObjectId },
    status: {
      type: String,
      enum: ['pending', 'verified', 'failed', 'refunded', 'cancelled'],
      default: 'pending',
    },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedAt: { type: Date },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

paymentSchema.index(
  { provider: 1, gatewayTransactionId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      gatewayTransactionId: { $exists: true, $type: 'string' },
    },
  }
);
// One gateway transaction can be credited only once, whatever provider label was chosen
paymentSchema.index(
  { gatewayTransactionId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'verified', gatewayTransactionId: { $type: 'string' } },
  }
);
paymentSchema.index({ userId: 1, createdAt: -1 });
paymentSchema.index({ status: 1 });

export const Payment = mongoose.model<IPayment>('Payment', paymentSchema);
