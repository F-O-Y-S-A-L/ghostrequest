import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type SecurityFindingDocument = HydratedDocument<SecurityFinding>;
export const SECURITY_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type SecuritySeverity = (typeof SECURITY_SEVERITIES)[number];

export const SECURITY_STATUSES = ['open', 'investigating', 'resolved', 'ignored'] as const;
export type SecurityStatus = (typeof SECURITY_STATUSES)[number];

export const SECURITY_CATEGORIES = [
  'auth_failure_spike',
  'repeated_failed_login',
  'rate_limit_excess',
  'abnormal_volume',
  'sensitive_data_exposure',
  'unusual_request_pattern',
] as const;
export type SecurityCategory = (typeof SECURITY_CATEGORIES)[number];

@Schema({
  timestamps: true,
  collection: 'security_findings',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      delete ret._id;
      return ret;
    },
  },
})
export class SecurityFinding {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 180 })
  fingerprint!: string;

  @Prop({ type: String, enum: SECURITY_CATEGORIES, required: true })
  category!: SecurityCategory;

  @Prop({ type: String, enum: SECURITY_SEVERITIES, required: true })
  severity!: SecuritySeverity;

  @Prop({ type: String, enum: SECURITY_STATUSES, default: 'open' })
  status!: SecurityStatus;

  @Prop({ required: true, trim: true, maxlength: 200 })
  title!: string;

  @Prop({ required: true, trim: true, maxlength: 1000 })
  description!: string;

  @Prop({ type: [String], default: [] })
  affectedServices!: string[];

  @Prop({ type: Number, default: 1, min: 1 })
  occurrenceCount!: number;

  @Prop({ type: Date, required: true })
  firstDetectedAt!: Date;

  @Prop({ type: Date, required: true })
  lastDetectedAt!: Date;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  evidence!: Record<string, unknown> | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const SecurityFindingSchema = SchemaFactory.createForClass(SecurityFinding);
SecurityFindingSchema.index({ projectId: 1, fingerprint: 1 }, { unique: true });
SecurityFindingSchema.index({ projectId: 1, status: 1, lastDetectedAt: -1 });
