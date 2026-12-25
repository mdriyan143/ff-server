import mongoose, { Document, Schema } from 'mongoose';

export type SlotStatus =
  | 'available'
  | 'reserved'
  | 'booked'
  | 'checked_in'
  | 'released'
  | 'blocked';

export interface ISlot extends Document {
  _id: mongoose.Types.ObjectId;
  tournamentId: mongoose.Types.ObjectId;
  matchId: mongoose.Types.ObjectId;
  lobbyId: mongoose.Types.ObjectId;
  slotNumber: number;
  status: SlotStatus;
  registrationId?: mongoose.Types.ObjectId;
  reservedUntil?: Date;
  blockReason?: string;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const slotSchema = new Schema<ISlot>(
  {
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament', required: true },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match', required: true },
    lobbyId: { type: Schema.Types.ObjectId, ref: 'Lobby', required: true },
    slotNumber: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ['available', 'reserved', 'booked', 'checked_in', 'released', 'blocked'],
      default: 'available',
    },
    registrationId: { type: Schema.Types.ObjectId, ref: 'Registration' },
    reservedUntil: { type: Date },
    blockReason: { type: String },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

slotSchema.index({ matchId: 1, lobbyId: 1, slotNumber: 1 }, { unique: true });
slotSchema.index({ matchId: 1, status: 1 });
slotSchema.index(
  { matchId: 1, registrationId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      registrationId: { $exists: true, $type: 'objectId' },
    },
  }
);

export const Slot = mongoose.model<ISlot>('Slot', slotSchema);
