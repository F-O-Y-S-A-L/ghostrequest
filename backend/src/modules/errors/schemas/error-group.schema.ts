import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ErrorGroupDocument = HydratedDocument<ErrorGroup>;
export type ErrorGroupStatus = 'open' | 'resolved' | 'ignored';
export type ErrorCategory = 'expected_http' | 'unexpected_app' | 'unknown';

@Schema({
  timestamps: true,
  collection: 'error_groups',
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
export class ErrorGroup {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 128 })
  fingerprint!: string;

  @Prop({ required: true, trim: true, maxlength: 128 })
  name!: string;

  @Prop({ required: true, trim: true, maxlength: 512 })
  title!: string;

  @Prop({ required: true, trim: true, maxlength: 2048 })
  message!: string;

  @Prop({ required: true, trim: true, maxlength: 512 })
  normalizedMessage!: string;

  @Prop({ required: true, trim: true, maxlength: 256 })
  operationName!: string;

  @Prop({ type: String, default: null, maxlength: 32768 })
  sampleStackTrace!: string | null;

  @Prop({ type: [String], default: [] })
  affectedServices!: string[];

  @Prop({ type: [String], default: [] })
  affectedEnvironments!: string[];

  @Prop({
    type: String,
    enum: ['open', 'resolved', 'ignored'],
    default: 'open',
  })
  status!: ErrorGroupStatus;

  @Prop({
    type: String,
    enum: ['expected_http', 'unexpected_app', 'unknown'],
    default: 'unknown',
  })
  errorCategory!: ErrorCategory;

  @Prop({ type: Number, default: null })
  statusCode!: number | null;

  @Prop({ type: Date, required: true })
  firstSeenAt!: Date;

  @Prop({ type: Date, required: true })
  lastSeenAt!: Date;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  occurrenceCount!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  affectedTraceCount!: number;

  @Prop({ type: String, required: true, trim: true, maxlength: 128 })
  latestTraceId!: string;

  @Prop({ type: Date, default: null })
  resolvedAt!: Date | null;

  @Prop({ type: Date, default: null })
  reopenedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ErrorGroupSchema = SchemaFactory.createForClass(ErrorGroup);
ErrorGroupSchema.index({ projectId: 1, fingerprint: 1 }, { unique: true });
ErrorGroupSchema.index({ projectId: 1, status: 1, lastSeenAt: -1 });
ErrorGroupSchema.index({ projectId: 1, errorCategory: 1, lastSeenAt: -1 });
ErrorGroupSchema.index({ projectId: 1, affectedServices: 1, lastSeenAt: -1 });
ErrorGroupSchema.index({ projectId: 1, affectedEnvironments: 1, lastSeenAt: -1 });
ErrorGroupSchema.index({ projectId: 1, occurrenceCount: -1 });
