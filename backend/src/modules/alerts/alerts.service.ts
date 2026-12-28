import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, FilterQuery, Model, type PipelineStage, Types } from 'mongoose';
import {
  ErrorGroup,
  ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AlertSeverity } from '../notifications/schemas/notification.schema.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import {
  CreateAlertRuleDto,
  ListAlertEventsQueryDto,
  UpdateAlertRuleDto,
} from './dto/alerts.dto.js';
import { AlertEvent, AlertEventDocument } from './schemas/alert-event.schema.js';
import {
  AlertConditionType,
  AlertRule,
  AlertRuleDocument,
} from './schemas/alert-rule.schema.js';

export interface AlertRuleView {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  conditionType: AlertConditionType;
  threshold: number;
  evaluationWindowMinutes: number;
  cooldownMinutes: number;
  environment: string | null;
  severity: AlertSeverity;
  enabled: boolean;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertEventView {
  id: string;
  ruleId: string;
  projectId: string;
  ownerId: string;
  conditionType: AlertConditionType;
  title: string;
  message: string;
  observedValue: number;
  threshold: number;
  environment: string | null;
  severity: AlertSeverity;
  triggeredAt: string;
}

export interface EvaluationSummary {
  evaluatedCount: number;
  triggeredCount: number;
  skippedCooldownCount: number;
  events: AlertEventView[];
}

interface RuleCheckResult {
  triggered: boolean;
  observedValue: number;
  title: string;
  message: string;
}

@Injectable()
export class AlertsService {
  constructor(
    @InjectModel(AlertRule.name)
    private readonly ruleModel: Model<AlertRuleDocument>,
    @InjectModel(AlertEvent.name)
    private readonly eventModel: Model<AlertEventDocument>,
    @InjectModel(Trace.name)
    private readonly traceModel: Model<TraceDocument>,
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    private readonly projectsService: ProjectsService,
    private readonly notificationsService: NotificationsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  private toRuleView(doc: AlertRuleDocument | Record<string, unknown>): AlertRuleView {
    const raw = doc as Record<string, unknown>;
    const toIso = (val: unknown): string | null =>
      val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : null;

    return {
      id: String(raw._id),
      projectId: String(raw.projectId),
      ownerId: String(raw.ownerId),
      name: String(raw.name),
      conditionType: raw.conditionType as AlertConditionType,
      threshold: Number(raw.threshold),
      evaluationWindowMinutes: Number(raw.evaluationWindowMinutes),
      cooldownMinutes: Number(raw.cooldownMinutes),
      environment: raw.environment ? String(raw.environment) : null,
      severity: raw.severity as AlertSeverity,
      enabled: Boolean(raw.enabled),
      lastEvaluatedAt: toIso(raw.lastEvaluatedAt),
      lastTriggeredAt: toIso(raw.lastTriggeredAt),
      createdAt: toIso(raw.createdAt) ?? new Date().toISOString(),
      updatedAt: toIso(raw.updatedAt) ?? new Date().toISOString(),
    };
  }

  private toEventView(doc: AlertEventDocument | Record<string, unknown>): AlertEventView {
    const raw = doc as Record<string, unknown>;
    return {
      id: String(raw._id),
      ruleId: String(raw.ruleId),
      projectId: String(raw.projectId),
      ownerId: String(raw.ownerId),
      conditionType: raw.conditionType as AlertConditionType,
      title: String(raw.title),
      message: String(raw.message),
      observedValue: Number(raw.observedValue),
      threshold: Number(raw.threshold),
      environment: raw.environment ? String(raw.environment) : null,
      severity: raw.severity as AlertSeverity,
      triggeredAt:
        raw.triggeredAt instanceof Date
          ? raw.triggeredAt.toISOString()
          : String(raw.triggeredAt),
    };
  }

  async listRules(ownerId: string, projectId: string): Promise<AlertRuleView[]> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const rules = await this.ruleModel
      .find({ projectId: project._id })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    return rules.map((r) => this.toRuleView(r));
  }

  async createRule(
    ownerId: string,
    dto: CreateAlertRuleDto,
  ): Promise<AlertRuleView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      dto.projectId,
    );

    const created = await this.ruleModel.create({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      name: dto.name.trim(),
      conditionType: dto.conditionType,
      threshold: dto.threshold,
      evaluationWindowMinutes: dto.evaluationWindowMinutes ?? 15,
      cooldownMinutes: dto.cooldownMinutes ?? 30,
      environment: dto.environment?.trim().toLowerCase() || null,
      severity: dto.severity ?? 'warning',
      enabled: dto.enabled ?? true,
      lastEvaluatedAt: null,
      lastTriggeredAt: null,
    });

    return this.toRuleView(created.toObject());
  }

  async updateRule(
    ownerId: string,
    ruleId: string,
    dto: UpdateAlertRuleDto,
  ): Promise<AlertRuleView> {
    if (!Types.ObjectId.isValid(ruleId)) {
      throw new NotFoundException('Alert rule not found.');
    }
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      dto.projectId,
    );

    const update: Record<string, unknown> = {};
    if (dto.name !== undefined) update.name = dto.name.trim();
    if (dto.conditionType !== undefined) update.conditionType = dto.conditionType;
    if (dto.threshold !== undefined) update.threshold = dto.threshold;
    if (dto.evaluationWindowMinutes !== undefined) {
      update.evaluationWindowMinutes = dto.evaluationWindowMinutes;
    }
    if (dto.cooldownMinutes !== undefined) {
      update.cooldownMinutes = dto.cooldownMinutes;
    }
    if (dto.environment !== undefined) {
      update.environment = dto.environment?.trim().toLowerCase() || null;
    }
    if (dto.severity !== undefined) update.severity = dto.severity;
    if (dto.enabled !== undefined) update.enabled = dto.enabled;

    const updated = await this.ruleModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(ruleId),
          projectId: project._id,
          ownerId: new Types.ObjectId(ownerId),
        },
        { $set: update },
        { new: true },
      )
      .lean()
      .exec();

    if (!updated) {
      throw new NotFoundException('Alert rule not found.');
    }

    return this.toRuleView(updated);
  }

  async deleteRule(
    ownerId: string,
    projectId: string,
    ruleId: string,
  ): Promise<{ deleted: true }> {
    if (!Types.ObjectId.isValid(ruleId)) {
      throw new NotFoundException('Alert rule not found.');
    }
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      projectId,
    );

    const deleted = await this.ruleModel
      .findOneAndDelete({
        _id: new Types.ObjectId(ruleId),
        projectId: project._id,
        ownerId: new Types.ObjectId(ownerId),
      })
      .exec();

    if (!deleted) {
      throw new NotFoundException('Alert rule not found.');
    }

    return { deleted: true };
  }

  async listEvents(
    ownerId: string,
    query: ListAlertEventsQueryDto,
  ): Promise<{
    items: AlertEventView[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );
    const filter: FilterQuery<AlertEventDocument> = {
      projectId: project._id,
    };
    if (query.ruleId) {
      if (!Types.ObjectId.isValid(query.ruleId)) {
        throw new BadRequestException('Invalid ruleId.');
      }
      filter.ruleId = new Types.ObjectId(query.ruleId);
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.eventModel
        .find(filter)
        .sort({ triggeredAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.eventModel.countDocuments(filter).exec(),
    ]);

    return {
      items: items.map((e) => this.toEventView(e)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async evaluateProjectRules(
    ownerId: string,
    projectId: string,
    now = new Date(),
  ): Promise<EvaluationSummary> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      projectId,
    );
    const rules = await this.ruleModel
      .find({ projectId: project._id, enabled: true })
      .exec();

    return this.evaluateRulesList(rules, now);
  }

  async evaluateAllEnabledRules(now = new Date()): Promise<EvaluationSummary> {
    const rules = await this.ruleModel.find({ enabled: true }).exec();
    if (!this.connection?.db || rules.length === 0) {
      return this.evaluateRulesList(rules, now);
    }
    const ownerIds = [...new Set(rules.map((r) => r.ownerId.toString()))]
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (ownerIds.length === 0) {
      return { evaluatedCount: 0, triggeredCount: 0, skippedCooldownCount: 0, events: [] };
    }
    const inactiveUsers = await this.connection.db
      .collection<{ _id: Types.ObjectId }>('users')
      .find(
        {
          _id: { $in: ownerIds },
          accountStatus: { $in: ['pending_deletion', 'deleting'] },
        },
        { projection: { _id: 1 } },
      )
      .toArray();
    const inactiveSet = new Set(inactiveUsers.map((u) => u._id.toString()));
    const activeRules = rules.filter((r) => !inactiveSet.has(r.ownerId.toString()));
    return this.evaluateRulesList(activeRules, now);
  }

  private async evaluateRulesList(
    rules: AlertRuleDocument[],
    now: Date,
  ): Promise<EvaluationSummary> {
    let triggeredCount = 0;
    let skippedCooldownCount = 0;
    const events: AlertEventView[] = [];

    for (const rule of rules) {
      const check = await this.checkCondition(rule, now);

      if (!check.triggered) {
        await this.ruleModel
          .updateOne({ _id: rule._id }, { $set: { lastEvaluatedAt: now } })
          .exec();
        continue;
      }

      // Race-safe atomic cooldown lock: only the single caller that passes the
      // cooldown predicate transitions lastTriggeredAt and emits an AlertEvent.
      const cooldownCutoff = new Date(
        now.getTime() - Math.max(0, rule.cooldownMinutes) * 60_000,
      );
      const locked = await this.ruleModel
        .findOneAndUpdate(
          {
            _id: rule._id,
            enabled: true,
            $or: [
              { lastTriggeredAt: null },
              { lastTriggeredAt: { $lte: cooldownCutoff } },
            ],
          },
          {
            $set: {
              lastTriggeredAt: now,
              lastEvaluatedAt: now,
            },
          },
          { new: true },
        )
        .exec();

      if (!locked) {
        skippedCooldownCount += 1;
        continue;
      }

      const event = await this.eventModel.create({
        ruleId: locked._id,
        projectId: locked.projectId,
        ownerId: locked.ownerId,
        conditionType: locked.conditionType,
        title: check.title,
        message: check.message,
        observedValue: check.observedValue,
        threshold: locked.threshold,
        environment: locked.environment,
        severity: locked.severity,
        triggeredAt: now,
      });

      await this.notificationsService.dispatchAlertNotifications({
        projectId: locked.projectId,
        ownerId: locked.ownerId,
        alertEventId: event._id,
        severity: locked.severity,
        title: check.title,
        message: check.message,
      });

      triggeredCount += 1;
      events.push(this.toEventView(event.toObject()));
    }

    return {
      evaluatedCount: rules.length,
      triggeredCount,
      skippedCooldownCount,
      events,
    };
  }

  private async checkCondition(
    rule: AlertRuleDocument,
    now: Date,
  ): Promise<RuleCheckResult> {
    const windowStart = new Date(
      now.getTime() - Math.max(1, rule.evaluationWindowMinutes) * 60_000,
    );
    const envLabel = rule.environment ? ` in ${rule.environment}` : '';

    if (rule.conditionType === 'error_rate' || rule.conditionType === 'error_count') {
      const match: FilterQuery<TraceDocument> = {
        projectId: rule.projectId,
        startedAt: { $gte: windowStart, $lte: now },
      };
      if (rule.environment) {
        match.environment = rule.environment;
      }

      const [stats] = await this.traceModel
        .aggregate<{ total: number; failed: number }>([
          { $match: match },
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              failed: {
                $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] },
              },
            },
          },
        ])
        .exec();

      const total = stats?.total ?? 0;
      const failed = stats?.failed ?? 0;

      if (rule.conditionType === 'error_count') {
        const triggered = failed >= rule.threshold && failed > 0;
        return {
          triggered,
          observedValue: failed,
          title: `${rule.name} triggered`,
          message: `Observed ${failed} failed traces${envLabel} in the last ${rule.evaluationWindowMinutes}m (threshold: ${rule.threshold}).`,
        };
      }

      const errorRate = total > 0 ? Number(((failed / total) * 100).toFixed(2)) : 0;
      const triggered = total > 0 && errorRate >= rule.threshold;
      return {
        triggered,
        observedValue: errorRate,
        title: `${rule.name} triggered`,
        message: `Error rate reached ${errorRate}% (${failed}/${total} traces)${envLabel} over the last ${rule.evaluationWindowMinutes}m (threshold: ${rule.threshold}%).`,
      };
    }

    if (rule.conditionType === 'p95_latency') {
      const match: FilterQuery<TraceDocument> = {
        projectId: rule.projectId,
        startedAt: { $gte: windowStart, $lte: now },
      };
      if (rule.environment) {
        match.environment = rule.environment;
      }

      const [stats] = await this.traceModel
        .aggregate<{ count: number; p95: number[] }>(([
          { $match: match },
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
              p95: {
                $percentile: {
                  input: '$duration',
                  p: [0.95],
                  method: 'approximate',
                },
              },
            },
          },
        ] as unknown) as PipelineStage[])
        .exec();

      const count = stats?.count ?? 0;
      const observed =
        count > 0 && Array.isArray(stats?.p95) && typeof stats.p95[0] === 'number'
          ? Math.round(stats.p95[0])
          : 0;
      const triggered = count > 0 && observed >= rule.threshold;
      return {
        triggered,
        observedValue: observed,
        title: `${rule.name} triggered`,
        message: `p95 latency reached ${observed}ms${envLabel} across ${count} traces in the last ${rule.evaluationWindowMinutes}m (threshold: ${rule.threshold}ms).`,
      };
    }

    if (rule.conditionType === 'new_error_group') {
      const match: FilterQuery<ErrorGroupDocument> = {
        projectId: rule.projectId,
        firstSeenAt: { $gte: windowStart, $lte: now },
      };
      if (rule.environment) {
        match.affectedEnvironments = rule.environment;
      }
      const count = await this.errorGroupModel.countDocuments(match).exec();
      const minimum = Math.max(1, rule.threshold);
      const triggered = count >= minimum;
      return {
        triggered,
        observedValue: count,
        title: `${rule.name} triggered`,
        message: `Detected ${count} new error group${count === 1 ? '' : 's'}${envLabel} in the last ${rule.evaluationWindowMinutes}m (threshold: ${minimum}).`,
      };
    }

    // resolved_error_reappeared
    const match: FilterQuery<ErrorGroupDocument> = {
      projectId: rule.projectId,
      status: 'open',
      reopenedAt: { $gte: windowStart, $lte: now },
    };
    if (rule.environment) {
      match.affectedEnvironments = rule.environment;
    }
    const count = await this.errorGroupModel.countDocuments(match).exec();
    const minimum = Math.max(1, rule.threshold);
    const triggered = count >= minimum;
    return {
      triggered,
      observedValue: count,
      title: `${rule.name} triggered`,
      message: `${count} previously resolved error group${count === 1 ? '' : 's'} reappeared${envLabel} in the last ${rule.evaluationWindowMinutes}m (threshold: ${minimum}).`,
    };
  }
}
