import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import type { AlertSeverity } from './notification.schema.js';

export type NotificationPreferenceDocument =
  HydratedDocument<NotificationPreference>;

@Schema({
  timestamps: true,
  collection: 'notification_preferences',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.userId = String(ret.userId);
      delete ret._id;
      return ret;
    },
  },
})
export class NotificationPreference {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true })
  userId!: Types.ObjectId;

  @Prop({ type: Boolean, required: true, default: true })
  inAppEnabled!: boolean;

  @Prop({ type: Boolean, required: true, default: false })
  emailEnabled!: boolean;

  @Prop({ type: String, default: null, trim: true, lowercase: true, maxlength: 254 })
  emailAddress!: string | null;

  @Prop({
    type: String,
    enum: ['info', 'warning', 'critical'],
    required: true,
    default: 'info',
  })
  minSeverity!: AlertSeverity;

  createdAt!: Date;
  updatedAt!: Date;
}

export const NotificationPreferenceSchema = SchemaFactory.createForClass(
  NotificationPreference,
);
