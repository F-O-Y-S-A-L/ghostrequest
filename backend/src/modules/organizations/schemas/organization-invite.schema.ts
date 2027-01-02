import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  ORGANIZATION_ROLES,
  type OrganizationRole,
} from './organization-member.schema.js';

export type OrganizationInviteDocument = HydratedDocument<OrganizationInvite>;

export const INVITE_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

@Schema({
  timestamps: true,
  collection: 'organization_invites',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.organizationId = String(ret.organizationId);
      ret.invitedBy = String(ret.invitedBy);
      delete ret._id;
      delete ret.tokenHash;
      return ret;
    },
  },
})
export class OrganizationInvite {
  @Prop({ type: Types.ObjectId, ref: 'Organization', required: true })
  organizationId!: Types.ObjectId;

  @Prop({ required: true, trim: true, lowercase: true, maxlength: 254 })
  email!: string;

  @Prop({ type: String, enum: ORGANIZATION_ROLES, required: true })
  role!: Exclude<OrganizationRole, 'OWNER'>;

  @Prop({ required: true, select: false })
  tokenHash!: string;

  @Prop({ type: String, enum: INVITE_STATUSES, default: 'pending' })
  status!: InviteStatus;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  invitedBy!: Types.ObjectId;

  @Prop({ type: Date, required: true })
  expiresAt!: Date;

  @Prop({ type: Date, default: null })
  acceptedAt!: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  acceptedBy!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  revokedAt!: Date | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const OrganizationInviteSchema = SchemaFactory.createForClass(OrganizationInvite);
OrganizationInviteSchema.index({ organizationId: 1, status: 1, createdAt: -1 });
OrganizationInviteSchema.index({ organizationId: 1, email: 1, status: 1 });
OrganizationInviteSchema.index({ tokenHash: 1 }, { unique: true });
