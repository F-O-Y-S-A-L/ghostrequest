import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ProjectDocument = HydratedDocument<Project>;

export type ProjectStatus = 'active' | 'archived';

@Schema({
  timestamps: true,
  collection: 'projects',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.ownerId = String(ret.ownerId);
      delete ret._id;
      return ret;
    },
  },
})
export class Project {
  @Prop({ required: true, trim: true, maxlength: 100 })
  name!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  slug!: string;

  @Prop({ trim: true, maxlength: 500, default: '' })
  description!: string;

  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  ownerId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Organization', default: null, index: true })
  organizationId!: Types.ObjectId | null;

  @Prop({
    type: [String],
    default: () => ['production', 'staging', 'development'],
  })
  environments!: string[];

  @Prop({
    type: String,
    enum: ['active', 'archived'],
    default: 'active',
    index: true,
  })
  status!: ProjectStatus;

  @Prop({ type: Date, default: null })
  archivedAt!: Date | null;

  @Prop({ type: Number, default: null, min: 1, max: 86_400_000 })
  slowTraceThresholdMs!: number | null;

  @Prop({ type: Number, default: null, min: 1, max: 365 })
  traceRetentionDays!: number | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ProjectSchema = SchemaFactory.createForClass(Project);
ProjectSchema.index({ ownerId: 1, status: 1, createdAt: -1 });
ProjectSchema.index({ ownerId: 1, slug: 1 }, { unique: true });
ProjectSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
