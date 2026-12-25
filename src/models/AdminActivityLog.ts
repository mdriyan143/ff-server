import mongoose, { Document, Schema } from 'mongoose';

export interface IAdminActivityLog extends Document {
  _id: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string;
  reason?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  createdAt: Date;
}

const adminActivityLogSchema = new Schema<IAdminActivityLog>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    actorRole: { type: String, required: true },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: String },
    reason: { type: String },
    details: { type: Schema.Types.Mixed },
    ipAddress: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

adminActivityLogSchema.index({ actorId: 1, createdAt: -1 });
adminActivityLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });

export const AdminActivityLog = mongoose.model<IAdminActivityLog>(
  'AdminActivityLog',
  adminActivityLogSchema
);
