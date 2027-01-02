import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import type { AlertSeverity } from '../../notifications/schemas/notification.schema.js';

export type AlertRuleDocument = HydratedDocument<AlertRule>;
export type AlertConditionType =
  | 'error_rate'
  | 'error_count'
  | 'p95_latency'
  | 'request_volume'
  | 'issue_severity'
  | 'dependency_failure'
  | 'service_failure'
  | 'new_error_group'
  | 'resolved_error_reappeared';

export type AlertPriorityLevel = 'low' | 'medium' | 'high' | 'critical';

@Schema({
  timestamps: true,
  collection: 'alert_rules',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      delete ret._id;
      return ret;
    },
  },
})
export class AlertRule {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 140 })
  name!: string;

  @Prop({ type: String, default: null, trim: true, maxlength: 400 })
  description!: string | null;

  @Prop({
    type: String,
    enum: [
      'error_rate',
      'error_count',
      'p95_latency',
      'request_volume',
      'issue_severity',
      'dependency_failure',
      'service_failure',
      'new_error_group',
      'resolved_error_reappeared',
    ],
    required: true,
  })
  conditionType!: AlertConditionType;

  @Prop({ type: Number, required: true, min: 0 })
  threshold!: number;

  @Prop({ type: Number, required: true, min: 1, max: 100000, default: 1 })
  minOccurrences!: number;

  @Prop({ type: Number, required: true, min: 1, max: 1440, default: 15 })
  evaluationWindowMinutes!: number;

  @Prop({ type: Number, required: true, min: 0, max: 10080, default: 30 })
  cooldownMinutes!: number;

  @Prop({ type: String, default: null, trim: true, maxlength: 64 })
  environment!: string | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  serviceName!: string | null;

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
  priority!: AlertPriorityLevel | null;

  @Prop({ type: Boolean, required: true, default: false })
  escalationEnabled!: boolean;

  @Prop({ type: Number, required: true, min: 1, max: 1440, default: 15 })
  escalationAfterMinutes!: number;

  @Prop({ type: String, default: null, trim: true, maxlength: 240 })
  escalationPolicy!: string | null;

  @Prop({ type: Boolean, required: true, default: true })
  enabled!: boolean;

  @Prop({ type: Date, default: null })
  lastEvaluatedAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastTriggeredAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const AlertRuleSchema = SchemaFactory.createForClass(AlertRule);
AlertRuleSchema.index({ projectId: 1, enabled: 1 });
AlertRuleSchema.index({ ownerId: 1, createdAt: -1 });

