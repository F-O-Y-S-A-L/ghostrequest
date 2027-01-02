import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type IssueDocument = HydratedDocument<Issue>;

export const ISSUE_TYPES = [
  'error',
  'anomaly',
  'spike',
  'regression',
  'warning',
] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];

export const ISSUE_CATEGORIES = [
  'application_error',
  'database_error',
  'network_error',
  'authentication_error',
  'performance_issue',
  'configuration_error',
  'external_api_error',
  'unknown',
] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const ISSUE_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

export const ISSUE_STATUSES = [
  'open',
  'investigating',
  'resolved',
  'ignored',
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export type ConfidenceLevel = 'low' | 'medium' | 'high';

export interface IssueTelemetryRef {
  kind: 'trace' | 'span' | 'error_group' | 'log';
  id: string;
  label: string;
  timestamp: string;
}

export interface IssueEvidence {
  reason: string;
  detectionTime: string;
  windowMinutes: number;
  baselineWindowMinutes: number | null;
  currentValue: number | null;
  baselineValue: number | null;
  changePercent: number | null;
  unit: string | null;
  confidence: ConfidenceLevel;
  sampleCount: number;
  baselineSampleCount: number | null;
  affectedEndpoint: string | null;
  affectedService: string | null;
  relevantTelemetry: IssueTelemetryRef[];
}

export interface IssueDeploymentCorrelation {
  deploymentId: string;
  version: string | null;
  deployedAt: string | null;
  evidence: string;
  confidence: ConfidenceLevel;
}

export interface IssueStatusHistoryEntry {
  fromStatus: IssueStatus | null;
  toStatus: IssueStatus;
  reason: string;
  changedAt: Date;
  actorId: string | null;
}

export interface IssuePriorityFactors {
  frequencyScore: number;
  serviceImpactScore: number;
  userFacingScore: number;
  degradationScore: number;
  durationScore: number;
  historicalScore: number;
  totalScore: number;
}

@Schema({
  timestamps: true,
  collection: 'issues',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      if (ret.ruleId) ret.ruleId = String(ret.ruleId);
      delete ret._id;
      return ret;
    },
  },
})
export class Issue {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 128 })
  fingerprint!: string;

  @Prop({ type: String, enum: ISSUE_TYPES, required: true })
  issueType!: IssueType;

  @Prop({ type: String, enum: ISSUE_CATEGORIES, required: true, default: 'unknown' })
  category!: IssueCategory;

  @Prop({ type: String, enum: ISSUE_SEVERITIES, required: true, default: 'medium' })
  severity!: IssueSeverity;

  @Prop({ type: Number, required: true, min: 0, max: 100, default: 0 })
  priorityScore!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  priorityFactors!: IssuePriorityFactors | null;

  @Prop({ type: String, enum: ISSUE_STATUSES, required: true, default: 'open' })
  status!: IssueStatus;

  @Prop({ required: true, trim: true, maxlength: 240 })
  title!: string;

  @Prop({ required: true, trim: true, maxlength: 1024 })
  summary!: string;

  @Prop({ required: true, trim: true, lowercase: true, maxlength: 64 })
  environment!: string;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  serviceName!: string | null;

  @Prop({ type: String, trim: true, maxlength: 256, default: null })
  endpoint!: string | null;

  @Prop({ type: [String], default: [] })
  affectedServices!: string[];

  @Prop({ type: [String], default: [] })
  affectedEnvironments!: string[];

  @Prop({ type: Number, required: true, min: 1, default: 1 })
  occurrenceCount!: number;

  @Prop({ type: Date, required: true })
  firstSeenAt!: Date;

  @Prop({ type: Date, required: true })
  lastSeenAt!: Date;

  @Prop({ type: Date, required: true })
  lastEvaluatedAt!: Date;

  @Prop({ type: Date, default: null })
  resolvedAt!: Date | null;

  @Prop({ type: Date, default: null })
  reopenedAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastAlertedAt!: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'DetectionRule', default: null })
  ruleId!: Types.ObjectId | null;

  @Prop({ type: [String], default: [] })
  linkedErrorGroupIds!: string[];

  @Prop({ type: [String], default: [] })
  sampleTraceIds!: string[];

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  deploymentCorrelation!: IssueDeploymentCorrelation | null;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  evidence!: IssueEvidence;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  statusHistory!: IssueStatusHistoryEntry[];

  createdAt!: Date;
  updatedAt!: Date;
}

export const IssueSchema = SchemaFactory.createForClass(Issue);
// Idempotent deduplication per project.
IssueSchema.index({ projectId: 1, fingerprint: 1 }, { unique: true });
IssueSchema.index({ projectId: 1, status: 1, severity: 1, lastSeenAt: -1 });
IssueSchema.index({ projectId: 1, category: 1, lastSeenAt: -1 });
IssueSchema.index({ projectId: 1, issueType: 1, lastSeenAt: -1 });
IssueSchema.index({ projectId: 1, environment: 1, serviceName: 1, lastSeenAt: -1 });
IssueSchema.index({ projectId: 1, priorityScore: -1, lastSeenAt: -1 });
