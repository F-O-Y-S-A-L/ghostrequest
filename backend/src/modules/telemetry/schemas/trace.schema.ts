import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type TraceDocument = HydratedDocument<Trace>;
export type TelemetryStatus = 'ok' | 'error';

@Schema({
  timestamps: true,
  collection: 'traces',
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
export class Trace {
  @Prop({ required: true, trim: true, maxlength: 128 })
  traceId!: string;

  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  serviceName!: string;

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  serviceNamespace!: string | null;

  @Prop({ required: true, trim: true, maxlength: 64 })
  environment!: string;

  @Prop({ required: true, trim: true, maxlength: 256 })
  operationName!: string;

  @Prop({ type: Date, required: true })
  startedAt!: Date;

  @Prop({ type: Date, required: true })
  completedAt!: Date;

  @Prop({ type: Number, required: true, min: 0 })
  duration!: number;

  @Prop({ type: String, enum: ['ok', 'error'], required: true, default: 'ok' })
  status!: TelemetryStatus;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  eventCount!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  errorCount!: number;

  @Prop({ type: String, default: null, trim: true, maxlength: 16 })
  httpMethod!: string | null;

  @Prop({ type: Number, default: null, min: 100, max: 599 })
  statusCode!: number | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const TraceSchema = SchemaFactory.createForClass(Trace);
TraceSchema.index({ projectId: 1, traceId: 1 }, { unique: true });
TraceSchema.index({ projectId: 1, startedAt: -1 });
TraceSchema.index({ projectId: 1, status: 1, startedAt: -1 });
TraceSchema.index({ projectId: 1, environment: 1, serviceName: 1, startedAt: -1 });
TraceSchema.index({
  projectId: 1,
  environment: 1,
  serviceNamespace: 1,
  serviceName: 1,
  startedAt: -1,
});
TraceSchema.index({ projectId: 1, httpMethod: 1, startedAt: -1 });
TraceSchema.index({ projectId: 1, serviceName: 1, startedAt: -1, duration: 1 });
TraceSchema.index({ projectId: 1, duration: -1 });
TraceSchema.index({ projectId: 1, errorCount: 1, startedAt: -1 });
