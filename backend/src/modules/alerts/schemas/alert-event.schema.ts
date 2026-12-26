import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import type { AlertSeverity } from '../../notifications/schemas/notification.schema.js';
import type { AlertConditionType } from './alert-rule.schema.js';

export type AlertEventDocument = HydratedDocument<AlertEvent>;

@Schema({
  timestamps: true,
  collection: 'alert_events',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.ruleId = String(ret.ruleId);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      delete ret._id;
      return ret;
    },
  },
})
export class AlertEvent {
  @Prop({ type: Types.ObjectId, ref: 'AlertRule', required: true })
  ruleId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  @Prop({
    type: String,
    enum: [
      'error_rate',
      'error_count',
      'p95_latency',
      'new_error_group',
      'resolved_error_reappeared',
    ],
    required: true,
  })
  conditionType!: AlertConditionType;

  @Prop({ required: true, trim: true, maxlength: 240 })
  title!: string;

  @Prop({ required: true, trim: true, maxlength: 2048 })
  message!: string;

  @Prop({ type: Number, required: true, min: 0 })
  observedValue!: number;

  @Prop({ type: Number, required: true, min: 0 })
  threshold!: number;

  @Prop({ type: String, default: null, trim: true, maxlength: 64 })
  environment!: string | null;

  @Prop({
    type: String,
    enum: ['info', 'warning', 'critical'],
    required: true,
    default: 'warning',
  })
  severity!: AlertSeverity;

  @Prop({ type: Date, required: true })
  triggeredAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const AlertEventSchema = SchemaFactory.createForClass(AlertEvent);
AlertEventSchema.index({ projectId: 1, triggeredAt: -1 });
AlertEventSchema.index({ ruleId: 1, triggeredAt: -1 });
AlertEventSchema.index({ ownerId: 1, triggeredAt: -1 });
