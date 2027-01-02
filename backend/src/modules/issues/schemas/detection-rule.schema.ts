import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type DetectionRuleDocument = HydratedDocument<DetectionRule>;

export const DETECTION_RULE_TYPES = [
  'error_classification',
  'error_spike',
  'latency_anomaly',
  'error_rate_anomaly',
  'volume_anomaly',
  'db_degradation',
  'regression',
  'smart_warning',
] as const;
export type DetectionRuleType = (typeof DETECTION_RULE_TYPES)[number];

export interface DetectionThresholds {
  errorRatePercent?: number;
  errorRateMultiplier?: number;
  latencyThresholdMs?: number;
  latencyMultiplier?: number;
  volumeChangePercent?: number;
  spikeMultiplier?: number;
  minSampleCount?: number;
  minErrorCount?: number;
  externalApiFailureCount?: number;
  slowRequestCount?: number;
  warningThresholdRatio?: number;
  dbPoolUtilizationRatio?: number;
}

@Schema({
  timestamps: true,
  collection: 'detection_rules',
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
export class DetectionRule {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 140 })
  name!: string;

  @Prop({ type: String, trim: true, maxlength: 400, default: '' })
  description!: string;

  @Prop({ type: String, enum: DETECTION_RULE_TYPES, required: true })
  ruleType!: DetectionRuleType;

  @Prop({ type: Boolean, default: true })
  enabled!: boolean;

  @Prop({ type: String, trim: true, lowercase: true, maxlength: 64, default: null })
  environment!: string | null;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  serviceName!: string | null;

  @Prop({ type: Number, required: true, min: 1, max: 1440, default: 15 })
  evaluationWindowMinutes!: number;

  @Prop({ type: Number, required: true, min: 15, max: 10080, default: 360 })
  baselineWindowMinutes!: number;

  @Prop({ type: Number, required: true, min: 1, max: 1440, default: 5 })
  evaluationIntervalMinutes!: number;

  @Prop({ type: Number, required: true, min: 0, max: 1440, default: 30 })
  cooldownMinutes!: number;

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  thresholds!: DetectionThresholds;

  @Prop({ type: Date, default: null })
  lastEvaluatedAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastTriggeredAt!: Date | null;

  @Prop({ type: String, default: null, maxlength: 128 })
  lockOwner!: string | null;

  @Prop({ type: Date, default: null })
  lockExpiresAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const DetectionRuleSchema = SchemaFactory.createForClass(DetectionRule);
DetectionRuleSchema.index({ projectId: 1, enabled: 1, ruleType: 1 });
DetectionRuleSchema.index({ projectId: 1, lockExpiresAt: 1 });
DetectionRuleSchema.index({ projectId: 1, ruleType: 1, name: 1 });
