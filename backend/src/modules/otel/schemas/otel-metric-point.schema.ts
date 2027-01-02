import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type OtelMetricPointDocument = HydratedDocument<OtelMetricPoint>;
export type OtelMetricType = 'gauge' | 'sum' | 'histogram';

@Schema({
  timestamps: true,
  collection: 'otel_metric_points',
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
export class OtelMetricPoint {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 180 })
  dedupKey!: string;

  @Prop({ required: true, trim: true, maxlength: 160 })
  name!: string;

  @Prop({ type: String, enum: ['gauge', 'sum', 'histogram'], required: true })
  metricType!: OtelMetricType;

  @Prop({ type: String, trim: true, maxlength: 40, default: '' })
  unit!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  serviceName!: string;

  @Prop({ required: true, trim: true, maxlength: 64 })
  environment!: string;

  @Prop({ type: Number, default: null })
  value!: number | null;

  @Prop({ type: Number, default: null })
  count!: number | null;

  @Prop({ type: Number, default: null })
  sum!: number | null;

  @Prop({ type: Number, default: null })
  min!: number | null;

  @Prop({ type: Number, default: null })
  max!: number | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  attributes!: Record<string, unknown> | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  resourceAttributes!: Record<string, unknown> | null;

  @Prop({ type: Date, required: true })
  timestamp!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const OtelMetricPointSchema = SchemaFactory.createForClass(OtelMetricPoint);
OtelMetricPointSchema.index({ projectId: 1, dedupKey: 1 }, { unique: true });
OtelMetricPointSchema.index({ projectId: 1, name: 1, timestamp: -1 });
OtelMetricPointSchema.index({ projectId: 1, serviceName: 1, timestamp: -1 });
