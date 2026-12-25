import mongoose from 'mongoose';
import { AdminActivityLog } from '../models/AdminActivityLog';

export async function recordAdminAction(params: {
  actorId: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string;
  reason?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): Promise<void> {
  await AdminActivityLog.create({
    actorId: new mongoose.Types.ObjectId(params.actorId),
    actorRole: params.actorRole,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    reason: params.reason,
    details: params.details,
    ipAddress: params.ipAddress,
  });
}
