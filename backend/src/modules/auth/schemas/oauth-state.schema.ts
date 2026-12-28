import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import type { OAuthProvider } from '../../users/schemas/user.schema.js';

export type OAuthStateDocument = HydratedDocument<OAuthState>;

@Schema({
  timestamps: true,
  collection: 'oauth_states',
})
export class OAuthState {
  @Prop({ required: true, unique: true, type: String })
  stateHash!: string;

  @Prop({ type: String, required: true, enum: ['google', 'github'] })
  provider!: OAuthProvider;

  @Prop({ type: String, enum: ['login', 'register'], default: 'login' })
  intent!: 'login' | 'register';

  @Prop({ required: true, type: String })
  nonceHash!: string;

  @Prop({ required: true, type: String })
  codeVerifier!: string;

  @Prop({ required: true, type: Date })
  expiresAt!: Date;

  createdAt!: Date;
}

export const OAuthStateSchema = SchemaFactory.createForClass(OAuthState);

OAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
