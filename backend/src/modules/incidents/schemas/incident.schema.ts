import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type IncidentDocument = HydratedDocument<Incident>;

export const INCIDENT_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export const INCIDENT_STATUSES = [
  'investigating',
  'identified',
  'monitoring',
  'resolved',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export interface IncidentTimelineEntry {
  id: string;
  type:
    | 'created'
    | 'alert_triggered'
    | 'alert_acknowledged'
    | 'status_changed'
    | 'severity_changed'
    | 'assigned'
    | 'note_added'
    | 'link_added'
    | 'resolved'
    | 'reopened';
  message: string;
  actorId: string | null;
  actorLabel?: string | null;
  metadata?: Record<string, unknown>;
  at: string;
}

export interface IncidentNote {
  id: string;
  authorId: string;
  authorEmail: string | null;
  content: string;
  createdAt: string;
}

@Schema({
  timestamps: true,
  collection: 'incidents',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      if (Array.isArray(ret.alertEventIds)) ret.alertEventIds = ret.alertEventIds.map(String);
      if (Array.isArray(ret.issueIds)) ret.issueIds = ret.issueIds.map(String);
      if (Array.isArray(ret.releaseIds)) ret.releaseIds = ret.releaseIds.map(String);
      delete ret._id;
      return ret;
    },
  },
})
export class Incident {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 200 })
  title!: string;

  @Prop({ type: String, default: '', trim: true, maxlength: 2000 })
  summary!: string;

  @Prop({ type: String, enum: INCIDENT_SEVERITIES, required: true, default: 'high' })
  severity!: IncidentSeverity;

  @Prop({ type: String, enum: INCIDENT_STATUSES, required: true, default: 'investigating' })
  status!: IncidentStatus;

  @Prop({ type: String, default: 'production', trim: true, lowercase: true, maxlength: 64 })
  environment!: string;

  @Prop({ type: [String], default: [] })
  affectedServices!: string[];

  @Prop({ type: String, default: null, trim: true, maxlength: 180 })
  assigneeEmail!: string | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  assigneeName!: string | null;

  @Prop({ type: String, default: null, maxlength: 120 })
  createdBy!: string | null;

  @Prop({ type: [Types.ObjectId], default: [] })
  alertEventIds!: Types.ObjectId[];

  @Prop({ type: [Types.ObjectId], default: [] })
  issueIds!: Types.ObjectId[];

  @Prop({ type: [String], default: [] })
  traceIds!: string[];

  @Prop({ type: [Types.ObjectId], default: [] })
  releaseIds!: Types.ObjectId[];

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  deploymentVersion!: string | null;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  investigationNotes!: IncidentNote[];

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  timeline!: IncidentTimelineEntry[];

  @Prop({ type: Date, required: true })
  startedAt!: Date;

  @Prop({ type: Date, default: null })
  resolvedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const IncidentSchema = SchemaFactory.createForClass(Incident);
IncidentSchema.index({ projectId: 1, status: 1, severity: 1, startedAt: -1 });
IncidentSchema.index({ projectId: 1, environment: 1, startedAt: -1 });
IncidentSchema.index({ projectId: 1, deploymentVersion: 1 });
IncidentSchema.index({ ownerId: 1, startedAt: -1 });
