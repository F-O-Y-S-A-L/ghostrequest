import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import type { AlertSeverity } from '../../notifications/schemas/notification.schema.js';
import type { AlertConditionType, AlertPriorityLevel } from './alert-rule.schema.js';

export type AlertEventDocument = HydratedDocument<AlertEvent>;
export type AlertEventStatus = 'active' | 'acknowledged' | 'resolved' | 'silenced';

export interface AlertAuditEntry {
  action:
    | 'triggered'
    | 'deduplicated'
    | 'reopened'
    | 'acknowledged'
    | 'resolved'
    | 'silenced'
    | 'escalated'
    | 'linked_incident';
  actorId: string | null;
  note: string;
  at: string;
}

@Schema({
  timestamps: true,
  collection: 'alert_events',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      if (ret.ruleId) ret.ruleId = String(ret.ruleId);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      if (ret.issueId) ret.issueId = String(ret.issueId);
      if (ret.incidentId) ret.incidentId = String(ret.incidentId);
      delete ret._id;
      return ret;
    },
  },
})
export class AlertEvent {
  @Prop({ type: Types.ObjectId, ref: 'AlertRule', default: null })
  ruleId!: Types.ObjectId | null;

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

  @Prop({ type: String, enum: ['rule', 'issue', 'dependency'], default: 'rule' })
  source!: 'rule' | 'issue' | 'dependency';

  @Prop({
    type: String,
    enum: ['active', 'acknowledged', 'resolved', 'silenced'],
    required: true,
    default: 'active',
  })
  status!: AlertEventStatus;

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

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  serviceName!: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Issue', default: null })
  issueId!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'Incident', default: null })
  incidentId!: Types.ObjectId | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  dedupKey!: string | null;

  @Prop({ type: Number, required: true, min: 1, default: 1 })
  occurrenceCount!: number;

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
    default: 'medium',
  })
  priority!: AlertPriorityLevel;

  @Prop({ type: Date, required: true })
  triggeredAt!: Date;

  @Prop({ type: Date, default: null })
  lastTriggeredAt!: Date | null;

  @Prop({ type: Date, default: null })
  acknowledgedAt!: Date | null;

  @Prop({ type: String, default: null, maxlength: 120 })
  acknowledgedBy!: string | null;

  @Prop({ type: Date, default: null })
  resolvedAt!: Date | null;

  @Prop({ type: String, default: null, maxlength: 120 })
  resolvedBy!: string | null;

  @Prop({ type: Date, default: null })
  silencedUntil!: Date | null;

  @Prop({ type: String, default: null, maxlength: 120 })
  silencedBy!: string | null;

  @Prop({ type: Boolean, default: false })
  escalationEnabled!: boolean;

  @Prop({ type: Number, default: 15, min: 1, max: 1440 })
  escalationAfterMinutes!: number;

  @Prop({ type: String, default: null, maxlength: 240 })
  escalationPolicy!: string | null;

  @Prop({ type: Number, default: 0, min: 0 })
  escalationLevel!: number;

  @Prop({ type: Date, default: null })
  escalatedAt!: Date | null;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  auditTrail!: AlertAuditEntry[];

  createdAt!: Date;
  updatedAt!: Date;
}

export const AlertEventSchema = SchemaFactory.createForClass(AlertEvent);
AlertEventSchema.index({ projectId: 1, triggeredAt: -1 });
AlertEventSchema.index({ projectId: 1, status: 1, priority: 1, triggeredAt: -1 });
AlertEventSchema.index({ projectId: 1, dedupKey: 1, status: 1 });
AlertEventSchema.index({ status: 1, escalationEnabled: 1, priority: 1, triggeredAt: 1 });
AlertEventSchema.index({ ruleId: 1, triggeredAt: -1 });
AlertEventSchema.index({ ownerId: 1, triggeredAt: -1 });

