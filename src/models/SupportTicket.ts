import mongoose, { Document, Schema } from 'mongoose';

export interface ISupportMessage {
  senderId: mongoose.Types.ObjectId;
  senderRole: 'player' | 'staff';
  message: string;
  createdAt: Date;
}

export interface ISupportTicket extends Document {
  _id: mongoose.Types.ObjectId;
  ticketCode: string;
  userId: mongoose.Types.ObjectId;
  category: 'registration' | 'payment' | 'result_dispute' | 'account' | 'technical' | 'other';
  subject: string;
  matchId?: mongoose.Types.ObjectId;
  tournamentId?: mongoose.Types.ObjectId;
  status: 'open' | 'in_review' | 'resolved' | 'closed';
  priority: 'low' | 'medium' | 'high';
  messages: ISupportMessage[];
  assignedTo?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const supportMessageSchema = new Schema<ISupportMessage>(
  {
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: { type: String, enum: ['player', 'staff'], required: true },
    message: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const supportTicketSchema = new Schema<ISupportTicket>(
  {
    ticketCode: { type: String, required: true, unique: true, uppercase: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    category: {
      type: String,
      enum: ['registration', 'payment', 'result_dispute', 'account', 'technical', 'other'],
      required: true,
    },
    subject: { type: String, required: true, trim: true, maxlength: 160 },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match' },
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament' },
    status: {
      type: String,
      enum: ['open', 'in_review', 'resolved', 'closed'],
      default: 'open',
    },
    priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    messages: { type: [supportMessageSchema], default: [] },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

supportTicketSchema.index({ userId: 1, createdAt: -1 });
supportTicketSchema.index({ status: 1, priority: -1 });

export const SupportTicket = mongoose.model<ISupportTicket>('SupportTicket', supportTicketSchema);
