import mongoose, { Document, Schema } from 'mongoose';

export interface IAnnouncement extends Document {
  _id: mongoose.Types.ObjectId;
  title: string;
  body: string;
  scope: 'global' | 'tournament' | 'match';
  tournamentId?: mongoose.Types.ObjectId;
  matchId?: mongoose.Types.ObjectId;
  priority: 'normal' | 'important' | 'urgent';
  isPinned: boolean;
  isPublished: boolean;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const announcementSchema = new Schema<IAnnouncement>(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true },
    scope: { type: String, enum: ['global', 'tournament', 'match'], default: 'global' },
    tournamentId: { type: Schema.Types.ObjectId, ref: 'Tournament' },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match' },
    priority: { type: String, enum: ['normal', 'important', 'urgent'], default: 'normal' },
    isPinned: { type: Boolean, default: false },
    isPublished: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

announcementSchema.index({ scope: 1, isPublished: 1, createdAt: -1 });

export const Announcement = mongoose.model<IAnnouncement>('Announcement', announcementSchema);
