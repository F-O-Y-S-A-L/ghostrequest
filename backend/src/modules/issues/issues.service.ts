import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, SortOrder, Types } from 'mongoose';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  CreateDetectionRuleDto,
  ListIssuesQueryDto,
  RunDetectionDto,
  UpdateDetectionRuleDto,
  UpdateIssueStatusDto,
} from './dto/issues.dto.js';
import {
  IssueDetectionService,
  type DetectionRunSummary,
} from './issue-detection.service.js';
import {
  DetectionRule,
  DetectionRuleDocument,
  type DetectionRuleType,
  type DetectionThresholds,
} from './schemas/detection-rule.schema.js';
import {
  Issue,
  IssueDocument,
  type IssueCategory,
  type IssueDeploymentCorrelation,
  type IssueEvidence,
  type IssuePriorityFactors,
  type IssueSeverity,
  type IssueStatus,
  type IssueType,
} from './schemas/issue.schema.js';

export interface IssueView {
  id: string;
  projectId: string;
  fingerprint: string;
  issueType: IssueType;
  category: IssueCategory;
  severity: IssueSeverity;
  priorityScore: number;
  priorityFactors: IssuePriorityFactors | null;
  status: IssueStatus;
  title: string;
  summary: string;
  environment: string;
  serviceName: string | null;
  endpoint: string | null;
  affectedServices: string[];
  affectedEnvironments: string[];
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastEvaluatedAt: string;
  resolvedAt: string | null;
  reopenedAt: string | null;
  ruleId: string | null;
  linkedErrorGroupIds: string[];
  sampleTraceIds: string[];
  deploymentCorrelation: IssueDeploymentCorrelation | null;
  evidence: IssueEvidence;
  statusHistory: Array<{
    fromStatus: IssueStatus | null;
    toStatus: IssueStatus;
    reason: string;
    changedAt: string;
    actorId: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface DetectionRuleView {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  description: string;
  ruleType: DetectionRuleType;
  enabled: boolean;
  environment: string | null;
  serviceName: string | null;
  evaluationWindowMinutes: number;
  baselineWindowMinutes: number;
  evaluationIntervalMinutes: number;
  cooldownMinutes: number;
  thresholds: DetectionThresholds;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
  isLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class IssuesService {
  constructor(
    @InjectModel(Issue.name) private readonly issueModel: Model<IssueDocument>,
    @InjectModel(DetectionRule.name)
    private readonly ruleModel: Model<DetectionRuleDocument>,
    private readonly projectsService: ProjectsService,
    private readonly detectionService: IssueDetectionService,
  ) {}

  toIssueView(doc: IssueDocument): IssueView {
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      fingerprint: doc.fingerprint,
      issueType: doc.issueType,
      category: doc.category,
      severity: doc.severity,
      priorityScore: doc.priorityScore,
      priorityFactors: doc.priorityFactors ?? null,
      status: doc.status,
      title: doc.title,
      summary: doc.summary,
      environment: doc.environment,
      serviceName: doc.serviceName ?? null,
      endpoint: doc.endpoint ?? null,
      affectedServices: doc.affectedServices ?? [],
      affectedEnvironments: doc.affectedEnvironments ?? [],
      occurrenceCount: doc.occurrenceCount,
      firstSeenAt: doc.firstSeenAt.toISOString(),
      lastSeenAt: doc.lastSeenAt.toISOString(),
      lastEvaluatedAt: doc.lastEvaluatedAt.toISOString(),
      resolvedAt: doc.resolvedAt ? doc.resolvedAt.toISOString() : null,
      reopenedAt: doc.reopenedAt ? doc.reopenedAt.toISOString() : null,
      ruleId: doc.ruleId ? doc.ruleId.toString() : null,
      linkedErrorGroupIds: doc.linkedErrorGroupIds ?? [],
      sampleTraceIds: doc.sampleTraceIds ?? [],
      deploymentCorrelation: doc.deploymentCorrelation ?? null,
      evidence: doc.evidence,
      statusHistory: (doc.statusHistory ?? []).map((h) => ({
        fromStatus: h.fromStatus ?? null,
        toStatus: h.toStatus,
        reason: h.reason,
        changedAt:
          h.changedAt instanceof Date
            ? h.changedAt.toISOString()
            : String(h.changedAt),
        actorId: h.actorId ?? null,
      })),
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  toRuleView(doc: DetectionRuleDocument): DetectionRuleView {
    const now = Date.now();
    const isLocked = Boolean(
      doc.lockExpiresAt && doc.lockExpiresAt.getTime() > now,
    );
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      ownerId: doc.ownerId.toString(),
      name: doc.name,
      description: doc.description ?? '',
      ruleType: doc.ruleType,
      enabled: doc.enabled,
      environment: doc.environment ?? null,
      serviceName: doc.serviceName ?? null,
      evaluationWindowMinutes: doc.evaluationWindowMinutes,
      baselineWindowMinutes: doc.baselineWindowMinutes,
      evaluationIntervalMinutes: doc.evaluationIntervalMinutes,
      cooldownMinutes: doc.cooldownMinutes,
      thresholds: doc.thresholds ?? {},
      lastEvaluatedAt: doc.lastEvaluatedAt
        ? doc.lastEvaluatedAt.toISOString()
        : null,
      lastTriggeredAt: doc.lastTriggeredAt
        ? doc.lastTriggeredAt.toISOString()
        : null,
      isLocked,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  async listIssues(ownerId: string, query: ListIssuesQueryDto) {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );

    const projectFilter: Record<string, unknown> = { projectId: project._id };
    const filter: Record<string, unknown> = { projectId: project._id };

    if (query.status) filter.status = query.status;
    if (query.severity) filter.severity = query.severity;
    if (query.category) filter.category = query.category;
    if (query.issueType) filter.issueType = query.issueType;
    if (query.serviceName) filter.affectedServices = query.serviceName.trim();
    if (query.environment) {
      filter.environment = query.environment.trim().toLowerCase();
    }
    if (query.search && query.search.trim()) {
      const pattern = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [
        { title: pattern },
        { summary: pattern },
        { serviceName: pattern },
        { endpoint: pattern },
        { fingerprint: pattern },
      ];
    }

    const sortDir: SortOrder = query.sortOrder === 'asc' ? 1 : -1;
    const sort: Record<string, SortOrder> = {
      [query.sortBy]: sortDir,
      lastSeenAt: -1,
      _id: sortDir,
    };
    const skip = (query.page - 1) * query.limit;

    const [docs, total, services, environments, summaryAgg] = await Promise.all([
      this.issueModel
        .find(filter)
        .sort(sort)
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.issueModel.countDocuments(filter).exec(),
      this.issueModel.distinct('affectedServices', projectFilter).exec(),
      this.issueModel.distinct('environment', projectFilter).exec(),
      this.issueModel
        .aggregate<{
          _id: { status: IssueStatus; severity: IssueSeverity };
          count: number;
        }>([
          {
            $match: {
              projectId: project._id,
              ...(query.environment
                ? { environment: query.environment.trim().toLowerCase() }
                : {}),
            },
          },
          {
            $group: {
              _id: { status: '$status', severity: '$severity' },
              count: { $sum: 1 },
            },
          },
        ])
        .exec(),
    ]);

    const summary = {
      open: 0,
      investigating: 0,
      resolved: 0,
      ignored: 0,
      openCritical: 0,
      openHigh: 0,
      openMedium: 0,
      openLow: 0,
    };
    for (const row of summaryAgg) {
      if (row._id.status in summary) {
        summary[row._id.status] += row.count;
      }
      if (row._id.status === 'open') {
        if (row._id.severity === 'critical') summary.openCritical += row.count;
        if (row._id.severity === 'high') summary.openHigh += row.count;
        if (row._id.severity === 'medium') summary.openMedium += row.count;
        if (row._id.severity === 'low') summary.openLow += row.count;
      }
    }

    return {
      items: docs.map((d) => this.toIssueView(d)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      summary,
      facets: {
        services: (services as string[]).filter(Boolean).sort(),
        environments: (environments as string[]).filter(Boolean).sort(),
      },
    };
  }

  async getIssueDetail(
    ownerId: string,
    projectId: string,
    issueId: string,
  ): Promise<IssueView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      projectId,
    );
    if (!Types.ObjectId.isValid(issueId)) {
      throw new NotFoundException('Issue not found.');
    }
    const issue = await this.issueModel
      .findOne({ _id: new Types.ObjectId(issueId), projectId: project._id })
      .exec();
    if (!issue) {
      throw new NotFoundException('Issue not found.');
    }
    return this.toIssueView(issue);
  }

  async updateIssueStatus(
    ownerId: string,
    issueId: string,
    dto: UpdateIssueStatusDto,
  ): Promise<IssueView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      dto.projectId,
    );
    if (!Types.ObjectId.isValid(issueId)) {
      throw new NotFoundException('Issue not found.');
    }
    const issue = await this.issueModel
      .findOne({ _id: new Types.ObjectId(issueId), projectId: project._id })
      .exec();
    if (!issue) {
      throw new NotFoundException('Issue not found.');
    }

    const fromStatus = issue.status;
    if (fromStatus !== dto.status || dto.reason?.trim()) {
      const now = new Date();
      issue.status = dto.status;
      if (dto.status === 'resolved') {
        issue.resolvedAt = now;
      } else if (dto.status === 'open') {
        issue.resolvedAt = null;
        if (fromStatus === 'resolved') {
          issue.reopenedAt = now;
        }
      }
      issue.statusHistory = [
        ...(issue.statusHistory ?? []).slice(-49),
        {
          fromStatus,
          toStatus: dto.status,
          reason:
            dto.reason?.trim() ||
            `Status updated from ${fromStatus} to ${dto.status}.`,
          changedAt: now,
          actorId: ownerId,
        },
      ];
      await issue.save();
    }

    return this.toIssueView(issue);
  }

  async runDetection(
    ownerId: string,
    dto: RunDetectionDto,
  ): Promise<DetectionRunSummary> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      dto.projectId,
    );
    return this.detectionService.runForProject({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      force: dto.force ?? true,
      environment: dto.environment,
      slowThresholdMs: project.slowTraceThresholdMs ?? 500,
    });
  }

  async listRules(
    ownerId: string,
    projectId: string,
  ): Promise<DetectionRuleView[]> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      projectId,
    );
    await this.detectionService.ensureDefaultRules(
      project._id,
      new Types.ObjectId(ownerId),
    );
    const rules = await this.ruleModel
      .find({ projectId: project._id })
      .sort({ createdAt: 1 })
      .exec();
    return rules.map((r) => this.toRuleView(r));
  }

  async createRule(
    ownerId: string,
    dto: CreateDetectionRuleDto,
  ): Promise<DetectionRuleView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      dto.projectId,
    );
    const created = await this.ruleModel.create({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      name: dto.name.trim(),
      description: dto.description?.trim() ?? '',
      ruleType: dto.ruleType,
      enabled: dto.enabled ?? true,
      environment: dto.environment?.trim().toLowerCase() || null,
      serviceName: dto.serviceName?.trim() || null,
      evaluationWindowMinutes: dto.evaluationWindowMinutes ?? 15,
      baselineWindowMinutes: dto.baselineWindowMinutes ?? 360,
      evaluationIntervalMinutes: dto.evaluationIntervalMinutes ?? 5,
      cooldownMinutes: dto.cooldownMinutes ?? 30,
      thresholds: dto.thresholds ?? {},
      lastEvaluatedAt: null,
      lastTriggeredAt: null,
      lockOwner: null,
      lockExpiresAt: null,
    });
    return this.toRuleView(created);
  }

  async updateRule(
    ownerId: string,
    ruleId: string,
    dto: UpdateDetectionRuleDto,
  ): Promise<DetectionRuleView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      dto.projectId,
    );
    if (!Types.ObjectId.isValid(ruleId)) {
      throw new NotFoundException('Detection rule not found.');
    }

    const existing = await this.ruleModel
      .findOne({ _id: new Types.ObjectId(ruleId), projectId: project._id })
      .exec();
    if (!existing) {
      throw new NotFoundException('Detection rule not found.');
    }

    if (dto.name !== undefined) existing.name = dto.name.trim();
    if (dto.description !== undefined) existing.description = dto.description.trim();
    if (dto.enabled !== undefined) existing.enabled = dto.enabled;
    if (dto.environment !== undefined) {
      existing.environment = dto.environment?.trim().toLowerCase() || null;
    }
    if (dto.serviceName !== undefined) {
      existing.serviceName = dto.serviceName?.trim() || null;
    }
    if (dto.evaluationWindowMinutes !== undefined) {
      existing.evaluationWindowMinutes = dto.evaluationWindowMinutes;
    }
    if (dto.baselineWindowMinutes !== undefined) {
      existing.baselineWindowMinutes = dto.baselineWindowMinutes;
    }
    if (dto.evaluationIntervalMinutes !== undefined) {
      existing.evaluationIntervalMinutes = dto.evaluationIntervalMinutes;
    }
    if (dto.cooldownMinutes !== undefined) {
      existing.cooldownMinutes = dto.cooldownMinutes;
    }
    if (dto.thresholds !== undefined) {
      existing.thresholds = {
        ...(existing.thresholds ?? {}),
        ...dto.thresholds,
      };
      existing.markModified('thresholds');
    }

    const saved = await existing.save();
    return this.toRuleView(saved);
  }

  async deleteRule(
    ownerId: string,
    projectId: string,
    ruleId: string,
  ): Promise<{ deleted: true }> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      projectId,
    );
    if (!Types.ObjectId.isValid(ruleId)) {
      throw new NotFoundException('Detection rule not found.');
    }
    const res = await this.ruleModel
      .findOneAndDelete({
        _id: new Types.ObjectId(ruleId),
        projectId: project._id,
      })
      .exec();
    if (!res) {
      throw new NotFoundException('Detection rule not found.');
    }
    return { deleted: true };
  }
}
