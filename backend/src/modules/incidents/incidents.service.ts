import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { FilterQuery, Model } from 'mongoose';
import { Types } from 'mongoose';
import {
  IssueInvestigation,
  type IssueInvestigationDocument,
} from '../ai-investigation/schemas/investigation.schema.js';
import { AlertEvent, type AlertEventDocument } from '../alerts/schemas/alert-event.schema.js';
import {
  ServiceDependency,
  type ServiceDependencyDocument,
} from '../architecture/schemas/service-dependency.schema.js';
import {
  ErrorGroup,
  type ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import { Issue, type IssueDocument } from '../issues/schemas/issue.schema.js';
import { LogEntry, type LogEntryDocument } from '../logs/schemas/log-entry.schema.js';
import { Notification, type NotificationDocument } from '../notifications/schemas/notification.schema.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Release, type ReleaseDocument } from '../releases/schemas/release.schema.js';
import { Trace, type TraceDocument } from '../telemetry/schemas/trace.schema.js';
import type {
  AddIncidentNoteDto,
  CreateIncidentDto,
  LinkIncidentArtifactDto,
  ListIncidentsQueryDto,
  UpdateIncidentDto,
} from './dto/incidents.dto.js';
import {
  Incident,
  type IncidentDocument,
  type IncidentNote,
  type IncidentSeverity,
  type IncidentStatus,
  type IncidentTimelineEntry,
} from './schemas/incident.schema.js';

export interface IncidentView {
  id: string;
  projectId: string;
  ownerId: string;
  title: string;
  summary: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  environment: string;
  affectedServices: string[];
  assigneeEmail: string | null;
  assigneeName: string | null;
  createdBy: string | null;
  alertEventIds: string[];
  issueIds: string[];
  traceIds: string[];
  releaseIds: string[];
  deploymentVersion: string | null;
  investigationNotes: IncidentNote[];
  timeline: IncidentTimelineEntry[];
  startedAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class IncidentsService {
  constructor(
    @InjectModel(Incident.name)
    private readonly incidentModel: Model<IncidentDocument>,
    @InjectModel(AlertEvent.name)
    private readonly alertEventModel: Model<AlertEventDocument>,
    @InjectModel(Issue.name)
    private readonly issueModel: Model<IssueDocument>,
    @InjectModel(IssueInvestigation.name)
    private readonly investigationModel: Model<IssueInvestigationDocument>,
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    @InjectModel(Trace.name)
    private readonly traceModel: Model<TraceDocument>,
    @InjectModel(LogEntry.name)
    private readonly logModel: Model<LogEntryDocument>,
    @InjectModel(ServiceDependency.name)
    private readonly dependencyModel: Model<ServiceDependencyDocument>,
    @InjectModel(Release.name)
    private readonly releaseModel: Model<ReleaseDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly projectsService: ProjectsService,
  ) {}

  private toView(doc: IncidentDocument | Record<string, unknown>): IncidentView {
    const raw = doc as Record<string, unknown>;
    const toIso = (val: unknown): string | null =>
      val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : null;

    return {
      id: String(raw._id),
      projectId: String(raw.projectId),
      ownerId: String(raw.ownerId),
      title: String(raw.title),
      summary: String(raw.summary ?? ''),
      severity: raw.severity as IncidentSeverity,
      status: raw.status as IncidentStatus,
      environment: String(raw.environment ?? 'production'),
      affectedServices: Array.isArray(raw.affectedServices)
        ? (raw.affectedServices as string[])
        : [],
      assigneeEmail: raw.assigneeEmail ? String(raw.assigneeEmail) : null,
      assigneeName: raw.assigneeName ? String(raw.assigneeName) : null,
      createdBy: raw.createdBy ? String(raw.createdBy) : null,
      alertEventIds: Array.isArray(raw.alertEventIds)
        ? raw.alertEventIds.map(String)
        : [],
      issueIds: Array.isArray(raw.issueIds) ? raw.issueIds.map(String) : [],
      traceIds: Array.isArray(raw.traceIds) ? (raw.traceIds as string[]) : [],
      releaseIds: Array.isArray(raw.releaseIds) ? raw.releaseIds.map(String) : [],
      deploymentVersion: raw.deploymentVersion ? String(raw.deploymentVersion) : null,
      investigationNotes: Array.isArray(raw.investigationNotes)
        ? (raw.investigationNotes as IncidentNote[])
        : [],
      timeline: Array.isArray(raw.timeline)
        ? (raw.timeline as IncidentTimelineEntry[])
        : [],
      startedAt: toIso(raw.startedAt) ?? new Date().toISOString(),
      resolvedAt: toIso(raw.resolvedAt),
      createdAt: toIso(raw.createdAt) ?? new Date().toISOString(),
      updatedAt: toIso(raw.updatedAt) ?? new Date().toISOString(),
    };
  }

  async list(ownerId: string, query: ListIncidentsQueryDto) {
    const project = await this.projectsService.assertOwnedProject(ownerId, query.projectId);
    const filter: FilterQuery<IncidentDocument> = { projectId: project._id };
    if (query.status) filter.status = query.status;
    if (query.severity) filter.severity = query.severity;
    if (query.environment && query.environment !== 'all') {
      filter.environment = query.environment.trim().toLowerCase();
    }
    if (query.serviceName && query.serviceName !== 'all') {
      filter.affectedServices = query.serviceName.trim();
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.incidentModel
        .find(filter)
        .sort({ startedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.incidentModel.countDocuments(filter).exec(),
    ]);

    return {
      items: items.map((i) => this.toView(i)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async create(
    ownerId: string,
    actorEmail: string | null,
    dto: CreateIncidentDto,
  ): Promise<IncidentView> {
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const now = new Date();
    const env = (dto.environment ?? 'production').trim().toLowerCase();
    const serviceSet = new Set(
      (dto.affectedServices ?? []).map((s) => s.trim()).filter(Boolean),
    );
    const issueIdSet = new Set(dto.issueIds ?? []);
    const traceIdSet = new Set(dto.traceIds ?? []);
    const alertObjIds = (dto.alertEventIds ?? []).map((id) => new Types.ObjectId(id));
    const releaseObjIds = (dto.releaseIds ?? []).map((id) => new Types.ObjectId(id));

    const timeline: IncidentTimelineEntry[] = [
      {
        id: randomUUID(),
        type: 'created',
        message: `Incident created${actorEmail ? ` by ${actorEmail}` : ''} with severity ${dto.severity ?? 'high'}.`,
        actorId: ownerId,
        actorLabel: actorEmail,
        at: now.toISOString(),
      },
    ];

    // Hydrate metadata from linked alerts if provided.
    const linkedAlerts =
      alertObjIds.length > 0
        ? await this.alertEventModel
            .find({ _id: { $in: alertObjIds }, projectId: project._id })
            .lean()
            .exec()
        : [];

    for (const al of linkedAlerts) {
      if (al.serviceName) serviceSet.add(al.serviceName);
      if (al.issueId) issueIdSet.add(String(al.issueId));
      timeline.push({
        id: randomUUID(),
        type: 'alert_triggered',
        message: `Linked alert triggered: ${al.title}`,
        actorId: null,
        metadata: { alertEventId: String(al._id), priority: al.priority },
        at: al.triggeredAt.toISOString(),
      });
      if (al.acknowledgedAt) {
        timeline.push({
          id: randomUUID(),
          type: 'alert_acknowledged',
          message: `Alert acknowledged: ${al.title}`,
          actorId: al.acknowledgedBy,
          at: al.acknowledgedAt.toISOString(),
        });
      }
    }

    if (dto.assigneeEmail) {
      timeline.push({
        id: randomUUID(),
        type: 'assigned',
        message: `Assigned to ${dto.assigneeName ? `${dto.assigneeName} (${dto.assigneeEmail})` : dto.assigneeEmail}.`,
        actorId: ownerId,
        actorLabel: actorEmail,
        at: now.toISOString(),
      });
    }

    timeline.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

    const created = await this.incidentModel.create({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      title: dto.title.trim(),
      summary: dto.summary?.trim() ?? '',
      severity: dto.severity ?? 'high',
      status: 'investigating',
      environment: env,
      affectedServices: Array.from(serviceSet),
      assigneeEmail: dto.assigneeEmail?.trim().toLowerCase() || null,
      assigneeName: dto.assigneeName?.trim() || null,
      createdBy: actorEmail ?? ownerId,
      alertEventIds: linkedAlerts.map((a) => a._id),
      issueIds: Array.from(issueIdSet)
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id)),
      traceIds: Array.from(traceIdSet),
      releaseIds: releaseObjIds,
      deploymentVersion: dto.deploymentVersion?.trim() || null,
      investigationNotes: [],
      timeline,
      startedAt: now,
      resolvedAt: null,
    });

    // Back-link incidentId onto linked alert events.
    if (linkedAlerts.length > 0) {
      await this.alertEventModel
        .updateMany(
          { _id: { $in: linkedAlerts.map((a) => a._id) }, projectId: project._id },
          {
            $set: { incidentId: created._id },
            $push: {
              auditTrail: {
                action: 'linked_incident',
                actorId: ownerId,
                note: `Linked to incident "${created.title}".`,
                at: now.toISOString(),
              },
            },
          },
        )
        .exec();
    }

    return this.toView(created.toObject());
  }

  async getById(ownerId: string, projectId: string, incidentId: string): Promise<IncidentView> {
    if (!Types.ObjectId.isValid(incidentId)) {
      throw new NotFoundException('Incident not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const doc = await this.incidentModel
      .findOne({ _id: new Types.ObjectId(incidentId), projectId: project._id })
      .lean()
      .exec();
    if (!doc) throw new NotFoundException('Incident not found.');
    return this.toView(doc);
  }

  async update(
    ownerId: string,
    actorEmail: string | null,
    incidentId: string,
    dto: UpdateIncidentDto,
  ): Promise<IncidentView> {
    if (!Types.ObjectId.isValid(incidentId)) {
      throw new NotFoundException('Incident not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const existing = await this.incidentModel
      .findOne({ _id: new Types.ObjectId(incidentId), projectId: project._id })
      .exec();
    if (!existing) throw new NotFoundException('Incident not found.');

    const now = new Date();
    const setFields: Record<string, unknown> = {};
    const newEntries: IncidentTimelineEntry[] = [];

    if (dto.status && dto.status !== existing.status) {
      setFields.status = dto.status;
      if (dto.status === 'resolved') {
        setFields.resolvedAt = now;
        newEntries.push({
          id: randomUUID(),
          type: 'resolved',
          message: `Incident marked resolved${dto.note ? `: ${dto.note.trim()}` : '.'}`,
          actorId: ownerId,
          actorLabel: actorEmail,
          metadata: { from: existing.status, to: dto.status },
          at: now.toISOString(),
        });
      } else if (existing.status === 'resolved') {
        setFields.resolvedAt = null;
        newEntries.push({
          id: randomUUID(),
          type: 'reopened',
          message: `Incident reopened to ${dto.status}${dto.note ? `: ${dto.note.trim()}` : '.'}`,
          actorId: ownerId,
          actorLabel: actorEmail,
          metadata: { from: existing.status, to: dto.status },
          at: now.toISOString(),
        });
      } else {
        newEntries.push({
          id: randomUUID(),
          type: 'status_changed',
          message: `Status changed from ${existing.status} to ${dto.status}${dto.note ? `: ${dto.note.trim()}` : '.'}`,
          actorId: ownerId,
          actorLabel: actorEmail,
          metadata: { from: existing.status, to: dto.status },
          at: now.toISOString(),
        });
      }
    }

    if (dto.severity && dto.severity !== existing.severity) {
      setFields.severity = dto.severity;
      newEntries.push({
        id: randomUUID(),
        type: 'severity_changed',
        message: `Severity changed from ${existing.severity} to ${dto.severity}.`,
        actorId: ownerId,
        actorLabel: actorEmail,
        metadata: { from: existing.severity, to: dto.severity },
        at: now.toISOString(),
      });
    }

    if (dto.assigneeEmail !== undefined || dto.assigneeName !== undefined) {
      const nextEmail =
        dto.assigneeEmail !== undefined
          ? dto.assigneeEmail?.trim().toLowerCase() || null
          : existing.assigneeEmail;
      const nextName =
        dto.assigneeName !== undefined
          ? dto.assigneeName?.trim() || null
          : existing.assigneeName;
      if (nextEmail !== existing.assigneeEmail || nextName !== existing.assigneeName) {
        setFields.assigneeEmail = nextEmail;
        setFields.assigneeName = nextName;
        newEntries.push({
          id: randomUUID(),
          type: 'assigned',
          message: nextEmail
            ? `Assigned to ${nextName ? `${nextName} (${nextEmail})` : nextEmail}.`
            : 'Incident unassigned.',
          actorId: ownerId,
          actorLabel: actorEmail,
          at: now.toISOString(),
        });
      }
    }

    if (dto.deploymentVersion !== undefined) {
      setFields.deploymentVersion = dto.deploymentVersion?.trim() || null;
    }

    const updated = await this.incidentModel
      .findOneAndUpdate(
        { _id: existing._id, projectId: project._id },
        {
          ...(Object.keys(setFields).length > 0 ? { $set: setFields } : {}),
          ...(newEntries.length > 0 ? { $push: { timeline: { $each: newEntries } } } : {}),
        },
        { new: true },
      )
      .lean()
      .exec();

    return this.toView(updated!);
  }

  async addNote(
    ownerId: string,
    actorEmail: string | null,
    incidentId: string,
    dto: AddIncidentNoteDto,
  ): Promise<IncidentView> {
    if (!Types.ObjectId.isValid(incidentId)) {
      throw new NotFoundException('Incident not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const now = new Date();
    const note: IncidentNote = {
      id: randomUUID(),
      authorId: ownerId,
      authorEmail: actorEmail,
      content: dto.content.trim(),
      createdAt: now.toISOString(),
    };
    const timelineEntry: IncidentTimelineEntry = {
      id: randomUUID(),
      type: 'note_added',
      message: note.content.slice(0, 280),
      actorId: ownerId,
      actorLabel: actorEmail,
      at: now.toISOString(),
    };

    const updated = await this.incidentModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(incidentId), projectId: project._id },
        {
          $push: {
            investigationNotes: note,
            timeline: timelineEntry,
          },
        },
        { new: true },
      )
      .lean()
      .exec();

    if (!updated) throw new NotFoundException('Incident not found.');
    return this.toView(updated);
  }

  async linkArtifact(
    ownerId: string,
    actorEmail: string | null,
    incidentId: string,
    dto: LinkIncidentArtifactDto,
  ): Promise<IncidentView> {
    if (!Types.ObjectId.isValid(incidentId)) {
      throw new NotFoundException('Incident not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const now = new Date();

    let pushOp: Record<string, unknown>;
    if (dto.kind === 'trace') {
      pushOp = { traceIds: dto.refId.trim() };
    } else {
      if (!Types.ObjectId.isValid(dto.refId)) {
        throw new BadRequestException(`Invalid ${dto.kind} ID.`);
      }
      const oid = new Types.ObjectId(dto.refId);
      if (dto.kind === 'alert') pushOp = { alertEventIds: oid };
      else if (dto.kind === 'issue') pushOp = { issueIds: oid };
      else pushOp = { releaseIds: oid };
    }

    const updated = await this.incidentModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(incidentId), projectId: project._id },
        {
          $addToSet: pushOp,
          $push: {
            timeline: {
              id: randomUUID(),
              type: 'link_added',
              message: `Linked ${dto.kind}: ${dto.refId}`,
              actorId: ownerId,
              actorLabel: actorEmail,
              at: now.toISOString(),
            },
          },
        },
        { new: true },
      )
      .lean()
      .exec();

    if (!updated) throw new NotFoundException('Incident not found.');
    return this.toView(updated);
  }

  /**
   * Assembles real investigation evidence for an incident by joining related
   * alerts, issues, Phase 4 AI investigations, errors, traces, logs,
   * dependencies, and deployments.
   */
  async getInvestigationContext(ownerId: string, projectId: string, incidentId: string) {
    const incident = await this.getById(ownerId, projectId, incidentId);
    const projectObjId = new Types.ObjectId(projectId);
    const alertIds = incident.alertEventIds
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    const issueIds = incident.issueIds
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    const releaseIds = incident.releaseIds
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    const [alerts, issues, aiInvestigations, releases, deps] = await Promise.all([
      alertIds.length > 0
        ? this.alertEventModel
            .find({ _id: { $in: alertIds }, projectId: projectObjId })
            .lean()
            .exec()
        : Promise.resolve([]),
      issueIds.length > 0
        ? this.issueModel
            .find({ _id: { $in: issueIds }, projectId: projectObjId })
            .lean()
            .exec()
        : Promise.resolve([]),
      issueIds.length > 0
        ? this.investigationModel
            .find({ issueId: { $in: issueIds }, projectId: projectObjId, status: 'completed' })
            .sort({ completedAt: -1, createdAt: -1 })
            .limit(5)
            .lean()
            .exec()
        : Promise.resolve([]),
      this.releaseModel
        .find({
          projectId: projectObjId,
          $or: [
            ...(releaseIds.length > 0 ? [{ _id: { $in: releaseIds } }] : []),
            ...(incident.deploymentVersion ? [{ version: incident.deploymentVersion }] : []),
            { environment: incident.environment },
          ],
        })
        .sort({ deployedAt: -1 })
        .limit(5)
        .lean()
        .exec(),
      incident.affectedServices.length > 0
        ? this.dependencyModel
            .find({
              projectId: projectObjId,
              $or: [
                { sourceName: { $in: incident.affectedServices } },
                { targetName: { $in: incident.affectedServices } },
              ],
            })
            .limit(20)
            .lean()
            .exec()
        : Promise.resolve([]),
    ]);

    const combinedTraceIds = Array.from(
      new Set([
        ...incident.traceIds,
        ...issues.flatMap((i) => i.sampleTraceIds ?? []),
      ]),
    ).slice(0, 15);

    const [traces, errors, logs] = await Promise.all([
      combinedTraceIds.length > 0
        ? this.traceModel
            .find({ projectId: projectObjId, traceId: { $in: combinedTraceIds } })
            .sort({ startedAt: -1 })
            .limit(12)
            .lean()
            .exec()
        : incident.affectedServices.length > 0
          ? this.traceModel
              .find({
                projectId: projectObjId,
                serviceName: { $in: incident.affectedServices },
                status: 'error',
              })
              .sort({ startedAt: -1 })
              .limit(10)
              .lean()
              .exec()
          : Promise.resolve([]),
      this.errorGroupModel
        .find({
          projectId: projectObjId,
          $or: [
            ...(combinedTraceIds.length > 0
              ? [{ latestTraceId: { $in: combinedTraceIds } }]
              : []),
            ...(incident.affectedServices.length > 0
              ? [{ affectedServices: { $in: incident.affectedServices } }]
              : []),
          ],
        })
        .sort({ lastSeenAt: -1 })
        .limit(10)
        .lean()
        .exec(),
      combinedTraceIds.length > 0
        ? this.logModel
            .find({
              projectId: projectObjId,
              traceId: { $in: combinedTraceIds },
              level: { $in: ['ERROR', 'WARN'] },
            })
            .sort({ timestamp: -1 })
            .limit(20)
            .lean()
            .exec()
        : Promise.resolve([]),
    ]);

    return {
      incident,
      alerts: alerts.map((a) => ({
        id: String(a._id),
        title: a.title,
        priority: a.priority,
        status: a.status,
        serviceName: a.serviceName,
        occurrenceCount: a.occurrenceCount,
        triggeredAt: a.triggeredAt.toISOString(),
      })),
      issues: issues.map((i) => ({
        id: String(i._id),
        title: i.title,
        severity: i.severity,
        category: i.category,
        status: i.status,
        priorityScore: i.priorityScore,
        lastSeenAt: i.lastSeenAt.toISOString(),
      })),
      aiInvestigations: aiInvestigations.map((inv) => {
        const primaryHypothesis = inv.result?.rootCauseHypotheses?.[0] ?? null;
        return {
          id: String(inv._id),
          issueId: String(inv.issueId),
          status: inv.status,
          summary: inv.result?.executiveSummary ?? inv.result?.whatHappened ?? '',
          rootCause: primaryHypothesis
            ? `${primaryHypothesis.title}: ${primaryHypothesis.explanation}`
            : null,
          suggestedFixes: (inv.result?.suggestedFixes ?? []).map((f) => f.title),
          confidence: primaryHypothesis?.confidence ?? null,
          generatedAt: inv.completedAt ? inv.completedAt.toISOString() : inv.createdAt.toISOString(),
        };
      }),
      errors: errors.map((e) => ({
        id: String(e._id),
        name: e.name,
        title: e.title,
        message: e.message,
        occurrenceCount: e.occurrenceCount,
        latestTraceId: e.latestTraceId,
        lastSeenAt: e.lastSeenAt.toISOString(),
      })),
      traces: traces.map((t) => ({
        id: String(t._id),
        traceId: t.traceId,
        serviceName: t.serviceName,
        operationName: t.operationName,
        statusCode: t.statusCode,
        duration: t.duration,
        status: t.status,
        startedAt: t.startedAt.toISOString(),
      })),
      logs: logs.map((l) => ({
        id: String(l._id),
        level: l.level,
        message: l.message,
        serviceName: l.serviceName,
        traceId: l.traceId,
        timestamp: l.timestamp.toISOString(),
      })),
      dependencies: deps.map((d) => ({
        id: String(d._id),
        sourceName: d.sourceName,
        targetName: d.targetName,
        targetKind: d.targetKind,
        callCount: d.callCount,
        errorCount: d.errorCount,
      })),
      releases: releases.map((r) => ({
        id: String(r._id),
        version: r.version,
        environment: r.environment,
        deployedAt: r.deployedAt.toISOString(),
        commitSha: r.commitSha,
      })),
    };
  }

  /**
   * Operations Dashboard aggregate summary backed strictly by real records.
   */
  async getOperationsSummary(ownerId: string, projectId: string, environment?: string) {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const env = environment && environment !== 'all' ? environment.trim().toLowerCase() : null;
    const envFilter = env ? { environment: env } : {};

    const [
      activeIncidents,
      criticalAlerts,
      unresolvedIssues,
      recentReleases,
      notifStatsAgg,
      activeAlertCount,
    ] = await Promise.all([
      this.incidentModel
        .find({
          projectId: project._id,
          status: { $ne: 'resolved' },
          ...envFilter,
        })
        .sort({ startedAt: -1 })
        .limit(8)
        .lean()
        .exec(),
      this.alertEventModel
        .find({
          projectId: project._id,
          status: 'active',
          priority: { $in: ['critical', 'high'] },
          ...envFilter,
        })
        .sort({ triggeredAt: -1 })
        .limit(10)
        .lean()
        .exec(),
      this.issueModel
        .find({
          projectId: project._id,
          status: { $in: ['open', 'investigating'] },
          ...envFilter,
        })
        .sort({ priorityScore: -1, lastSeenAt: -1 })
        .limit(10)
        .lean()
        .exec(),
      this.releaseModel
        .find({ projectId: project._id, ...envFilter })
        .sort({ deployedAt: -1 })
        .limit(6)
        .lean()
        .exec(),
      this.notificationModel
        .aggregate<{ _id: string; count: number }>([
          { $match: { projectId: project._id, ownerId: new Types.ObjectId(ownerId) } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ])
        .exec(),
      this.alertEventModel
        .countDocuments({ projectId: project._id, status: 'active', ...envFilter })
        .exec(),
    ]);

    const deliveryCounts = { sent: 0, pending: 0, failed: 0, skipped: 0 };
    for (const row of notifStatsAgg) {
      if (row._id in deliveryCounts) {
        deliveryCounts[row._id as keyof typeof deliveryCounts] = row.count;
      }
    }

    return {
      projectId,
      environment: env,
      generatedAt: new Date().toISOString(),
      counts: {
        activeIncidents: activeIncidents.length,
        activeAlerts: activeAlertCount,
        criticalAlerts: criticalAlerts.filter((a) => a.priority === 'critical').length,
        unresolvedIssues: unresolvedIssues.length,
        recentReleases: recentReleases.length,
        failedDeliveries: deliveryCounts.failed,
      },
      deliveryStatus: deliveryCounts,
      activeIncidents: activeIncidents.map((i) => this.toView(i)),
      criticalAlerts: criticalAlerts.map((a) => ({
        id: String(a._id),
        title: a.title,
        priority: a.priority,
        status: a.status,
        serviceName: a.serviceName,
        environment: a.environment,
        issueId: a.issueId ? String(a.issueId) : null,
        escalationLevel: a.escalationLevel,
        triggeredAt: a.triggeredAt.toISOString(),
      })),
      unresolvedIssues: unresolvedIssues.map((iss) => ({
        id: String(iss._id),
        title: iss.title,
        severity: iss.severity,
        category: iss.category,
        serviceName: iss.serviceName,
        environment: iss.environment,
        priorityScore: iss.priorityScore,
        occurrenceCount: iss.occurrenceCount,
        lastSeenAt: iss.lastSeenAt.toISOString(),
      })),
      recentReleases: recentReleases.map((r) => ({
        id: String(r._id),
        version: r.version,
        environment: r.environment,
        services: r.services,
        commitSha: r.commitSha,
        author: r.author,
        deployedAt: r.deployedAt.toISOString(),
      })),
    };
  }
}
