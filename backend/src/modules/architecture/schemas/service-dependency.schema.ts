import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ServiceDependencyDocument = HydratedDocument<ServiceDependency>;

export const DEPENDENCY_NODE_KINDS = [
  'service',
  'frontend',
  'api',
  'database',
  'cache',
  'broker',
  'external',
  'infrastructure',
  'unknown',
] as const;
export type DependencyNodeKind = (typeof DEPENDENCY_NODE_KINDS)[number];

export const DEPENDENCY_EDGE_KINDS = [
  'sync',
  'async',
  'db',
  'cache',
  'external',
  'infra',
  'unknown',
] as const;
export type DependencyEdgeKind = (typeof DEPENDENCY_EDGE_KINDS)[number];

export const DEPENDENCY_ORIGINS = ['discovered', 'manual'] as const;
export type DependencyOrigin = (typeof DEPENDENCY_ORIGINS)[number];

@Schema({
  timestamps: true,
  collection: 'service_dependencies',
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
export class ServiceDependency {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, lowercase: true, maxlength: 64 })
  environment!: string;

  @Prop({ required: true, trim: true, maxlength: 220 })
  sourceId!: string;

  @Prop({ required: true, trim: true, maxlength: 180 })
  sourceName!: string;

  @Prop({ type: String, enum: DEPENDENCY_NODE_KINDS, required: true, default: 'service' })
  sourceKind!: DependencyNodeKind;

  @Prop({ required: true, trim: true, maxlength: 220 })
  targetId!: string;

  @Prop({ required: true, trim: true, maxlength: 180 })
  targetName!: string;

  @Prop({ type: String, enum: DEPENDENCY_NODE_KINDS, required: true, default: 'unknown' })
  targetKind!: DependencyNodeKind;

  @Prop({ type: String, enum: DEPENDENCY_ORIGINS, required: true, default: 'discovered' })
  origin!: DependencyOrigin;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  sourceNamespace!: string | null;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  targetNamespace!: string | null;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  sourceTechnology!: string | null;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  targetTechnology!: string | null;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  targetCategory!: string | null;

  @Prop({
    type: String,
    enum: DEPENDENCY_EDGE_KINDS,
    default: 'unknown',
  })
  edgeKind!: DependencyEdgeKind;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  messagingSystem!: string | null;

  @Prop({ type: String, trim: true, maxlength: 160, default: null })
  messagingDestination!: string | null;

  @Prop({ type: String, trim: true, maxlength: 320, default: null })
  evidence!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  protocol!: string | null;

  @Prop({ type: String, trim: true, maxlength: 512, default: null })
  description!: string | null;

  @Prop({ type: Date, required: true })
  firstSeenAt!: Date;

  @Prop({ type: Date, required: true })
  lastSeenAt!: Date;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  callCount!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  errorCount!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  timeoutCount!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  connectionErrorCount!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  totalLatencyMs!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  maxLatencyMs!: number;

  @Prop({ type: [String], default: [] })
  sampleTraceIds!: string[];

  @Prop({ type: String, trim: true, maxlength: 512, default: null })
  lastErrorMessage!: string | null;

  @Prop({ type: Date, default: null })
  lastErrorAt!: Date | null;

  @Prop({ type: Boolean, default: true })
  enabled!: boolean;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ServiceDependencySchema =
  SchemaFactory.createForClass(ServiceDependency);

// Guarantee idempotent, duplicate-free dependency edges per project + environment.
ServiceDependencySchema.index(
  { projectId: 1, environment: 1, sourceId: 1, targetId: 1 },
  { unique: true },
);
ServiceDependencySchema.index({ projectId: 1, environment: 1, lastSeenAt: -1 });
ServiceDependencySchema.index({ projectId: 1, sourceId: 1 });
ServiceDependencySchema.index({ projectId: 1, targetId: 1 });
ServiceDependencySchema.index({ projectId: 1, origin: 1 });
