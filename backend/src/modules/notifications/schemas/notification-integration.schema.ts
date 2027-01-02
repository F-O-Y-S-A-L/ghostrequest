import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type NotificationIntegrationDocument = HydratedDocument<NotificationIntegration>;

export const INTEGRATION_CHANNELS = ['email', 'slack', 'discord', 'webhook'] as const;
export type IntegrationChannel = (typeof INTEGRATION_CHANNELS)[number];

export const INTEGRATION_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type IntegrationPriority = (typeof INTEGRATION_PRIORITIES)[number];

@Schema({
  timestamps: true,
  collection: 'notification_integrations',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      delete ret._id;
      // Never leak encrypted secrets or webhook credentials in serialized output.
      delete ret.encryptedTarget;
      delete ret.encryptedSecret;
      return ret;
    },
  },
})
export class NotificationIntegration {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  name!: string;

  @Prop({ type: String, enum: INTEGRATION_CHANNELS, required: true })
  channel!: IntegrationChannel;

  @Prop({ type: Boolean, required: true, default: true })
  enabled!: boolean;

  @Prop({ type: String, enum: INTEGRATION_PRIORITIES, required: true, default: 'low' })
  minPriority!: IntegrationPriority;

  @Prop({ type: String, default: null, trim: true, maxlength: 64 })
  environment!: string | null;

  /** Masked human-safe display target (e.g. hooks.slack.com/••••/xy12). */
  @Prop({ required: true, trim: true, maxlength: 200 })
  targetSummary!: string;

  /** AES-256-GCM encrypted webhook URL or email recipient. Never returned by API. */
  @Prop({ required: true })
  encryptedTarget!: string;

  /** Optional AES-256-GCM encrypted HMAC signing secret for generic webhooks. */
  @Prop({ type: String, default: null })
  encryptedSecret!: string | null;

  @Prop({ type: Boolean, required: true, default: false })
  hasSecret!: boolean;

  @Prop({ type: Date, default: null })
  lastSuccessAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastFailureAt!: Date | null;

  @Prop({ type: String, default: null, maxlength: 500 })
  lastError!: string | null;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  consecutiveFailures!: number;

  @Prop({ type: Date, default: null })
  lastTestedAt!: Date | null;

  @Prop({ type: String, enum: ['ok', 'failed', 'skipped', null], default: null })
  lastTestStatus!: 'ok' | 'failed' | 'skipped' | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const NotificationIntegrationSchema = SchemaFactory.createForClass(NotificationIntegration);
NotificationIntegrationSchema.index({ projectId: 1, enabled: 1, channel: 1 });
NotificationIntegrationSchema.index({ ownerId: 1, createdAt: -1 });
