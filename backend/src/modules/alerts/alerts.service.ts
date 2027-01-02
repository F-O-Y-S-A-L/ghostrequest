import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, FilterQuery, Model, type PipelineStage, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import {
  ServiceDependency,
  type ServiceDependencyDocument,
} from '../architecture/schemas/service-dependency.schema.js';
import {
  ErrorGroup,
  ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import { Issue, type IssueDocument } from '../issues/schemas/issue.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AlertSeverity } from '../notifications/schemas/notification.schema.js';
import { LiveEventsService } from '../observability/live-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import {
  type AlertLifecycleStatus,
  type AlertPriority,
  buildAlertDedupKey,
  computeIssueAlertEligibility,
  resolvePriorityAndSeverity,
  shouldEscalateAlert,
} from './alerts-intelligence.util.js';
import {
  type AlertActionDto,
  CreateAlertRuleDto,
  ListAlertEventsQueryDto,
  type PreviewAlertRuleDto,
  type SilenceAlertDto,
  UpdateAlertRuleDto,
} from './dto/alerts.dto.js';
import {
  type AlertAuditEntry,
  AlertEvent,
  AlertEventDocument,
} from './schemas/alert-event.schema.js';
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
  description: string | null;
  conditionType: AlertConditionType;
  threshold: number;
  minOccurrences: number;
  evaluationWindowMinutes: number;
  cooldownMinutes: number;
  environment: string | null;
  serviceName: string | null;
  severity: AlertSeverity;
  priority: AlertPriority;
  escalationEnabled: boolean;
  escalationAfterMinutes: number;
  escalationPolicy: string | null;
  enabled: boolean;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertEventView {
  id: string;
  ruleId: string | null;
  projectId: string;
  ownerId: string;
  conditionType: AlertConditionType;
  source: 'rule' | 'issue' | 'dependency';
  status: AlertLifecycleStatus;
  title: string;
  message: string;
  observedValue: number;
  threshold: number;
  environment: string | null;
  serviceName: string | null;
  issueId: string | null;
  incidentId: string | null;
  dedupKey: string | null;
  occurrenceCount: number;
  severity: AlertSeverity;
  priority: AlertPriority;
  triggeredAt: string;
  lastTriggeredAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  silencedUntil: string | null;
  silencedBy: string | null;
  escalationEnabled: boolean;
  escalationAfterMinutes: number;
  escalationPolicy: string | null;
  escalationLevel: number;
  escalatedAt: string | null;
  auditTrail: AlertAuditEntry[];
}

export interface EvaluationSummary {
  evaluatedCount: number;
  triggeredCount: number;
  skippedCooldownCount: number;
  deduplicatedCount?: number;
  smartIssueAlertsCount?: number;
  escalatedCount?: number;
  events: AlertEventView[];
}

interface RuleCheckResult {
  triggered: boolean;
  observedValue: number;
  sampleCount: number;
  title: string;
  message: string;
  serviceName?: string | null;
}

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);
  private readonly escalationEnabledGlobal: boolean;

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
    @Optional() private readonly liveEventsService?: LiveEventsService,
    @Optional() @InjectModel(Issue.name) private readonly issueModel?: Model<IssueDocument>,
    @Optional()
    @InjectModel(ServiceDependency.name)
    private readonly dependencyModel?: Model<ServiceDependencyDocument>,
    @Optional() configService?: ConfigService,
  ) {
    const appConfig =
      typeof configService?.get === 'function'
        ? configService.get<AppConfig>('app')
        : undefined;
    this.escalationEnabledGlobal = appConfig?.alertEscalationEnabled ?? true;
  }

  private toRuleView(doc: AlertRuleDocument | Record<string, unknown>): AlertRuleView {
    const raw = doc as Record<string, unknown>;
    const toIso = (val: unknown): string | null =>
      val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : null;
    const { priority, severity } = resolvePriorityAndSeverity({
      priority: (raw.priority as AlertPriority | null) ?? null,
      severity: raw.severity as AlertSeverity,
    });

    return {
      id: String(raw._id),
      projectId: String(raw.projectId),
      ownerId: String(raw.ownerId),
      name: String(raw.name),
      description: raw.description ? String(raw.description) : null,
      conditionType: raw.conditionType as AlertConditionType,
      threshold: Number(raw.threshold),
      minOccurrences: Number(raw.minOccurrences ?? 1),
      evaluationWindowMinutes: Number(raw.evaluationWindowMinutes),
      cooldownMinutes: Number(raw.cooldownMinutes),
      environment: raw.environment ? String(raw.environment) : null,
      serviceName: raw.serviceName ? String(raw.serviceName) : null,
      severity,
      priority,
      escalationEnabled: Boolean(raw.escalationEnabled),
      escalationAfterMinutes: Number(raw.escalationAfterMinutes ?? 15),
      escalationPolicy: raw.escalationPolicy ? String(raw.escalationPolicy) : null,
      enabled: Boolean(raw.enabled),
      lastEvaluatedAt: toIso(raw.lastEvaluatedAt),
      lastTriggeredAt: toIso(raw.lastTriggeredAt),
      createdAt: toIso(raw.createdAt) ?? new Date().toISOString(),
      updatedAt: toIso(raw.updatedAt) ?? new Date().toISOString(),
    };
  }

  private toEventView(doc: AlertEventDocument | Record<string, unknown>): AlertEventView {
    const raw = doc as Record<string, unknown>;
    const toIso = (val: unknown): string | null =>
      val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : null;
    const { priority, severity } = resolvePriorityAndSeverity({
      priority: (raw.priority as AlertPriority | null) ?? null,
      severity: raw.severity as AlertSeverity,
    });

    return {
      id: String(raw._id),
      ruleId: raw.ruleId ? String(raw.ruleId) : null,
      projectId: String(raw.projectId),
      ownerId: String(raw.ownerId),
      conditionType: raw.conditionType as AlertConditionType,
      source: ((raw.source as string) ?? 'rule') as 'rule' | 'issue' | 'dependency',
      status: ((raw.status as string) ?? 'active') as AlertLifecycleStatus,
      title: String(raw.title),
      message: String(raw.message),
      observedValue: Number(raw.observedValue),
      threshold: Number(raw.threshold),
      environment: raw.environment ? String(raw.environment) : null,
      serviceName: raw.serviceName ? String(raw.serviceName) : null,
      issueId: raw.issueId ? String(raw.issueId) : null,
      incidentId: raw.incidentId ? String(raw.incidentId) : null,
      dedupKey: raw.dedupKey ? String(raw.dedupKey) : null,
      occurrenceCount: Number(raw.occurrenceCount ?? 1),
      severity,
      priority,
      triggeredAt: toIso(raw.triggeredAt) ?? new Date().toISOString(),
      lastTriggeredAt: toIso(raw.lastTriggeredAt) ?? toIso(raw.triggeredAt),
      acknowledgedAt: toIso(raw.acknowledgedAt),
      acknowledgedBy: raw.acknowledgedBy ? String(raw.acknowledgedBy) : null,
      resolvedAt: toIso(raw.resolvedAt),
      resolvedBy: raw.resolvedBy ? String(raw.resolvedBy) : null,
      silencedUntil: toIso(raw.silencedUntil),
      silencedBy: raw.silencedBy ? String(raw.silencedBy) : null,
      escalationEnabled: Boolean(raw.escalationEnabled),
      escalationAfterMinutes: Number(raw.escalationAfterMinutes ?? 15),
      escalationPolicy: raw.escalationPolicy ? String(raw.escalationPolicy) : null,
      escalationLevel: Number(raw.escalationLevel ?? 0),
      escalatedAt: toIso(raw.escalatedAt),
      auditTrail: Array.isArray(raw.auditTrail) ? (raw.auditTrail as AlertAuditEntry[]) : [],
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
    const { priority, severity } = resolvePriorityAndSeverity({
      priority: dto.priority ?? null,
      severity: dto.severity ?? 'warning',
    });

    const created = await this.ruleModel.create({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      conditionType: dto.conditionType,
      threshold: dto.threshold,
      minOccurrences: dto.minOccurrences ?? 1,
      evaluationWindowMinutes: dto.evaluationWindowMinutes ?? 15,
      cooldownMinutes: dto.cooldownMinutes ?? 30,
      environment: dto.environment?.trim().toLowerCase() || null,
      serviceName: dto.serviceName?.trim() || null,
      severity,
      priority,
      escalationEnabled: dto.escalationEnabled ?? false,
      escalationAfterMinutes: dto.escalationAfterMinutes ?? 15,
      escalationPolicy: dto.escalationPolicy?.trim() || null,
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
    if (dto.description !== undefined) update.description = dto.description?.trim() || null;
    if (dto.conditionType !== undefined) update.conditionType = dto.conditionType;
    if (dto.threshold !== undefined) update.threshold = dto.threshold;
    if (dto.minOccurrences !== undefined) update.minOccurrences = dto.minOccurrences;
    if (dto.evaluationWindowMinutes !== undefined) {
      update.evaluationWindowMinutes = dto.evaluationWindowMinutes;
    }
    if (dto.cooldownMinutes !== undefined) {
      update.cooldownMinutes = dto.cooldownMinutes;
    }
    if (dto.environment !== undefined) {
      update.environment = dto.environment?.trim().toLowerCase() || null;
    }
    if (dto.serviceName !== undefined) {
      update.serviceName = dto.serviceName?.trim() || null;
    }
    if (dto.priority !== undefined || dto.severity !== undefined) {
      const resolved = resolvePriorityAndSeverity({
        priority: dto.priority ?? null,
        severity: dto.severity ?? null,
      });
      update.severity = resolved.severity;
      update.priority = resolved.priority;
    }
    if (dto.escalationEnabled !== undefined) {
      update.escalationEnabled = dto.escalationEnabled;
    }
    if (dto.escalationAfterMinutes !== undefined) {
      update.escalationAfterMinutes = dto.escalationAfterMinutes;
    }
    if (dto.escalationPolicy !== undefined) {
      update.escalationPolicy = dto.escalationPolicy?.trim() || null;
    }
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

  async previewRule(ownerId: string, dto: PreviewAlertRuleDto) {
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const virtualRule = {
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      name: 'Preview rule',
      conditionType: dto.conditionType,
      threshold: dto.threshold,
      minOccurrences: dto.minOccurrences ?? 1,
      evaluationWindowMinutes: dto.evaluationWindowMinutes ?? 15,
      environment: dto.environment?.trim().toLowerCase() || null,
      serviceName: dto.serviceName?.trim() || null,
    } as AlertRuleDocument;

    const result = await this.checkCondition(virtualRule, new Date());
    return {
      wouldTrigger: result.triggered,
      observedValue: result.observedValue,
      sampleCount: result.sampleCount,
      threshold: dto.threshold,
      minOccurrences: dto.minOccurrences ?? 1,
      windowMinutes: dto.evaluationWindowMinutes ?? 15,
      message: result.message,
    };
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
    summary?: {
      active: number;
      acknowledged: number;
      resolved: number;
      silenced: number;
      criticalActive: number;
    };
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
    if (query.status) {
      filter.status = query.status;
    }
    if (query.priority) {
      filter.priority = query.priority;
    }
    if (query.severity) {
      filter.severity = query.severity;
    }
    if (query.environment && query.environment !== 'all') {
      filter.environment = query.environment.trim().toLowerCase();
    }
    if (query.serviceName && query.serviceName !== 'all') {
      filter.serviceName = query.serviceName.trim();
    }
    if (query.from || query.to) {
      const range: Record<string, Date> = {};
      if (query.from && !Number.isNaN(new Date(query.from).getTime())) {
        range.$gte = new Date(query.from);
      }
      if (query.to && !Number.isNaN(new Date(query.to).getTime())) {
        range.$lte = new Date(query.to);
      }
      if (Object.keys(range).length > 0) filter.triggeredAt = range;
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;

    const sortSpec: Record<string, 1 | -1> =
      query.sort === 'oldest'
        ? { triggeredAt: 1 }
        : query.sort === 'priority'
          ? { priority: 1, triggeredAt: -1 }
          : { triggeredAt: -1 };

    const [items, total, summaryAgg] = await Promise.all([
      this.eventModel
        .find(filter)
        .sort(sortSpec)
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.eventModel.countDocuments(filter).exec(),
      typeof this.eventModel.aggregate === 'function'
        ? this.eventModel
            .aggregate<{ _id: { status: string; priority: string }; count: number }>([
              { $match: { projectId: project._id } },
              {
                $group: {
                  _id: { status: '$status', priority: '$priority' },
                  count: { $sum: 1 },
                },
              },
            ])
            .exec()
        : Promise.resolve([]),
    ]);

    const summary = {
      active: 0,
      acknowledged: 0,
      resolved: 0,
      silenced: 0,
      criticalActive: 0,
    };
    for (const row of summaryAgg) {
      const st = row._id?.status ?? 'active';
      if (st === 'active') summary.active += row.count;
      else if (st === 'acknowledged') summary.acknowledged += row.count;
      else if (st === 'resolved') summary.resolved += row.count;
      else if (st === 'silenced') summary.silenced += row.count;
      if (st === 'active' && row._id?.priority === 'critical') {
        summary.criticalActive += row.count;
      }
    }

    return {
      items: items.map((e) => this.toEventView(e)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary,
    };
  }

  async getAlert(ownerId: string, projectId: string, alertId: string): Promise<AlertEventView> {
    if (!Types.ObjectId.isValid(alertId)) {
      throw new NotFoundException('Alert not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const doc = await this.eventModel
      .findOne({ _id: new Types.ObjectId(alertId), projectId: project._id })
      .lean()
      .exec();
    if (!doc) throw new NotFoundException('Alert not found.');
    return this.toEventView(doc);
  }

  async acknowledgeAlert(ownerId: string, alertId: string, dto: AlertActionDto): Promise<AlertEventView> {
    return this.transitionAlertStatus(ownerId, alertId, dto.projectId, 'acknowledged', dto.note);
  }

  async resolveAlert(ownerId: string, alertId: string, dto: AlertActionDto): Promise<AlertEventView> {
    return this.transitionAlertStatus(ownerId, alertId, dto.projectId, 'resolved', dto.note);
  }

  async reopenAlert(ownerId: string, alertId: string, dto: AlertActionDto): Promise<AlertEventView> {
    return this.transitionAlertStatus(ownerId, alertId, dto.projectId, 'active', dto.note);
  }

  async silenceAlert(ownerId: string, alertId: string, dto: SilenceAlertDto): Promise<AlertEventView> {
    if (!Types.ObjectId.isValid(alertId)) {
      throw new NotFoundException('Alert not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const now = new Date();
    const minutes = Math.max(5, Math.min(10080, dto.durationMinutes ?? 60));
    const silencedUntil = new Date(now.getTime() + minutes * 60_000);
    const audit: AlertAuditEntry = {
      action: 'silenced',
      actorId: ownerId,
      note: dto.note?.trim() || `Silenced for ${minutes} minutes.`,
      at: now.toISOString(),
    };

    const updated = await this.eventModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(alertId), projectId: project._id },
        {
          $set: {
            status: 'silenced',
            silencedUntil,
            silencedBy: ownerId,
          },
          $push: { auditTrail: audit },
        },
        { new: true },
      )
      .lean()
      .exec();

    if (!updated) throw new NotFoundException('Alert not found.');
    return this.toEventView(updated);
  }

  private async transitionAlertStatus(
    ownerId: string,
    alertId: string,
    projectId: string,
    nextStatus: 'active' | 'acknowledged' | 'resolved',
    note?: string,
  ): Promise<AlertEventView> {
    if (!Types.ObjectId.isValid(alertId)) {
      throw new NotFoundException('Alert not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const now = new Date();

    const setFields: Record<string, unknown> = { status: nextStatus };
    let auditAction: AlertAuditEntry['action'];
    let defaultNote: string;

    if (nextStatus === 'acknowledged') {
      setFields.acknowledgedAt = now;
      setFields.acknowledgedBy = ownerId;
      auditAction = 'acknowledged';
      defaultNote = 'Alert acknowledged.';
    } else if (nextStatus === 'resolved') {
      setFields.resolvedAt = now;
      setFields.resolvedBy = ownerId;
      auditAction = 'resolved';
      defaultNote = 'Alert resolved.';
    } else {
      setFields.resolvedAt = null;
      setFields.resolvedBy = null;
      setFields.silencedUntil = null;
      auditAction = 'reopened';
      defaultNote = 'Alert reopened.';
    }

    const audit: AlertAuditEntry = {
      action: auditAction,
      actorId: ownerId,
      note: note?.trim() || defaultNote,
      at: now.toISOString(),
    };

    const updated = await this.eventModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(alertId), projectId: project._id },
        { $set: setFields, $push: { auditTrail: audit } },
        { new: true },
      )
      .lean()
      .exec();

    if (!updated) throw new NotFoundException('Alert not found.');

    if (nextStatus === 'resolved') {
      await this.notificationsService
        .dispatchAlertNotifications({
          projectId: project._id,
          ownerId: new Types.ObjectId(ownerId),
          alertEventId: updated._id,
          eventType: 'alert.resolved',
          severity: (updated.severity as AlertSeverity) ?? 'warning',
          priority: (updated.priority as AlertPriority) ?? 'medium',
          serviceName: updated.serviceName ?? null,
          environment: updated.environment ?? null,
          title: `[Resolved] ${updated.title}`,
          message: audit.note,
        })
        .catch((err: unknown) => {
          this.logger.warn(
            `Failed to dispatch alert.resolved notification for alertEvent=${updated._id.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    }

    return this.toEventView(updated);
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

    const ruleSummary = await this.evaluateRulesList(rules, now);
    const smartIssueAlertsCount = await this.evaluateSmartIssuesForProject(
      project._id,
      new Types.ObjectId(ownerId),
      now,
    );
    const escalatedCount = this.escalationEnabledGlobal
      ? await this.processEscalations(now, project._id)
      : 0;

    return {
      ...ruleSummary,
      smartIssueAlertsCount,
      escalatedCount,
    };
  }

  async evaluateAllEnabledRules(now = new Date()): Promise<EvaluationSummary> {
    const rules = await this.ruleModel.find({ enabled: true }).exec();
    let activeRules = rules;
    if (this.connection?.db && rules.length > 0) {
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
      activeRules = rules.filter((r) => !inactiveSet.has(r.ownerId.toString()));
    }

    const summary = await this.evaluateRulesList(activeRules, now);
    const escalatedCount = this.escalationEnabledGlobal
      ? await this.processEscalations(now)
      : 0;

    return { ...summary, escalatedCount };
  }

  /**
   * Smart Alerting: automatically generates deduplicated alerts from high-impact
   * open/investigating issues discovered by Phase 3 intelligent issue detection.
   */
  async evaluateSmartIssuesForProject(
    projectId: Types.ObjectId,
    ownerId: Types.ObjectId,
    now = new Date(),
  ): Promise<number> {
    if (!this.issueModel) return 0;
    const issues = await this.issueModel
      .find({
        projectId,
        status: { $in: ['open', 'investigating'] },
        severity: { $in: ['critical', 'high'] },
      })
      .sort({ priorityScore: -1, lastSeenAt: -1 })
      .limit(20)
      .lean()
      .exec();

    let createdCount = 0;
    for (const issue of issues) {
      if (!computeIssueAlertEligibility(issue)) continue;
      const dedupKey = buildAlertDedupKey({
        source: 'issue',
        refId: String(issue._id),
        environment: issue.environment,
        serviceName: issue.serviceName,
      });

      const existing = await this.eventModel
        .findOne({ projectId, dedupKey })
        .sort({ triggeredAt: -1 })
        .exec();

      if (existing) {
        if (existing.status === 'active' || existing.status === 'acknowledged') {
          await this.eventModel
            .updateOne(
              { _id: existing._id },
              {
                $set: {
                  lastTriggeredAt: now,
                  observedValue: issue.occurrenceCount,
                },
                $inc: { occurrenceCount: 1 },
              },
            )
            .exec();
          continue;
        }
        if (existing.status === 'silenced' && existing.silencedUntil && existing.silencedUntil > now) {
          continue;
        }
      }

      const priority: AlertPriority =
        issue.severity === 'critical' ? 'critical' : 'high';
      const { severity } = resolvePriorityAndSeverity({ priority });
      const event = await this.eventModel.create({
        ruleId: null,
        projectId,
        ownerId,
        source: 'issue',
        conditionType: 'issue_severity',
        status: 'active',
        title: `[Smart Alert] ${issue.title}`.slice(0, 240),
        message: issue.summary.slice(0, 2000),
        observedValue: issue.occurrenceCount,
        threshold: 1,
        environment: issue.environment ?? null,
        serviceName: issue.serviceName ?? null,
        issueId: issue._id,
        dedupKey,
        occurrenceCount: 1,
        severity,
        priority,
        triggeredAt: now,
        lastTriggeredAt: now,
        escalationEnabled: priority === 'critical',
        escalationAfterMinutes: 15,
        escalationPolicy: priority === 'critical' ? 'Auto-escalate unacknowledged critical issue' : null,
        escalationLevel: 0,
        auditTrail: [
          {
            action: 'triggered',
            actorId: null,
            note: `Generated automatically from ${issue.severity} issue (${issue.occurrenceCount} occurrences).`,
            at: now.toISOString(),
          },
        ],
      });

      await this.notificationsService
        .dispatchAlertNotifications({
          projectId,
          ownerId,
          alertEventId: event._id,
          eventType: 'alert.triggered',
          severity,
          priority,
          serviceName: issue.serviceName ?? null,
          environment: issue.environment ?? null,
          title: event.title,
          message: event.message,
        })
        .catch((err: unknown) => {
          this.logger.warn(
            `Failed to dispatch alert.triggered notification for alertEvent=${event._id.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });

      createdCount += 1;
    }

    return createdCount;
  }

  /**
   * Escalates unacknowledged, active, non-silenced critical/high alerts past
   * their configured escalation interval using an atomic MongoDB lock to prevent
   * duplicate escalations under concurrent workers.
   */
  async processEscalations(now = new Date(), projectId?: Types.ObjectId): Promise<number> {
    if (typeof this.eventModel.find !== 'function') return 0;

    const filter: FilterQuery<AlertEventDocument> = {
      status: 'active',
      escalationEnabled: true,
      priority: { $in: ['critical', 'high'] },
      escalationLevel: { $lt: 2 },
    };
    if (projectId) filter.projectId = projectId;

    const candidates = await this.eventModel.find(filter).limit(100).exec();
    let escalatedCount = 0;

    for (const candidate of candidates) {
      if (
        !shouldEscalateAlert({
          status: candidate.status,
          priority: candidate.priority,
          escalationEnabled: candidate.escalationEnabled,
          escalationAfterMinutes: candidate.escalationAfterMinutes,
          escalationLevel: candidate.escalationLevel,
          triggeredAt: candidate.triggeredAt,
          escalatedAt: candidate.escalatedAt,
          silencedUntil: candidate.silencedUntil,
          now,
        })
      ) {
        continue;
      }

      const nextLevel = candidate.escalationLevel + 1;
      const audit: AlertAuditEntry = {
        action: 'escalated',
        actorId: null,
        note: `Escalated to level ${nextLevel} (unacknowledged after ${candidate.escalationAfterMinutes}m).`,
        at: now.toISOString(),
      };

      const locked = await this.eventModel
        .findOneAndUpdate(
          {
            _id: candidate._id,
            status: 'active',
            escalationLevel: candidate.escalationLevel,
          },
          {
            $set: { escalationLevel: nextLevel, escalatedAt: now },
            $push: { auditTrail: audit },
          },
          { new: true },
        )
        .exec();

      if (!locked) continue;

      await this.notificationsService
        .dispatchAlertNotifications({
          projectId: locked.projectId,
          ownerId: locked.ownerId,
          alertEventId: locked._id,
          eventType: 'alert.escalated',
          severity: locked.severity,
          priority: locked.priority,
          serviceName: locked.serviceName ?? null,
          environment: locked.environment ?? null,
          title: `[ESCALATED L${nextLevel}] ${locked.title}`.slice(0, 240),
          message: `${audit.note} ${locked.message}`.slice(0, 2000),
        })
        .catch((err: unknown) => {
          this.logger.warn(
            `Failed to dispatch alert.escalated notification for alertEvent=${locked._id.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });

      escalatedCount += 1;
    }

    return escalatedCount;
  }

  private async evaluateRulesList(
    rules: AlertRuleDocument[],
    now: Date,
  ): Promise<EvaluationSummary> {
    let triggeredCount = 0;
    let skippedCooldownCount = 0;
    let deduplicatedCount = 0;
    const events: AlertEventView[] = [];

    for (const rule of rules) {
      const check = await this.checkCondition(rule, now);

      if (!check.triggered) {
        await this.ruleModel
          .updateOne({ _id: rule._id }, { $set: { lastEvaluatedAt: now } })
          .exec();
        continue;
      }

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

      const { priority, severity } = resolvePriorityAndSeverity({
        priority: locked.priority ?? null,
        severity: locked.severity,
      });
      const dedupKey = buildAlertDedupKey({
        source: 'rule',
        refId: locked._id.toString(),
        environment: locked.environment,
        serviceName: check.serviceName ?? locked.serviceName,
      });

      // Deduplicate against an existing active/acknowledged alert for the same rule & scope.
      const existingActive =
        typeof this.eventModel.findOne === 'function'
          ? await this.eventModel
              .findOne({
                projectId: locked.projectId,
                dedupKey,
                status: { $in: ['active', 'acknowledged'] },
              })
              .exec()
          : null;

      if (existingActive) {
        await this.eventModel
          .updateOne(
            { _id: existingActive._id },
            {
              $set: {
                lastTriggeredAt: now,
                observedValue: check.observedValue,
                message: check.message,
              },
              $inc: { occurrenceCount: 1 },
              $push: {
                auditTrail: {
                  action: 'deduplicated',
                  actorId: null,
                  note: `Repeated breach suppressed (observed ${check.observedValue}).`,
                  at: now.toISOString(),
                },
              },
            },
          )
          .exec();
        deduplicatedCount += 1;
        continue;
      }

      const event = await this.eventModel.create({
        ruleId: locked._id,
        projectId: locked.projectId,
        ownerId: locked.ownerId,
        source: 'rule',
        conditionType: locked.conditionType,
        status: 'active',
        title: check.title,
        message: check.message,
        observedValue: check.observedValue,
        threshold: locked.threshold,
        environment: locked.environment,
        serviceName: check.serviceName ?? locked.serviceName ?? null,
        dedupKey,
        occurrenceCount: 1,
        severity,
        priority,
        triggeredAt: now,
        lastTriggeredAt: now,
        escalationEnabled: Boolean(locked.escalationEnabled),
        escalationAfterMinutes: locked.escalationAfterMinutes ?? 15,
        escalationPolicy: locked.escalationPolicy ?? null,
        escalationLevel: 0,
        auditTrail: [
          {
            action: 'triggered',
            actorId: null,
            note: `Observed ${check.observedValue} (threshold: ${locked.threshold}).`,
            at: now.toISOString(),
          },
        ],
      });

      await this.notificationsService.dispatchAlertNotifications({
        projectId: locked.projectId,
        ownerId: locked.ownerId,
        alertEventId: event._id,
        eventType: 'alert.triggered',
        severity,
        priority,
        serviceName: check.serviceName ?? locked.serviceName ?? null,
        environment: locked.environment ?? null,
        title: check.title,
        message: check.message,
      });

      this.liveEventsService?.emit({
        id: `alert:${event._id.toString()}`,
        kind: 'alert',
        projectId: locked.projectId.toString(),
        environment: locked.environment ?? null,
        serviceName: check.serviceName ?? locked.serviceName ?? null,
        title: check.title.slice(0, 180),
        subtitle: check.message.slice(0, 220),
        status:
          severity === 'critical'
            ? 'error'
            : severity === 'warning'
              ? 'warning'
              : 'info',
        statusCode: null,
        duration: null,
        traceId: null,
        errorGroupId: null,
        httpMethod: null,
        timestamp: now.toISOString(),
      });

      triggeredCount += 1;
      events.push(this.toEventView(event.toObject()));
    }

    return {
      evaluatedCount: rules.length,
      triggeredCount,
      skippedCooldownCount,
      deduplicatedCount,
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
    const minOcc = Math.max(1, rule.minOccurrences ?? 1);
    const envLabel = rule.environment ? ` in ${rule.environment}` : '';
    const svcLabel = rule.serviceName ? ` (${rule.serviceName})` : '';

    if (
      rule.conditionType === 'error_rate' ||
      rule.conditionType === 'error_count' ||
      rule.conditionType === 'request_volume'
    ) {
      const match: FilterQuery<TraceDocument> = {
        projectId: rule.projectId,
        startedAt: { $gte: windowStart, $lte: now },
      };
      if (rule.environment) match.environment = rule.environment;
      if (rule.serviceName) match.serviceName = rule.serviceName;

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

      if (rule.conditionType === 'request_volume') {
        const triggered = total >= rule.threshold && total >= minOcc;
        return {
          triggered,
          observedValue: total,
          sampleCount: total,
          title: `${rule.name} triggered`,
          message: `Observed ${total} requests${svcLabel}${envLabel} in the last ${rule.evaluationWindowMinutes}m (threshold: ${rule.threshold}).`,
        };
      }

      if (rule.conditionType === 'error_count') {
        const triggered = failed >= rule.threshold && failed >= minOcc && failed > 0;
        return {
          triggered,
          observedValue: failed,
          sampleCount: total,
          title: `${rule.name} triggered`,
          message: `Observed ${failed} failed traces${svcLabel}${envLabel} in the last ${rule.evaluationWindowMinutes}m (threshold: ${rule.threshold}).`,
        };
      }

      const errorRate = total > 0 ? Number(((failed / total) * 100).toFixed(2)) : 0;
      const triggered = total >= minOcc && errorRate >= rule.threshold;
      return {
        triggered,
        observedValue: errorRate,
        sampleCount: total,
        title: `${rule.name} triggered`,
        message: `Error rate reached ${errorRate}% (${failed}/${total} traces)${svcLabel}${envLabel} over the last ${rule.evaluationWindowMinutes}m (threshold: ${rule.threshold}%).`,
      };
    }

    if (rule.conditionType === 'p95_latency') {
      const match: FilterQuery<TraceDocument> = {
        projectId: rule.projectId,
        startedAt: { $gte: windowStart, $lte: now },
      };
      if (rule.environment) match.environment = rule.environment;
      if (rule.serviceName) match.serviceName = rule.serviceName;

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
      const triggered = count >= minOcc && observed >= rule.threshold;
      return {
        triggered,
        observedValue: observed,
        sampleCount: count,
        title: `${rule.name} triggered`,
        message: `p95 latency reached ${observed}ms${svcLabel}${envLabel} across ${count} traces in the last ${rule.evaluationWindowMinutes}m (threshold: ${rule.threshold}ms).`,
      };
    }

    if (rule.conditionType === 'issue_severity') {
      if (!this.issueModel) {
        return {
          triggered: false,
          observedValue: 0,
          sampleCount: 0,
          title: `${rule.name} triggered`,
          message: 'Issue detection model is unavailable.',
        };
      }
      const match: FilterQuery<IssueDocument> = {
        projectId: rule.projectId,
        status: { $in: ['open', 'investigating'] },
        severity: rule.threshold >= 3 ? 'critical' : { $in: ['critical', 'high'] },
      };
      if (rule.environment) match.environment = rule.environment;
      if (rule.serviceName) match.serviceName = rule.serviceName;

      const count = await this.issueModel.countDocuments(match).exec();
      const triggered = count >= minOcc && count > 0;
      return {
        triggered,
        observedValue: count,
        sampleCount: count,
        title: `${rule.name} triggered`,
        message: `Found ${count} active high/critical issue(s)${svcLabel}${envLabel} (minimum: ${minOcc}).`,
      };
    }

    if (rule.conditionType === 'dependency_failure') {
      if (!this.dependencyModel) {
        return {
          triggered: false,
          observedValue: 0,
          sampleCount: 0,
          title: `${rule.name} triggered`,
          message: 'Dependency model is unavailable.',
        };
      }
      const depFilter: FilterQuery<ServiceDependencyDocument> = {
        projectId: rule.projectId,
        enabled: { $ne: false },
        errorCount: { $gte: Math.max(2, minOcc) },
      };
      if (rule.environment) depFilter.environment = rule.environment;
      if (rule.serviceName) depFilter.sourceName = rule.serviceName;

      const deps = await this.dependencyModel.find(depFilter).lean().exec();
      const failing = deps.filter((d) => {
        const rate = d.callCount > 0 ? (d.errorCount / d.callCount) * 100 : 0;
        return rate >= rule.threshold;
      });
      const triggered = failing.length > 0;
      const top = failing[0];
      return {
        triggered,
        observedValue: failing.length,
        sampleCount: deps.length,
        serviceName: top?.sourceName ?? rule.serviceName ?? null,
        title: `${rule.name} triggered`,
        message: top
          ? `${failing.length} dependency failure(s) detected — worst: ${top.sourceName} → ${top.targetName} (${top.errorCount}/${top.callCount} errors).`
          : `No dependencies exceeded ${rule.threshold}% error rate${envLabel}.`,
      };
    }

    if (rule.conditionType === 'service_failure') {
      const match: FilterQuery<TraceDocument> = {
        projectId: rule.projectId,
        startedAt: { $gte: windowStart, $lte: now },
      };
      if (rule.environment) match.environment = rule.environment;
      if (rule.serviceName) match.serviceName = rule.serviceName;

      const grouped = await this.traceModel
        .aggregate<{ _id: string; total: number; failed: number }>([
          { $match: match },
          {
            $group: {
              _id: '$serviceName',
              total: { $sum: 1 },
              failed: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
            },
          },
        ])
        .exec();

      const failing = grouped
        .map((g) => ({
          service: g._id,
          total: g.total,
          failed: g.failed,
          rate: g.total > 0 ? (g.failed / g.total) * 100 : 0,
        }))
        .filter((g) => g.total >= minOcc && g.rate >= rule.threshold)
        .sort((a, b) => b.rate - a.rate);

      const top = failing[0];
      return {
        triggered: failing.length > 0,
        observedValue: top ? Number(top.rate.toFixed(1)) : 0,
        sampleCount: grouped.length,
        serviceName: top?.service ?? rule.serviceName ?? null,
        title: `${rule.name} triggered`,
        message: top
          ? `Service ${top.service} reached ${top.rate.toFixed(1)}% error rate (${top.failed}/${top.total})${envLabel}.`
          : `All monitored services are below ${rule.threshold}% error rate${envLabel}.`,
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
        sampleCount: count,
        title: `${rule.name} triggered`,
        message: `Detected ${count} new error group${count === 1 ? '' : 's'}${envLabel} in the last ${rule.evaluationWindowMinutes}m (threshold: ${minimum}).`,
      };
    }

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
      sampleCount: count,
      title: `${rule.name} triggered`,
      message: `${count} previously resolved error group${count === 1 ? '' : 's'} reappeared${envLabel} in the last ${rule.evaluationWindowMinutes}m (threshold: ${minimum}).`,
    };
  }
}
