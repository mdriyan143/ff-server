import mongoose, { Document, Schema } from 'mongoose';

export interface IPlatformSetting extends Document {
  _id: mongoose.Types.ObjectId;
  key: string;
  value: unknown;
  category: 'general' | 'payment' | 'referral' | 'maintenance' | 'faq';
  updatedBy?: mongoose.Types.ObjectId;
  updatedAt: Date;
}

const platformSettingSchema = new Schema<IPlatformSetting>(
  {
    key: { type: String, required: true, unique: true, trim: true },
    value: { type: Schema.Types.Mixed, required: true },
    category: {
      type: String,
      enum: ['general', 'payment', 'referral', 'maintenance', 'faq'],
      default: 'general',
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const PlatformSetting = mongoose.model<IPlatformSetting>(
  'PlatformSetting',
  platformSettingSchema
);
