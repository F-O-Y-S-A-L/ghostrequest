import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type SyntheticCheckDocument = HydratedDocument<SyntheticCheck>;
export const SYNTHETIC_METHODS = ['GET', 'HEAD', 'POST'] as const;
export type SyntheticMethod = (typeof SYNTHETIC_METHODS)[number];
export type SyntheticStatus = 'up' | 'down' | 'insufficient_data';

@Schema({
  timestamps: true,
  collection: 'synthetic_checks',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      delete ret._id;
      delete ret.headersEncrypted;
      delete ret.runningLockOwner;
      return ret;
    },
  },
})
export class SyntheticCheck {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  name!: string;

  @Prop({ required: true, trim: true, maxlength: 2048 })
  url!: string;

  @Prop({ type: String, enum: SYNTHETIC_METHODS, default: 'GET' })
  method!: SyntheticMethod;

  @Prop({ type: Number, default: 200, min: 100, max: 599 })
  expectedStatus!: number;

  @Prop({ type: Number, default: 300, min: 60, max: 86400 })
  intervalSeconds!: number;

  @Prop({ type: Number, default: 10000, min: 1000, max: 30000 })
  timeoutMs!: number;

  @Prop({ type: String, default: null, select: false })
  headersEncrypted!: string | null;

  @Prop({ type: [String], default: [] })
  headerNames!: string[];

  @Prop({ type: String, default: '', maxlength: 120 })
  serviceName!: string;

  @Prop({ type: Boolean, default: true })
  enabled!: boolean;

  @Prop({ type: String, enum: ['up', 'down', 'insufficient_data'], default: 'insufficient_data' })
  currentStatus!: SyntheticStatus;

  @Prop({ type: Date, default: null })
  lastCheckedAt!: Date | null;

  @Prop({ type: Number, default: null })
  lastLatencyMs!: number | null;

  @Prop({ type: Number, default: null })
  lastStatusCode!: number | null;

  @Prop({ type: String, default: null, maxlength: 500 })
  lastError!: string | null;

  @Prop({ type: Date, default: null })
  nextRunAt!: Date | null;

  @Prop({ type: Date, default: null })
  runningLockUntil!: Date | null;

  @Prop({ type: String, default: null, select: false })
  runningLockOwner!: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Incident', default: null })
  activeIncidentId!: Types.ObjectId | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const SyntheticCheckSchema = SchemaFactory.createForClass(SyntheticCheck);
SyntheticCheckSchema.index({ projectId: 1, createdAt: -1 });
SyntheticCheckSchema.index({ enabled: 1, nextRunAt: 1, runningLockUntil: 1 });
