import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AiPricingConfigDocument = HydratedDocument<AiPricingConfig>;

@Schema({
  timestamps: true,
  collection: 'ai_pricing_configs',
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
export class AiPricingConfig {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ required: true, trim: true, lowercase: true, maxlength: 64 })
  provider!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  model!: string;

  @Prop({ type: Number, required: true, min: 0 })
  inputUsdPerMillion!: number;

  @Prop({ type: Number, required: true, min: 0 })
  outputUsdPerMillion!: number;

  @Prop({ type: String, trim: true, maxlength: 120, default: 'User configured' })
  sourceLabel!: string;

  createdAt!: Date;
  updatedAt!: Date;
}

export const AiPricingConfigSchema = SchemaFactory.createForClass(AiPricingConfig);
AiPricingConfigSchema.index({ projectId: 1, provider: 1, model: 1 }, { unique: true });
