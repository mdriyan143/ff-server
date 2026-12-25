import mongoose from 'mongoose';
import { Notification, INotification } from '../models/Notification';
import { emitToUser } from './socketService';

export async function createNotification(params: {
  userId: string;
  type: INotification['type'];
  title: string;
  message: string;
  link?: string;
  metadata?: Record<string, unknown>;
}): Promise<INotification> {
  const notification = await Notification.create({
    userId: new mongoose.Types.ObjectId(params.userId),
    type: params.type,
    title: params.title,
    message: params.message,
    link: params.link,
    metadata: params.metadata,
  });

  emitToUser(params.userId, 'notification:new', {
    _id: notification._id,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    link: notification.link,
    isRead: notification.isRead,
    createdAt: notification.createdAt,
  });

  return notification;
}

export async function notifyManyUsers(
  userIds: string[],
  payload: Omit<Parameters<typeof createNotification>[0], 'userId'>
): Promise<void> {
  const uniqueIds = Array.from(new Set(userIds));
  await Promise.all(
    uniqueIds.map((userId) =>
      createNotification({
        userId,
        ...payload,
      })
    )
  );
}
