import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type FeedbackDocument = HydratedDocument<Feedback>;
export type FeedbackCategory = 'bug' | 'feature' | 'general';
export type FeedbackStatus = 'open' | 'reviewing' | 'closed';

@Schema({
  timestamps: true,
  collection: 'feedback',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      delete ret._id;
      return ret;
    },
  },
})
export class Feedback {
  @Prop({
    type: String,
    required: true,
    enum: ['bug', 'feature', 'general'],
    index: true,
  })
  category!: FeedbackCategory;

  @Prop({ required: true, trim: true, minlength: 3, maxlength: 140 })
  title!: string;

  @Prop({ required: true, trim: true, minlength: 10, maxlength: 4000 })
  description!: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Project', default: null, index: true })
  projectId!: Types.ObjectId | null;

  @Prop({ type: String, trim: true, maxlength: 64, default: '0.1.0-beta.1' })
  appVersion!: string;

  @Prop({
    type: String,
    required: true,
    enum: ['open', 'reviewing', 'closed'],
    default: 'open',
    index: true,
  })
  status!: FeedbackStatus;

  createdAt!: Date;
  updatedAt!: Date;
}

export const FeedbackSchema = SchemaFactory.createForClass(Feedback);
FeedbackSchema.index({ userId: 1, createdAt: -1 });
FeedbackSchema.index({ status: 1, createdAt: -1 });
