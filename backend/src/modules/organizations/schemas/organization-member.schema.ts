import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type OrganizationMemberDocument = HydratedDocument<OrganizationMember>;

export const ORGANIZATION_ROLES = ['OWNER', 'ADMIN', 'DEVELOPER', 'VIEWER'] as const;
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

export const ROLE_RANK: Record<OrganizationRole, number> = {
  VIEWER: 1,
  DEVELOPER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function hasRequiredRole(
  actual: OrganizationRole,
  required: OrganizationRole,
): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

export const ROLE_PERMISSIONS: Record<OrganizationRole, string[]> = {
  OWNER: [
    'org:manage',
    'org:delete',
    'members:invite',
    'members:manage',
    'projects:create',
    'projects:edit',
    'projects:archive',
    'api_keys:manage',
    'telemetry:read',
    'rules:manage',
    'dashboards:manage',
  ],
  ADMIN: [
    'org:manage',
    'members:invite',
    'members:manage',
    'projects:create',
    'projects:edit',
    'projects:archive',
    'api_keys:manage',
    'telemetry:read',
    'rules:manage',
    'dashboards:manage',
  ],
  DEVELOPER: [
    'projects:edit',
    'api_keys:manage',
    'telemetry:read',
    'rules:manage',
    'dashboards:manage',
  ],
  VIEWER: ['telemetry:read'],
};

@Schema({
  timestamps: true,
  collection: 'organization_members',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.organizationId = String(ret.organizationId);
      ret.userId = String(ret.userId);
      if (ret.invitedBy) ret.invitedBy = String(ret.invitedBy);
      delete ret._id;
      return ret;
    },
  },
})
export class OrganizationMember {
  @Prop({ type: Types.ObjectId, ref: 'Organization', required: true })
  organizationId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: String, enum: ORGANIZATION_ROLES, required: true })
  role!: OrganizationRole;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  invitedBy!: Types.ObjectId | null;

  @Prop({ type: Date, default: () => new Date() })
  joinedAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const OrganizationMemberSchema = SchemaFactory.createForClass(OrganizationMember);
OrganizationMemberSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
OrganizationMemberSchema.index({ userId: 1, role: 1 });
