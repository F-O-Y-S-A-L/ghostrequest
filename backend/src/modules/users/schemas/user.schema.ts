import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OAuthProvider = 'google' | 'github';
export type AccountStatus = 'active' | 'pending_deletion' | 'deleting';
export type UserDocument = HydratedDocument<User>;

export interface OAuthAccount {
  provider: OAuthProvider;
  providerAccountId: string;
  email: string;
  linkedAt: Date;
}

@Schema({ _id: false })
class OAuthAccountSubdoc implements OAuthAccount {
  @Prop({ type: String, required: true, enum: ['google', 'github'] })
  provider!: OAuthProvider;

  @Prop({ required: true, trim: true, maxlength: 256 })
  providerAccountId!: string;

  @Prop({ required: true, lowercase: true, trim: true, maxlength: 254 })
  email!: string;

  @Prop({ required: true, type: Date })
  linkedAt!: Date;
}

const OAuthAccountSchema = SchemaFactory.createForClass(OAuthAccountSubdoc);

@Schema({
  timestamps: true,
  collection: 'users',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      delete ret.passwordHash;
      delete ret.refreshTokenHash;
      delete ret.refreshTokenExpiresAt;
      delete ret.tokenVersion;
      delete ret.deletionLockAcquiredAt;
      delete ret.lastDeletionError;
      ret.id = String(ret._id);
      delete ret._id;
      return ret;
    },
  },
})
export class User {
  @Prop({ required: true, trim: true, maxlength: 120 })
  name!: string;

  @Prop({
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
    index: true,
  })
  email!: string;

  @Prop({ trim: true, maxlength: 120, default: 'Personal Workspace' })
  organization!: string;

  @Prop({ trim: true, maxlength: 80, default: 'Developer' })
  role!: string;

  @Prop({ type: String, default: null, select: false })
  passwordHash!: string | null;

  @Prop({ type: Boolean, default: false })
  emailVerified!: boolean;

  @Prop({ type: Date, default: null })
  emailVerifiedAt!: Date | null;

  @Prop({ type: String, default: null, maxlength: 2048 })
  avatarUrl!: string | null;

  @Prop({ type: [OAuthAccountSchema], default: [] })
  oauthAccounts!: OAuthAccount[];

  @Prop({ type: Number, default: 0, select: false })
  tokenVersion!: number;

  @Prop({ type: String, default: null, select: false })
  refreshTokenHash!: string | null;

  @Prop({ type: Date, default: null, select: false })
  refreshTokenExpiresAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastLoginAt!: Date | null;

  @Prop({
    type: String,
    enum: ['active', 'pending_deletion', 'deleting'],
    default: 'active',
    index: true,
  })
  accountStatus!: AccountStatus;

  @Prop({ type: Date, default: null })
  deletionRequestedAt!: Date | null;

  @Prop({ type: Date, default: null })
  scheduledDeletionAt!: Date | null;

  @Prop({ type: Date, default: null })
  deletionReminder7dSentAt!: Date | null;

  @Prop({ type: Date, default: null })
  deletionReminder24hSentAt!: Date | null;

  @Prop({ type: Date, default: null, select: false })
  deletionLockAcquiredAt!: Date | null;

  @Prop({ type: String, default: null, select: false, maxlength: 500 })
  lastDeletionError!: string | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index(
  { 'oauthAccounts.provider': 1, 'oauthAccounts.providerAccountId': 1 },
  { unique: true, sparse: true },
);
UserSchema.index({ accountStatus: 1, scheduledDeletionAt: 1 });
