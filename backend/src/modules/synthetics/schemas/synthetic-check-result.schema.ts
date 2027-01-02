import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type SyntheticCheckResultDocument = HydratedDocument<SyntheticCheckResult>;

@Schema({
  timestamps: true,
  collection: 'synthetic_check_results',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.checkId = String(ret.checkId);
      delete ret._id;
      return ret;
    },
  },
})
export class SyntheticCheckResult {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'SyntheticCheck', required: true })
  checkId!: Types.ObjectId;

  @Prop({ type: Boolean, required: true })
  success!: boolean;

  @Prop({ type: Number, default: null })
  statusCode!: number | null;

  @Prop({ type: Number, required: true })
  latencyMs!: number;

  @Prop({ type: String, default: null, maxlength: 500 })
  errorMessage!: string | null;

  @Prop({ type: Date, required: true })
  checkedAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const SyntheticCheckResultSchema = SchemaFactory.createForClass(SyntheticCheckResult);
SyntheticCheckResultSchema.index({ checkId: 1, checkedAt: -1 });
SyntheticCheckResultSchema.index({ projectId: 1, checkedAt: -1 });
