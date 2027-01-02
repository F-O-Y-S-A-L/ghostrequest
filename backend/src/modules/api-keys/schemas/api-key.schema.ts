import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ApiKeyDocument = HydratedDocument<ApiKey>;

export type ApiKeyStatus = 'active' | 'revoked';

export const API_KEY_ENVIRONMENTS = [
  'development',
  'staging',
  'production',
] as const;

export type ApiKeyEnvironment = (typeof API_KEY_ENVIRONMENTS)[number];

@Schema({
  timestamps: true,
  collection: 'api_keys',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      delete ret.keyHash;
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.ownerId = String(ret.ownerId);
      delete ret._id;
      return ret;
    },
  },
})
export class ApiKey {
  @Prop({
    type: Types.ObjectId,
    ref: 'Project',
    required: true,
    index: true,
  })
  projectId!: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  ownerId!: Types.ObjectId;

  @Prop({ trim: true, maxlength: 100, default: 'Default Key' })
  name!: string;

  @Prop({
    type: String,
    enum: API_KEY_ENVIRONMENTS,
    default: null,
    index: true,
  })
  environment!: ApiKeyEnvironment | null;

  @Prop({ required: true, trim: true, maxlength: 32, index: true })
  prefix!: string;

  @Prop({ required: true, trim: true, maxlength: 8 })
  lastFour!: string;

  @Prop({ required: true, select: false })
  keyHash!: string;

  @Prop({
    type: String,
    enum: ['active', 'revoked'],
    default: 'active',
    index: true,
  })
  status!: ApiKeyStatus;

  @Prop({ type: Date, default: null })
  lastUsedAt!: Date | null;

  @Prop({ type: Date, default: null })
  expiresAt!: Date | null;

  @Prop({ type: Date, default: null })
  revokedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ApiKeySchema = SchemaFactory.createForClass(ApiKey);
ApiKeySchema.index({ projectId: 1, ownerId: 1, createdAt: -1 });
ApiKeySchema.index({ projectId: 1, environment: 1, status: 1 });
ApiKeySchema.index({ prefix: 1, status: 1 });
