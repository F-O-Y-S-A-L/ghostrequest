import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type SloTargetDocument = HydratedDocument<SloTarget>;
export const SLO_TYPES = ['availability', 'latency'] as const;
export type SloType = (typeof SLO_TYPES)[number];
export const SLO_WINDOWS = ['24h', '7d', '30d'] as const;
export type SloWindow = (typeof SLO_WINDOWS)[number];
export const SLO_SOURCES = ['traces', 'synthetics'] as const;
export type SloSource = (typeof SLO_SOURCES)[number];

@Schema({
  timestamps: true,
  collection: 'slo_targets',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      if (ret.syntheticCheckId) ret.syntheticCheckId = String(ret.syntheticCheckId);
      delete ret._id;
      return ret;
    },
  },
})
export class SloTarget {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 140 })
  name!: string;

  @Prop({ type: String, trim: true, maxlength: 500, default: '' })
  description!: string;

  @Prop({ type: String, enum: SLO_TYPES, required: true })
  type!: SloType;

  @Prop({ type: String, enum: SLO_SOURCES, default: 'traces' })
  source!: SloSource;

  @Prop({ type: String, enum: SLO_WINDOWS, default: '30d' })
  window!: SloWindow;

  @Prop({ type: String, trim: true, maxlength: 120, default: '' })
  serviceName!: string;

  @Prop({ type: Types.ObjectId, ref: 'SyntheticCheck', default: null })
  syntheticCheckId!: Types.ObjectId | null;

  /** Target availability percentage (0–100) for availability SLOs. */
  @Prop({ type: Number, default: null, min: 0, max: 100 })
  targetPercent!: number | null;

  /** Target latency threshold in ms for latency SLOs. */
  @Prop({ type: Number, default: null, min: 1, max: 300_000 })
  targetLatencyMs!: number | null;

  /** Percentile for latency SLOs (50, 95, or 99). */
  @Prop({ type: Number, default: 95, enum: [50, 95, 99] })
  percentile!: 50 | 95 | 99;

  @Prop({ type: Boolean, default: true })
  enabled!: boolean;

  createdAt!: Date;
  updatedAt!: Date;
}

export const SloTargetSchema = SchemaFactory.createForClass(SloTarget);
SloTargetSchema.index({ projectId: 1, createdAt: -1 });
