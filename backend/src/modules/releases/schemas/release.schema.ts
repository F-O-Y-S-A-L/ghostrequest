import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type ReleaseDocument = HydratedDocument<Release>;

@Schema({
  timestamps: true,
  collection: 'releases',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      delete ret._id;
      return ret;
    },
  },
})
export class Release {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  version!: string;

  @Prop({ required: true, trim: true, lowercase: true, maxlength: 64 })
  environment!: string;

  @Prop({ type: [String], default: [] })
  services!: string[];

  @Prop({ type: Date, required: true })
  deployedAt!: Date;

  @Prop({ type: String, default: null, trim: true, maxlength: 80 })
  commitSha!: string | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 120 })
  author!: string | null;

  @Prop({ type: String, default: null, trim: true, maxlength: 1000 })
  notes!: string | null;

  @Prop({ type: String, enum: ['api', 'manual'], default: 'api' })
  source!: 'api' | 'manual';

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  metadata!: Record<string, unknown>;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ReleaseSchema = SchemaFactory.createForClass(Release);
ReleaseSchema.index({ projectId: 1, environment: 1, version: 1 }, { unique: true });
ReleaseSchema.index({ projectId: 1, environment: 1, deployedAt: -1 });
ReleaseSchema.index({ projectId: 1, services: 1, deployedAt: -1 });
