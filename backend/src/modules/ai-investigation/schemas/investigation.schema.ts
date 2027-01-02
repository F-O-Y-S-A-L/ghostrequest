import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type IssueInvestigationDocument = HydratedDocument<IssueInvestigation>;

export const INVESTIGATION_STATUSES = [
  'processing',
  'completed',
  'failed',
] as const;
export type InvestigationStatus = (typeof INVESTIGATION_STATUSES)[number];

export type AiConfidenceLevel = 'low' | 'medium' | 'high';
export type AiRiskLevel = 'low' | 'medium' | 'high';
export type FixVerificationVerdict =
  | 'improved'
  | 'persisting'
  | 'regressed'
  | 'insufficient_data';

export interface InvestigationErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
}

export interface RootCauseHypothesis {
  title: string;
  explanation: string;
  whyItHappened: string;
  whereItHappened: string;
  confidence: AiConfidenceLevel;
  supportingEvidence: string[];
  uncertainties: string[];
}

export interface CodeContextFrame {
  file: string;
  line: number | null;
  column: number | null;
  fn: string | null;
  observation: string;
}

export interface CodeContextAnalysis {
  available: boolean;
  summary: string;
  frames: CodeContextFrame[];
  suspiciousPatterns: string[];
}

export interface SuggestedFix {
  title: string;
  description: string;
  rationale: string;
  codeExample: string | null;
  language: string | null;
  riskLevel: AiRiskLevel;
}

export interface InvestigationImpact {
  technical: string;
  business: string;
}

export interface InvestigationResult {
  executiveSummary: string;
  whatHappened: string;
  errorExplanation: string;
  stackTraceExplanation: string;
  confirmedFacts: string[];
  rootCauseHypotheses: RootCauseHypothesis[];
  affectedServices: string[];
  affectedEndpoints: string[];
  affectedDependencies: string[];
  codeContextAnalysis: CodeContextAnalysis;
  suggestedFixes: SuggestedFix[];
  impact: InvestigationImpact;
  verificationSteps: string[];
  missingEvidence: string[];
}

export interface InvestigationTimelineEvent {
  timestamp: string;
  kind: 'error' | 'trace' | 'log' | 'db' | 'external' | 'deployment';
  label: string;
  detail: string;
  traceId?: string;
  errorGroupId?: string;
  contributing: boolean;
}

export interface RelatedIssueSummary {
  issueId: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  similarityScore: number;
  resolutionNote: string | null;
  matchReasons: string[];
}

export interface InvestigationEvidenceStats {
  tracesIncluded: number;
  spansIncluded: number;
  logsIncluded: number;
  errorGroupsIncluded: number;
  charsUsed: number;
  redactedCount: number;
  codeContextAvailable: boolean;
}

export interface FixVerificationMetrics {
  windowStart: string;
  windowEnd: string;
  traceCount: number;
  errorTraceCount: number;
  errorOccurrenceCount: number;
  errorRatePercent: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface FixVerificationResult {
  checkedAt: string;
  referenceTimestamp: string;
  windowMinutes: number;
  verdict: FixVerificationVerdict;
  summary: string;
  evidenceSufficient: boolean;
  before: FixVerificationMetrics;
  after: FixVerificationMetrics;
  errorFrequencyChangePercent: number | null;
  latencyChangePercent: number | null;
}

@Schema({
  timestamps: true,
  collection: 'issue_investigations',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.issueId = String(ret.issueId);
      if (ret.requestedByUserId) ret.requestedByUserId = String(ret.requestedByUserId);
      if (ret.cachedFromInvestigationId) {
        ret.cachedFromInvestigationId = String(ret.cachedFromInvestigationId);
      }
      delete ret._id;
      delete ret.lockOwner;
      delete ret.lockExpiresAt;
      return ret;
    },
  },
})
export class IssueInvestigation {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Issue', required: true })
  issueId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  requestedByUserId!: Types.ObjectId | null;

  @Prop({ required: true, trim: true, maxlength: 128 })
  evidenceHash!: string;

  @Prop({
    type: String,
    enum: INVESTIGATION_STATUSES,
    required: true,
    default: 'processing',
  })
  status!: InvestigationStatus;

  @Prop({ required: true, trim: true, maxlength: 64 })
  provider!: string;

  @Prop({ required: true, trim: true, maxlength: 128 })
  model!: string;

  @Prop({ required: true, trim: true, maxlength: 32 })
  promptVersion!: string;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  inputTokensEstimate!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  outputTokensEstimate!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  totalDurationMs!: number;

  @Prop({ type: Number, required: true, min: 0, default: 1 })
  attemptCount!: number;

  @Prop({ type: Types.ObjectId, ref: 'IssueInvestigation', default: null })
  cachedFromInvestigationId!: Types.ObjectId | null;

  @Prop({ type: Boolean, default: false })
  isStale!: boolean;

  @Prop({ type: String, default: null })
  lockOwner!: string | null;

  @Prop({ type: Date, default: null })
  lockExpiresAt!: Date | null;

  @Prop({ type: Date, default: null })
  completedAt!: Date | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  error!: InvestigationErrorInfo | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  result!: InvestigationResult | null;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  timeline!: InvestigationTimelineEvent[];

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  relatedIssues!: RelatedIssueSummary[];

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  evidenceStats!: InvestigationEvidenceStats;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  lastFixVerification!: FixVerificationResult | null;

  @Prop({ type: Date, required: true })
  issueLastSeenSnapshot!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const IssueInvestigationSchema =
  SchemaFactory.createForClass(IssueInvestigation);

IssueInvestigationSchema.index({ projectId: 1, issueId: 1, createdAt: -1 });
IssueInvestigationSchema.index({
  projectId: 1,
  issueId: 1,
  evidenceHash: 1,
  status: 1,
});
IssueInvestigationSchema.index({ issueId: 1, lockExpiresAt: 1 });
