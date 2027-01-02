import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { type Connection, Model, Types } from 'mongoose';
import {
  hasRequiredRole,
  type OrganizationRole,
} from '../organizations/schemas/organization-member.schema.js';
import type { CreateProjectDto } from './dto/create-project.dto.js';
import type { ListProjectsQueryDto } from './dto/list-projects-query.dto.js';
import type { UpdateProjectDto } from './dto/update-project.dto.js';
import { Project, ProjectDocument, ProjectStatus } from './schemas/project.schema.js';

export interface ProjectView {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  organizationId: string | null;
  environments: string[];
  status: ProjectStatus;
  archivedAt: string | null;
  slowTraceThresholdMs: number | null;
  traceRetentionDays: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectHealthSummary {
  id: string;
  name: string;
  status: ProjectStatus;
  organizationId: string | null;
  environments: string[];
  role: OrganizationRole;
  traces24h: number;
  errorRate24h: number;
  openIssues: number;
  activeIncidents: number;
  activeApiKeys: number;
  healthStatus: 'healthy' | 'degraded' | 'critical' | 'no_data';
}

export interface PaginatedProjectsView {
  items: ProjectView[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function normalizeEnvironments(raw?: string[]): string[] {
  if (!raw || raw.length === 0) {
    return ['production', 'staging', 'development'];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = item.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.length > 0 ? out : ['production', 'staging', 'development'];
}

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(Project.name)
    private readonly projectModel: Model<ProjectDocument>,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  toView(doc: ProjectDocument): ProjectView {
    return {
      id: doc._id.toString(),
      name: doc.name,
      slug: doc.slug,
      description: doc.description,
      ownerId: doc.ownerId.toString(),
      organizationId: doc.organizationId ? doc.organizationId.toString() : null,
      environments:
        Array.isArray(doc.environments) && doc.environments.length > 0
          ? doc.environments
          : ['production', 'staging', 'development'],
      status: doc.status,
      archivedAt: doc.archivedAt ? doc.archivedAt.toISOString() : null,
      slowTraceThresholdMs: doc.slowTraceThresholdMs ?? null,
      traceRetentionDays: doc.traceRetentionDays ?? null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  private slugify(name: string): string {
    const base = name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64);
    const suffix = randomBytes(2).toString('hex');
    return `${base || 'project'}-${suffix}`;
  }

  private async getUserOrgRoles(
    userId: string,
  ): Promise<Map<string, OrganizationRole>> {
    const roles = new Map<string, OrganizationRole>();
    if (!this.connection?.db || !Types.ObjectId.isValid(userId)) {
      return roles;
    }
    const members = await this.connection.db
      .collection<{ organizationId: Types.ObjectId; role: OrganizationRole }>(
        'organization_members',
      )
      .find(
        { userId: new Types.ObjectId(userId) },
        { projection: { organizationId: 1, role: 1 } },
      )
      .toArray();
    for (const m of members) {
      roles.set(m.organizationId.toString(), m.role);
    }
    return roles;
  }

  private async assertOrgMembership(
    userId: string,
    organizationId: string,
    minRole: OrganizationRole,
  ): Promise<void> {
    if (!this.connection?.db) {
      throw new ForbiddenException('Organization membership could not be verified.');
    }
    const member = await this.connection.db
      .collection<{ role: OrganizationRole }>('organization_members')
      .findOne({
        organizationId: new Types.ObjectId(organizationId),
        userId: new Types.ObjectId(userId),
      });
    if (!member) {
      throw new NotFoundException('Organization not found.');
    }
    if (!hasRequiredRole(member.role, minRole)) {
      throw new ForbiddenException(
        `This action requires at least ${minRole} role in the organization.`,
      );
    }
  }

  async create(ownerId: string, dto: CreateProjectDto): Promise<ProjectView> {
    let orgObjectId: Types.ObjectId | null = null;
    if (dto.organizationId) {
      await this.assertOrgMembership(ownerId, dto.organizationId, 'ADMIN');
      orgObjectId = new Types.ObjectId(dto.organizationId);
    }

    const created = new this.projectModel({
      name: dto.name.trim(),
      slug: this.slugify(dto.name),
      description: (dto.description ?? '').trim(),
      ownerId: new Types.ObjectId(ownerId),
      organizationId: orgObjectId,
      environments: normalizeEnvironments(dto.environments),
      status: 'active',
      archivedAt: null,
    });
    const saved = await created.save();
    return this.toView(saved);
  }

  async list(
    userId: string,
    query: ListProjectsQueryDto,
  ): Promise<PaginatedProjectsView> {
    const userObjId = new Types.ObjectId(userId);
    const orgRoles = await this.getUserOrgRoles(userId);
    const orgObjectIds = Array.from(orgRoles.keys())
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    const filter: Record<string, unknown> =
      orgObjectIds.length > 0
        ? {
            $or: [
              { ownerId: userObjId },
              { organizationId: { $in: orgObjectIds } },
            ],
          }
        : { ownerId: userObjId };

    if (query.status !== 'all') {
      filter.status = query.status;
    }

    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.projectModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.projectModel.countDocuments(filter).exec(),
    ]);

    return {
      items: docs.map((doc) => this.toView(doc)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async assertOwnedProject(
    ownerId: string,
    projectId: string,
  ): Promise<ProjectDocument> {
    if (!Types.ObjectId.isValid(projectId)) {
      throw new NotFoundException('Project not found.');
    }
    const project = await this.projectModel
      .findOne({
        _id: new Types.ObjectId(projectId),
        ownerId: new Types.ObjectId(ownerId),
      })
      .exec();

    if (!project) {
      throw new NotFoundException('Project not found.');
    }
    return project;
  }

  /**
   * Checks whether the caller owns the project directly OR holds at least `minRole`
   * in the project's organization. Preserves single-owner compatibility seamlessly.
   */
  async assertProjectAccess(
    userId: string,
    projectId: string,
    minRole: OrganizationRole = 'VIEWER',
  ): Promise<{ project: ProjectDocument; role: OrganizationRole }> {
    if (!Types.ObjectId.isValid(projectId)) {
      throw new NotFoundException('Project not found.');
    }
    if (typeof this.projectModel.findById !== 'function') {
      const project = await this.assertOwnedProject(userId, projectId);
      return { project, role: 'OWNER' };
    }
    const project = await this.projectModel.findById(new Types.ObjectId(projectId)).exec();
    if (!project) {
      throw new NotFoundException('Project not found.');
    }

    if (project.ownerId.toString() === userId) {
      return { project, role: 'OWNER' };
    }

    if (project.organizationId && this.connection?.db) {
      const member = await this.connection.db
        .collection<{ role: OrganizationRole }>('organization_members')
        .findOne({
          organizationId: project.organizationId,
          userId: new Types.ObjectId(userId),
        });
      if (member) {
        if (!hasRequiredRole(member.role, minRole)) {
          throw new ForbiddenException(
            `This action requires at least ${minRole} role.`,
          );
        }
        return { project, role: member.role };
      }
    }

    throw new NotFoundException('Project not found.');
  }

  async getSummaries(userId: string): Promise<ProjectHealthSummary[]> {
    const userObjId = new Types.ObjectId(userId);
    const orgRoles = await this.getUserOrgRoles(userId);
    const orgObjectIds = Array.from(orgRoles.keys())
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    const filter: Record<string, unknown> =
      orgObjectIds.length > 0
        ? {
            $or: [
              { ownerId: userObjId },
              { organizationId: { $in: orgObjectIds } },
            ],
          }
        : { ownerId: userObjId };

    const projects = await this.projectModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(100)
      .exec();

    if (projects.length === 0) return [];

    const db = this.connection?.db;
    const projectIds = projects.map((p) => p._id);
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const traceStatsMap = new Map<string, { total: number; errors: number }>();
    const issueMap = new Map<string, number>();
    const incidentMap = new Map<string, number>();
    const apiKeyMap = new Map<string, number>();

    if (db) {
      const [traceStats, issueStats, incidentStats, keyStats] = await Promise.all([
        db
          .collection('traces')
          .aggregate<{ _id: Types.ObjectId; total: number; errors: number }>([
            { $match: { projectId: { $in: projectIds }, startedAt: { $gte: since24h } } },
            {
              $group: {
                _id: '$projectId',
                total: { $sum: 1 },
                errors: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $eq: ['$status', 'error'] },
                          { $gte: ['$statusCode', 500] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ])
          .toArray(),
        db
          .collection('issues')
          .aggregate<{ _id: Types.ObjectId; count: number }>([
            {
              $match: {
                projectId: { $in: projectIds },
                status: { $in: ['open', 'investigating', 'regressed'] },
              },
            },
            { $group: { _id: '$projectId', count: { $sum: 1 } } },
          ])
          .toArray(),
        db
          .collection('incidents')
          .aggregate<{ _id: Types.ObjectId; count: number }>([
            {
              $match: {
                projectId: { $in: projectIds },
                status: { $in: ['open', 'investigating', 'identified', 'monitoring'] },
              },
            },
            { $group: { _id: '$projectId', count: { $sum: 1 } } },
          ])
          .toArray(),
        db
          .collection('api_keys')
          .aggregate<{ _id: Types.ObjectId; count: number }>([
            { $match: { projectId: { $in: projectIds }, status: 'active' } },
            { $group: { _id: '$projectId', count: { $sum: 1 } } },
          ])
          .toArray(),
      ]);

      for (const r of traceStats) {
        traceStatsMap.set(r._id.toString(), { total: r.total, errors: r.errors });
      }
      for (const r of issueStats) issueMap.set(r._id.toString(), r.count);
      for (const r of incidentStats) incidentMap.set(r._id.toString(), r.count);
      for (const r of keyStats) apiKeyMap.set(r._id.toString(), r.count);
    }

    return projects.map((p) => {
      const id = p._id.toString();
      const orgId = p.organizationId ? p.organizationId.toString() : null;
      const role: OrganizationRole =
        p.ownerId.toString() === userId
          ? 'OWNER'
          : (orgId ? orgRoles.get(orgId) : undefined) ?? 'VIEWER';
      const ts = traceStatsMap.get(id) ?? { total: 0, errors: 0 };
      const errorRate24h = ts.total > 0 ? Number(((ts.errors / ts.total) * 100).toFixed(2)) : 0;
      const openIssues = issueMap.get(id) ?? 0;
      const activeIncidents = incidentMap.get(id) ?? 0;
      const activeApiKeys = apiKeyMap.get(id) ?? 0;

      let healthStatus: ProjectHealthSummary['healthStatus'] = 'healthy';
      if (ts.total === 0 && activeIncidents === 0 && openIssues === 0) {
        healthStatus = 'no_data';
      } else if (activeIncidents > 0 || errorRate24h >= 10) {
        healthStatus = 'critical';
      } else if (errorRate24h >= 2 || openIssues > 0) {
        healthStatus = 'degraded';
      }

      return {
        id,
        name: p.name,
        status: p.status,
        organizationId: orgId,
        environments:
          Array.isArray(p.environments) && p.environments.length > 0
            ? p.environments
            : ['production', 'staging', 'development'],
        role,
        traces24h: ts.total,
        errorRate24h,
        openIssues,
        activeIncidents,
        activeApiKeys,
        healthStatus,
      };
    });
  }

  async findOne(userId: string, projectId: string): Promise<ProjectView> {
    const { project } = await this.assertProjectAccess(userId, projectId, 'VIEWER');
    return this.toView(project);
  }

  async update(
    userId: string,
    projectId: string,
    dto: UpdateProjectDto,
  ): Promise<ProjectView> {
    const { project } = await this.assertProjectAccess(userId, projectId, 'DEVELOPER');
    if (dto.name !== undefined) {
      project.name = dto.name.trim();
    }
    if (dto.description !== undefined) {
      project.description = dto.description.trim();
    }
    if (dto.slowTraceThresholdMs !== undefined) {
      project.slowTraceThresholdMs = dto.slowTraceThresholdMs;
    }
    if (dto.traceRetentionDays !== undefined) {
      project.traceRetentionDays = dto.traceRetentionDays;
    }
    if (dto.environments !== undefined) {
      project.environments = normalizeEnvironments(dto.environments);
    }
    if (dto.organizationId !== undefined) {
      if (project.ownerId.toString() !== userId) {
        throw new ForbiddenException(
          'Only the project owner can change or unlink its organization.',
        );
      }
      if (dto.organizationId === null) {
        project.organizationId = null;
      } else {
        await this.assertOrgMembership(userId, dto.organizationId, 'ADMIN');
        project.organizationId = new Types.ObjectId(dto.organizationId);
      }
    }
    const saved = await project.save();
    return this.toView(saved);
  }

  async archive(userId: string, projectId: string): Promise<ProjectView> {
    const { project } = await this.assertProjectAccess(userId, projectId, 'ADMIN');
    if (project.status !== 'archived') {
      project.status = 'archived';
      project.archivedAt = new Date();
      await project.save();
    }
    return this.toView(project);
  }
}
