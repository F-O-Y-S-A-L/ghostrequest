import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import type { TelemetryStatus } from './trace.schema.js';

export type SpanDocument = HydratedDocument<Span>;

export type TelemetryEventType =
  | 'http.request'
  | 'http.client'
  | 'db.query'
  | 'cache.op'
  | 'middleware'
  | 'error'
  | 'custom';

export interface SanitizedRequestInfo {
  method: string;
  route: string;
  url: string;
}

export interface SanitizedResponseInfo {
  statusCode: number;
  duration: number;
  outcome: 'success' | 'client_error' | 'server_error' | 'cancelled' | 'unknown';
}

export interface SanitizedErrorInfo {
  name: string;
  message: string;
  stackTrace?: string;
}

@Schema({
  timestamps: true,
  collection: 'spans',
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
export class Span {
  @Prop({ required: true, trim: true, maxlength: 20 })
  schemaVersion!: string;

  @Prop({ required: true, trim: true, maxlength: 128 })
  eventId!: string;

  @Prop({ required: true, trim: true, maxlength: 128 })
  traceId!: string;

  @Prop({ required: true, trim: true, maxlength: 128 })
  spanId!: string;

  @Prop({ type: String, default: null, trim: true, maxlength: 128 })
  parentSpanId!: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  serviceName!: string;

  @Prop({ required: true, trim: true, maxlength: 64 })
  environment!: string;

  @Prop({
    type: String,
    enum: [
      'http.request',
      'http.client',
      'db.query',
      'cache.op',
      'middleware',
      'error',
      'custom',
    ],
    required: true,
  })
  eventType!: TelemetryEventType;

  @Prop({ required: true, trim: true, maxlength: 256 })
  operationName!: string;

  @Prop({ type: Date, required: true })
  startedAt!: Date;

  @Prop({ type: Date, required: true })
  completedAt!: Date;

  @Prop({ type: Number, required: true, min: 0 })
  duration!: number;

  @Prop({ type: String, enum: ['ok', 'error'], required: true })
  status!: TelemetryStatus;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  request!: SanitizedRequestInfo | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  response!: SanitizedResponseInfo | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  error!: SanitizedErrorInfo | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  metadata!: Record<string, unknown> | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const SpanSchema = SchemaFactory.createForClass(Span);
// Prevent duplicate event ingestion per project (idempotent ingestion).
SpanSchema.index({ projectId: 1, eventId: 1 }, { unique: true });
// Efficient chronological span retrieval for a trace.
SpanSchema.index({ projectId: 1, traceId: 1, startedAt: 1 });
// Filtering by status/time per project.
SpanSchema.index({ projectId: 1, status: 1, startedAt: -1 });
