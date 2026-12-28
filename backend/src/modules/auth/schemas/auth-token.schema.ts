import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AuthTokenType =
  | 'email_verification'
  | 'password_reset'
  | 'deletion_cancel'
  | 'oauth_reauth';
export type AuthTokenDocument = HydratedDocument<AuthToken>;

@Schema({
  timestamps: true,
  collection: 'auth_tokens',
})
export class AuthToken {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    enum: ['email_verification', 'password_reset', 'deletion_cancel', 'oauth_reauth'],
    index: true,
  })
  type!: AuthTokenType;

  /**
   * Never store plaintext codes or tokens:
   * - For email_verification: Argon2id hash of the 6-digit code.
   * - For password_reset / deletion_cancel / oauth_reauth: SHA-256 hex digest of a 256-bit random token.
   */
  @Prop({ required: true, type: String })
  tokenHash!: string;

  /** Optional scoped purpose (e.g., 'reauth_delete' | 'reauth_cancel' for oauth_reauth tokens). */
  @Prop({ type: String, default: null, maxlength: 64 })
  purpose!: string | null;

  @Prop({ type: Number, default: 0 })
  attempts!: number;

  @Prop({ type: Number, default: 5 })
  maxAttempts!: number;

  @Prop({ type: Date, default: null })
  usedAt!: Date | null;

  @Prop({ type: Date, required: true })
  lastSentAt!: Date;

  @Prop({ type: Date, required: true })
  expiresAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const AuthTokenSchema = SchemaFactory.createForClass(AuthToken);

AuthTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
AuthTokenSchema.index({ userId: 1, type: 1, usedAt: 1, createdAt: -1 });
AuthTokenSchema.index({ type: 1, tokenHash: 1 }, { unique: true });
