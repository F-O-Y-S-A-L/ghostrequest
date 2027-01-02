import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { type Connection, Model, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { EmailProviderService } from '../notifications/email-provider.service.js';
import {
  OrganizationAuditLog,
  OrganizationAuditLogDocument,
} from './schemas/organization-audit-log.schema.js';
import {
  OrganizationInvite,
  OrganizationInviteDocument,
} from './schemas/organization-invite.schema.js';
import {
  hasRequiredRole,
  OrganizationMember,
  OrganizationMemberDocument,
  type OrganizationRole,
  ROLE_PERMISSIONS,
} from './schemas/organization-member.schema.js';
import {
  Organization,
  OrganizationDocument,
} from './schemas/organization.schema.js';
import type {
  CreateOrganizationDto,
  InviteMemberDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
} from './dto/organizations.dto.js';

export interface OrganizationView {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  role: OrganizationRole;
  permissions: string[];
  memberCount: number;
  projectCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMemberView {
  id: string;
  organizationId: string;
  userId: string;
  email: string | null;
  name: string | null;
  role: OrganizationRole;
  permissions: string[];
  joinedAt: string;
}

export interface OrganizationInviteView {
  id: string;
  organizationId: string;
  email: string;
  role: Exclude<OrganizationRole, 'OWNER'>;
  status: string;
  invitedBy: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreateInviteResult {
  invite: OrganizationInviteView;
  emailSent: boolean;
  emailStatus: 'sent' | 'not_configured' | 'failed';
  inviteToken?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function hashInviteToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

@Injectable()
export class OrganizationsService {
  private readonly appUrl: string;
  private readonly isProduction: boolean;

  constructor(
    @InjectModel(Organization.name)
    private readonly orgModel: Model<OrganizationDocument>,
    @InjectModel(OrganizationMember.name)
    private readonly memberModel: Model<OrganizationMemberDocument>,
    @InjectModel(OrganizationInvite.name)
    private readonly inviteModel: Model<OrganizationInviteDocument>,
    @InjectModel(OrganizationAuditLog.name)
    private readonly auditLogModel: Model<OrganizationAuditLogDocument>,
    @Optional() @InjectConnection() private readonly connection?: Connection,
    @Optional() private readonly emailProvider?: EmailProviderService,
    @Optional() private readonly configService?: ConfigService,
  ) {
    const cfg =
      typeof configService?.get === 'function'
        ? configService.get<AppConfig>('app')
        : undefined;
    this.isProduction = (cfg?.nodeEnv ?? process.env.NODE_ENV) === 'production';
    const rawAppUrl = (cfg?.appUrl ?? process.env.APP_URL ?? '').trim();
    if (!rawAppUrl && this.isProduction) {
      throw new Error('APP_URL must be configured in production for organization invitation links.');
    }
    this.appUrl = (rawAppUrl || 'http://localhost:3000').replace(/\/+$/, '');
  }

  private slugify(name: string): string {
    const base = name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64);
    const suffix = randomBytes(2).toString('hex');
    return `${base || 'org'}-${suffix}`;
  }

  private async logAudit(input: {
    organizationId: Types.ObjectId;
    actorUserId: string;
    action: string;
    targetUserId?: string | null;
    targetEmail?: string | null;
    metadata?: Record<string, unknown> | null;
  }): Promise<void> {
    await this.auditLogModel.create({
      organizationId: input.organizationId,
      actorUserId: new Types.ObjectId(input.actorUserId),
      action: input.action,
      targetUserId:
        input.targetUserId && Types.ObjectId.isValid(input.targetUserId)
          ? new Types.ObjectId(input.targetUserId)
          : null,
      targetEmail: input.targetEmail ?? null,
      metadata: input.metadata ?? null,
    });
  }

  async requireMembership(
    userId: string,
    organizationId: string,
    minRole: OrganizationRole = 'VIEWER',
  ): Promise<{ org: OrganizationDocument; member: OrganizationMemberDocument }> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Organization not found.');
    }
    const orgObjId = new Types.ObjectId(organizationId);
    const userObjId = new Types.ObjectId(userId);

    const [org, member] = await Promise.all([
      this.orgModel.findById(orgObjId).exec(),
      this.memberModel.findOne({ organizationId: orgObjId, userId: userObjId }).exec(),
    ]);

    if (!org || !member) {
      throw new NotFoundException('Organization not found.');
    }
    if (!hasRequiredRole(member.role, minRole)) {
      throw new ForbiddenException(
        `This action requires at least ${minRole} role in the organization.`,
      );
    }
    return { org, member };
  }

  async create(userId: string, dto: CreateOrganizationDto): Promise<OrganizationView> {
    const ownerObjId = new Types.ObjectId(userId);
    const org = await this.orgModel.create({
      name: dto.name.trim(),
      slug: this.slugify(dto.name),
      description: (dto.description ?? '').trim(),
      ownerId: ownerObjId,
    });

    await this.memberModel.create({
      organizationId: org._id,
      userId: ownerObjId,
      role: 'OWNER',
      invitedBy: null,
      joinedAt: new Date(),
    });

    await this.logAudit({
      organizationId: org._id,
      actorUserId: userId,
      action: 'organization.created',
      metadata: { name: org.name },
    });

    return {
      id: org._id.toString(),
      name: org.name,
      slug: org.slug,
      description: org.description,
      ownerId: org.ownerId.toString(),
      role: 'OWNER',
      permissions: ROLE_PERMISSIONS.OWNER,
      memberCount: 1,
      projectCount: 0,
      createdAt: org.createdAt.toISOString(),
      updatedAt: org.updatedAt.toISOString(),
    };
  }

  async listForUser(userId: string): Promise<OrganizationView[]> {
    if (!Types.ObjectId.isValid(userId)) return [];
    const userObjId = new Types.ObjectId(userId);
    const memberships = await this.memberModel
      .find({ userId: userObjId })
      .sort({ createdAt: -1 })
      .exec();

    if (memberships.length === 0) return [];

    const orgIds = memberships.map((m) => m.organizationId);
    const roleMap = new Map(
      memberships.map((m) => [m.organizationId.toString(), m.role]),
    );

    const [orgs, memberCounts, projectCounts] = await Promise.all([
      this.orgModel.find({ _id: { $in: orgIds } }).sort({ createdAt: -1 }).exec(),
      this.memberModel
        .aggregate<{ _id: Types.ObjectId; count: number }>([
          { $match: { organizationId: { $in: orgIds } } },
          { $group: { _id: '$organizationId', count: { $sum: 1 } } },
        ])
        .exec(),
      this.connection?.db
        ? this.connection.db
            .collection('projects')
            .aggregate<{ _id: Types.ObjectId; count: number }>([
              { $match: { organizationId: { $in: orgIds }, status: 'active' } },
              { $group: { _id: '$organizationId', count: { $sum: 1 } } },
            ])
            .toArray()
        : Promise.resolve([]),
    ]);

    const memberCountMap = new Map(
      memberCounts.map((r) => [r._id.toString(), r.count]),
    );
    const projectCountMap = new Map(
      projectCounts.map((r) => [r._id.toString(), r.count]),
    );

    return orgs.map((org) => {
      const id = org._id.toString();
      const role = roleMap.get(id) ?? 'VIEWER';
      return {
        id,
        name: org.name,
        slug: org.slug,
        description: org.description,
        ownerId: org.ownerId.toString(),
        role,
        permissions: ROLE_PERMISSIONS[role],
        memberCount: memberCountMap.get(id) ?? 1,
        projectCount: projectCountMap.get(id) ?? 0,
        createdAt: org.createdAt.toISOString(),
        updatedAt: org.updatedAt.toISOString(),
      };
    });
  }

  async getDetails(userId: string, organizationId: string) {
    const { org, member } = await this.requireMembership(userId, organizationId, 'VIEWER');
    const orgId = org._id;

    const [members, invites, projectCount] = await Promise.all([
      this.memberModel.find({ organizationId: orgId }).sort({ joinedAt: 1 }).exec(),
      hasRequiredRole(member.role, 'ADMIN')
        ? this.inviteModel
            .find({ organizationId: orgId })
            .sort({ createdAt: -1 })
            .limit(100)
            .exec()
        : Promise.resolve([]),
      this.connection?.db
        ? this.connection.db
            .collection('projects')
            .countDocuments({ organizationId: orgId })
        : Promise.resolve(0),
    ]);

    const userMap = new Map<string, { email: string | null; name: string | null }>();
    if (this.connection?.db && members.length > 0) {
      const users = await this.connection.db
        .collection<{ _id: Types.ObjectId; email?: string; name?: string }>('users')
        .find(
          { _id: { $in: members.map((m) => m.userId) } },
          { projection: { email: 1, name: 1 } },
        )
        .toArray();
      for (const u of users) {
        userMap.set(u._id.toString(), {
          email: u.email ?? null,
          name: u.name ?? null,
        });
      }
    }

    const now = Date.now();
    const mappedInvites: OrganizationInviteView[] = invites.map((inv) => ({
      id: inv._id.toString(),
      organizationId: inv.organizationId.toString(),
      email: inv.email,
      role: inv.role,
      status:
        inv.status === 'pending' && inv.expiresAt.getTime() <= now
          ? 'expired'
          : inv.status,
      invitedBy: inv.invitedBy.toString(),
      expiresAt: inv.expiresAt.toISOString(),
      acceptedAt: inv.acceptedAt ? inv.acceptedAt.toISOString() : null,
      revokedAt: inv.revokedAt ? inv.revokedAt.toISOString() : null,
      createdAt: inv.createdAt.toISOString(),
    }));

    return {
      organization: {
        id: org._id.toString(),
        name: org.name,
        slug: org.slug,
        description: org.description,
        ownerId: org.ownerId.toString(),
        role: member.role,
        permissions: ROLE_PERMISSIONS[member.role],
        memberCount: members.length,
        projectCount,
        createdAt: org.createdAt.toISOString(),
        updatedAt: org.updatedAt.toISOString(),
      },
      members: members.map((m): OrganizationMemberView => {
        const uid = m.userId.toString();
        const profile = userMap.get(uid);
        return {
          id: m._id.toString(),
          organizationId: m.organizationId.toString(),
          userId: uid,
          email: profile?.email ?? null,
          name: profile?.name ?? null,
          role: m.role,
          permissions: ROLE_PERMISSIONS[m.role],
          joinedAt: m.joinedAt.toISOString(),
        };
      }),
      invites: mappedInvites,
    };
  }

  async update(
    userId: string,
    organizationId: string,
    dto: UpdateOrganizationDto,
  ): Promise<OrganizationView> {
    const { org, member } = await this.requireMembership(userId, organizationId, 'ADMIN');
    if (dto.name !== undefined) org.name = dto.name.trim();
    if (dto.description !== undefined) org.description = dto.description.trim();
    const saved = await org.save();

    await this.logAudit({
      organizationId: saved._id,
      actorUserId: userId,
      action: 'organization.updated',
      metadata: { name: saved.name },
    });

    const [memberCount, projectCount] = await Promise.all([
      this.memberModel.countDocuments({ organizationId: saved._id }).exec(),
      this.connection?.db
        ? this.connection.db
            .collection('projects')
            .countDocuments({ organizationId: saved._id, status: 'active' })
        : Promise.resolve(0),
    ]);

    return {
      id: saved._id.toString(),
      name: saved.name,
      slug: saved.slug,
      description: saved.description,
      ownerId: saved.ownerId.toString(),
      role: member.role,
      permissions: ROLE_PERMISSIONS[member.role],
      memberCount,
      projectCount,
      createdAt: saved.createdAt.toISOString(),
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  async createInvite(
    userId: string,
    organizationId: string,
    dto: InviteMemberDto,
  ): Promise<CreateInviteResult> {
    const { org, member: actor } = await this.requireMembership(
      userId,
      organizationId,
      'ADMIN',
    );
    if (dto.role === 'ADMIN' && actor.role !== 'OWNER') {
      throw new ForbiddenException(
        'Only the organization owner can invite new ADMIN members.',
      );
    }

    const normalizedEmail = dto.email.trim().toLowerCase();

    if (this.connection?.db) {
      const existingUser = await this.connection.db
        .collection<{ _id: Types.ObjectId }>('users')
        .findOne({ email: normalizedEmail }, { projection: { _id: 1 } });
      if (existingUser) {
        const existingMember = await this.memberModel
          .findOne({ organizationId: org._id, userId: existingUser._id })
          .exec();
        if (existingMember) {
          throw new ConflictException('That user is already a member of this organization.');
        }
      }
    }

    const existingPending = await this.inviteModel
      .findOne({
        organizationId: org._id,
        email: normalizedEmail,
        status: 'pending',
        expiresAt: { $gt: new Date() },
      })
      .exec();
    if (existingPending) {
      throw new ConflictException('A pending invitation already exists for this email.');
    }

    const rawToken = `grinv_${randomBytes(24).toString('base64url')}`;
    const tokenHash = hashInviteToken(rawToken);
    const expiresInDays = dto.expiresInDays ?? 7;
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const saved = await this.inviteModel.create({
      organizationId: org._id,
      email: normalizedEmail,
      role: dto.role,
      tokenHash,
      status: 'pending',
      invitedBy: new Types.ObjectId(userId),
      expiresAt,
      acceptedAt: null,
      acceptedBy: null,
      revokedAt: null,
    });

    // Attempt secure SMTP delivery. Never log the raw token or full accept URL.
    let emailStatus: CreateInviteResult['emailStatus'] = 'not_configured';
    if (this.emailProvider) {
      const acceptUrl = `${this.appUrl}/?invite=${encodeURIComponent(rawToken)}#/team`;
      const safeOrgName = escapeHtml(org.name);
      const safeRole = escapeHtml(dto.role);
      const sendResult = await this.emailProvider.sendEmail({
        to: normalizedEmail,
        subject: `Invitation to join ${org.name} on Ghost Request`,
        text: [
          `You have been invited to join "${org.name}" on Ghost Request as ${dto.role}.`,
          '',
          `Accept your invitation within ${expiresInDays} day(s):`,
          acceptUrl,
          '',
          `If you prefer to paste the token manually on the Team page, use:`,
          rawToken,
          '',
          'This link can only be used once and must be accepted using this email address.',
        ].join('\n'),
        html: [
          `<p>You have been invited to join <strong>${safeOrgName}</strong> on Ghost Request with the role <strong>${safeRole}</strong>.</p>`,
          `<p><a href="${escapeHtml(acceptUrl)}">Accept invitation</a></p>`,
          `<p style="color:#666;font-size:12px;">This one-time invitation expires in ${expiresInDays} day(s) and can only be accepted with this email address.</p>`,
        ].join('\n'),
      });

      if (sendResult.sent) {
        emailStatus = 'sent';
      } else {
        emailStatus = sendResult.configured ? 'failed' : 'not_configured';
        if (this.isProduction) {
          await this.inviteModel.deleteOne({ _id: saved._id }).exec();
          throw new ServiceUnavailableException(
            'Invitation email could not be delivered. Verify SMTP configuration and retry.',
          );
        }
      }
    } else if (this.isProduction) {
      await this.inviteModel.deleteOne({ _id: saved._id }).exec();
      throw new ServiceUnavailableException(
        'Invitation email delivery is not configured on this server.',
      );
    }

    await this.logAudit({
      organizationId: org._id,
      actorUserId: userId,
      action: 'member.invited',
      targetEmail: normalizedEmail,
      metadata: {
        role: dto.role,
        expiresAt: expiresAt.toISOString(),
        emailStatus,
      },
    });

    const result: CreateInviteResult = {
      invite: {
        id: saved._id.toString(),
        organizationId: saved.organizationId.toString(),
        email: saved.email,
        role: saved.role,
        status: saved.status,
        invitedBy: saved.invitedBy.toString(),
        expiresAt: saved.expiresAt.toISOString(),
        acceptedAt: null,
        revokedAt: null,
        createdAt: saved.createdAt.toISOString(),
      },
      emailSent: emailStatus === 'sent',
      emailStatus,
    };

    // Only return the one-time token as a local/non-production fallback when SMTP is unavailable.
    if (emailStatus !== 'sent' && !this.isProduction) {
      result.inviteToken = rawToken;
    }

    return result;
  }

  async acceptInvite(
    userId: string,
    userEmail: string,
    rawToken: string,
  ): Promise<{ organizationId: string; role: OrganizationRole }> {
    const normalizedEmail = userEmail.trim().toLowerCase();
    const tokenHash = hashInviteToken(rawToken.trim());
    const invite = await this.inviteModel
      .findOne({ tokenHash })
      .select('+tokenHash')
      .exec();

    if (!invite || invite.status !== 'pending') {
      throw new BadRequestException('Invitation token is invalid or no longer active.');
    }
    if (invite.expiresAt.getTime() <= Date.now()) {
      invite.status = 'expired';
      await invite.save();
      throw new BadRequestException('Invitation token has expired.');
    }
    if (invite.email.toLowerCase() !== normalizedEmail) {
      throw new ForbiddenException(
        'This invitation was issued to a different email address.',
      );
    }

    const userObjId = new Types.ObjectId(userId);
    const now = new Date();

    // Atomically claim the pending invitation so concurrent requests cannot reuse it.
    if (typeof this.inviteModel.findOneAndUpdate === 'function') {
      const claimed = await this.inviteModel
        .findOneAndUpdate(
          {
            _id: invite._id,
            status: 'pending',
            email: normalizedEmail,
            expiresAt: { $gt: now },
          },
          {
            $set: {
              status: 'accepted',
              acceptedAt: now,
              acceptedBy: userObjId,
            },
          },
          { new: true },
        )
        .exec();
      if (!claimed) {
        throw new BadRequestException('Invitation token is invalid or has already been used.');
      }
    } else {
      invite.status = 'accepted';
      invite.acceptedAt = now;
      invite.acceptedBy = userObjId;
      await invite.save();
    }

    const existingMember = await this.memberModel
      .findOne({ organizationId: invite.organizationId, userId: userObjId })
      .exec();

    if (!existingMember) {
      await this.memberModel.create({
        organizationId: invite.organizationId,
        userId: userObjId,
        role: invite.role,
        invitedBy: invite.invitedBy,
        joinedAt: now,
      });
    }

    await this.logAudit({
      organizationId: invite.organizationId,
      actorUserId: userId,
      action: 'member.joined',
      targetUserId: userId,
      targetEmail: normalizedEmail,
      metadata: { role: invite.role },
    });

    return {
      organizationId: invite.organizationId.toString(),
      role: existingMember?.role ?? invite.role,
    };
  }

  async revokeInvite(
    userId: string,
    organizationId: string,
    inviteId: string,
  ): Promise<{ id: string; status: string }> {
    const { org } = await this.requireMembership(userId, organizationId, 'ADMIN');
    if (!Types.ObjectId.isValid(inviteId)) {
      throw new NotFoundException('Invitation not found.');
    }
    const invite = await this.inviteModel
      .findOne({ _id: new Types.ObjectId(inviteId), organizationId: org._id })
      .exec();
    if (!invite) {
      throw new NotFoundException('Invitation not found.');
    }
    if (invite.status === 'accepted') {
      throw new BadRequestException('Accepted invitations cannot be revoked.');
    }
    invite.status = 'revoked';
    invite.revokedAt = new Date();
    await invite.save();

    await this.logAudit({
      organizationId: org._id,
      actorUserId: userId,
      action: 'invite.revoked',
      targetEmail: invite.email,
    });

    return { id: invite._id.toString(), status: invite.status };
  }

  async updateMemberRole(
    userId: string,
    organizationId: string,
    memberId: string,
    dto: UpdateMemberRoleDto,
  ): Promise<{ id: string; userId: string; role: OrganizationRole }> {
    const { org, member: actor } = await this.requireMembership(
      userId,
      organizationId,
      'ADMIN',
    );
    if (!Types.ObjectId.isValid(memberId)) {
      throw new NotFoundException('Member not found.');
    }
    const target = await this.memberModel
      .findOne({ _id: new Types.ObjectId(memberId), organizationId: org._id })
      .exec();
    if (!target) {
      throw new NotFoundException('Member not found.');
    }
    if (target.role === 'OWNER') {
      throw new ForbiddenException('The organization owner role cannot be reassigned.');
    }
    if ((dto.role === 'ADMIN' || target.role === 'ADMIN') && actor.role !== 'OWNER') {
      throw new ForbiddenException(
        'Only the organization owner can grant or modify ADMIN roles.',
      );
    }

    const previousRole = target.role;
    target.role = dto.role;
    await target.save();

    await this.logAudit({
      organizationId: org._id,
      actorUserId: userId,
      action: 'member.role_updated',
      targetUserId: target.userId.toString(),
      metadata: { previousRole, newRole: dto.role },
    });

    return {
      id: target._id.toString(),
      userId: target.userId.toString(),
      role: target.role,
    };
  }

  async removeMember(
    userId: string,
    organizationId: string,
    memberId: string,
  ): Promise<{ removed: boolean; userId: string }> {
    const { org, member: actor } = await this.requireMembership(
      userId,
      organizationId,
      'ADMIN',
    );
    if (!Types.ObjectId.isValid(memberId)) {
      throw new NotFoundException('Member not found.');
    }
    const target = await this.memberModel
      .findOne({ _id: new Types.ObjectId(memberId), organizationId: org._id })
      .exec();
    if (!target) {
      throw new NotFoundException('Member not found.');
    }
    if (target.role === 'OWNER') {
      throw new ForbiddenException('The organization owner cannot be removed.');
    }
    if (target.role === 'ADMIN' && actor.role !== 'OWNER') {
      throw new ForbiddenException('Only the organization owner can remove ADMIN members.');
    }

    await this.memberModel.deleteOne({ _id: target._id }).exec();

    await this.logAudit({
      organizationId: org._id,
      actorUserId: userId,
      action: 'member.removed',
      targetUserId: target.userId.toString(),
      metadata: { previousRole: target.role },
    });

    return { removed: true, userId: target.userId.toString() };
  }

  async listAuditLogs(userId: string, organizationId: string, limit = 50) {
    const { org } = await this.requireMembership(userId, organizationId, 'ADMIN');
    const safeLimit = Math.max(1, Math.min(limit, 200));
    const logs = await this.auditLogModel
      .find({ organizationId: org._id })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .exec();

    return {
      items: logs.map((l) => ({
        id: l._id.toString(),
        organizationId: l.organizationId.toString(),
        actorUserId: l.actorUserId.toString(),
        action: l.action,
        targetUserId: l.targetUserId ? l.targetUserId.toString() : null,
        targetEmail: l.targetEmail ?? null,
        metadata: l.metadata ?? null,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  }
}
