import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type NotificationDocument = HydratedDocument<Notification>;
export type NotificationChannel = 'in_app' | 'email' | 'slack' | 'discord' | 'webhook';
export type NotificationStatus = 'pending' | 'sent' | 'failed' | 'skipped';
export type AlertSeverity = 'info' | 'warning' | 'critical';

@Schema({
  timestamps: true,
  collection: 'notifications',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      if (ret.alertEventId) {
        ret.alertEventId = String(ret.alertEventId);
      }
      if (ret.integrationId) {
        ret.integrationId = String(ret.integrationId);
      }
      delete ret._id;
      return ret;
    },
  },
})
export class Notification {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'AlertEvent', required: true })
  alertEventId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'NotificationIntegration', default: null })
  integrationId!: Types.ObjectId | null;

  @Prop({
    type: String,
    enum: ['in_app', 'email', 'slack', 'discord', 'webhook'],
    required: true,
  })
  channel!: NotificationChannel;

  @Prop({ required: true, trim: true, maxlength: 254 })
  recipient!: string;

  @Prop({
    type: String,
    enum: ['info', 'warning', 'critical'],
    required: true,
    default: 'warning',
  })
  severity!: AlertSeverity;

  @Prop({
    type: String,
    enum: ['low', 'medium', 'high', 'critical'],
    default: null,
  })
  priority!: 'low' | 'medium' | 'high' | 'critical' | null;

  @Prop({ required: true, trim: true, maxlength: 240 })
  title!: string;

  @Prop({ required: true, trim: true, maxlength: 2048 })
  message!: string;

  @Prop({
    type: String,
    enum: ['pending', 'sent', 'failed', 'skipped'],
    required: true,
    default: 'pending',
  })
  status!: NotificationStatus;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  attempts!: number;

  @Prop({ type: Number, required: true, min: 1, default: 3 })
  maxAttempts!: number;

  @Prop({ type: String, default: null, maxlength: 1024 })
  lastError!: string | null;

  @Prop({ type: Number, default: null })
  responseStatus!: number | null;

  @Prop({ type: String, default: null, maxlength: 160 })
  idempotencyKey!: string | null;

  @Prop({ type: Date, default: null })
  readAt!: Date | null;

  @Prop({ type: Date, default: null })
  sentAt!: Date | null;

  @Prop({ type: Date, default: null })
  nextRetryAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);
NotificationSchema.index(
  { alertEventId: 1, channel: 1, recipient: 1 },
  { unique: true },
);
NotificationSchema.index({ ownerId: 1, channel: 1, readAt: 1, createdAt: -1 });
NotificationSchema.index({ projectId: 1, createdAt: -1 });
NotificationSchema.index({ status: 1, nextRetryAt: 1 });
NotificationSchema.index({ integrationId: 1, createdAt: -1 });
