import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AiUsageRecordDocument = HydratedDocument<AiUsageRecord>;

@Schema({
  timestamps: true,
  collection: 'ai_usage_records',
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
export class AiUsageRecord {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: String, trim: true, maxlength: 120, default: 'unknown' })
  serviceName!: string;

  @Prop({ required: true, trim: true, maxlength: 64 })
  provider!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  model!: string;

  @Prop({ type: Number, required: true, min: 0 })
  inputTokens!: number;

  @Prop({ type: Number, required: true, min: 0 })
  outputTokens!: number;

  /** Only set when reported as an actual cost from the provider. */
  @Prop({ type: Number, default: null, min: 0 })
  actualCostUsd!: number | null;

  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  externalRequestId!: string | null;

  @Prop({ type: Date, required: true })
  recordedAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const AiUsageRecordSchema = SchemaFactory.createForClass(AiUsageRecord);
AiUsageRecordSchema.index({ projectId: 1, recordedAt: -1 });
AiUsageRecordSchema.index(
  { projectId: 1, externalRequestId: 1 },
  {
    unique: true,
    partialFilterExpression: { externalRequestId: { $type: 'string' } },
  },
);
