import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import type { TelemetryStatus } from './trace.schema.js';

export type SpanDocument = HydratedDocument<Span>;

export type TelemetryEventType =
  | 'http.request'
  | 'http.client'
  | 'db.query'
  | 'cache.op'
  | 'messaging'
  | 'middleware'
  | 'error'
  | 'custom';

export interface SpanOtelContext {
  dbSystem?: string | null;
  dbName?: string | null;
  cacheSystem?: string | null;
  messagingSystem?: string | null;
  messagingDestination?: string | null;
  messagingOperation?: string | null;
  serverAddress?: string | null;
  serverPort?: number | null;
  netPeerName?: string | null;
  rpcSystem?: string | null;
  peerService?: string | null;
  httpUrl?: string | null;
  graphqlOperationType?: string | null;
  sdkLanguage?: string | null;
  sdkName?: string | null;
  runtimeName?: string | null;
  framework?: string | null;
  sourceType?: 'browser' | 'server' | null;
  hostName?: string | null;
  containerId?: string | null;
  containerName?: string | null;
  containerRuntime?: string | null;
  k8sCluster?: string | null;
  k8sNamespace?: string | null;
  k8sPod?: string | null;
  k8sDeployment?: string | null;
  k8sNode?: string | null;
  cloudProvider?: string | null;
  cloudRegion?: string | null;
  cloudPlatform?: string | null;
  webServer?: string | null;
  missingServiceName?: boolean;
}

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

export interface SpanEventRecord {
  name: string;
  timestamp: string;
  attributes?: Record<string, unknown> | null;
}

export interface SpanLinkRecord {
  traceId: string;
  spanId: string;
  traceState?: string | null;
  attributes?: Record<string, unknown> | null;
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

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  serviceNamespace!: string | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 64 })
  serviceVersion!: string | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 160 })
  serviceInstanceId!: string | null;

  @Prop({ type: Number, default: null, min: 0, max: 5 })
  spanKind!: number | null;

  @Prop({ required: true, trim: true, maxlength: 64 })
  environment!: string;

  @Prop({
    type: String,
    enum: [
      'http.request',
      'http.client',
      'db.query',
      'cache.op',
      'messaging',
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
  otel!: SpanOtelContext | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 512 })
  statusMessage!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  spanEvents!: SpanEventRecord[] | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  spanLinks!: SpanLinkRecord[] | null;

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
// Fast Database (db.query), Cache (cache.op), Messaging, and External API (http.client) monitoring queries.
SpanSchema.index({ projectId: 1, eventType: 1, environment: 1, startedAt: -1 });
// Logical service identity scoping (namespace + name).
SpanSchema.index({ projectId: 1, serviceNamespace: 1, serviceName: 1, startedAt: -1 });
