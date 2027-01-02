import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { FilterQuery, Model } from 'mongoose';
import { Types } from 'mongoose';
import {
  ErrorGroup,
  type ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import { Incident, type IncidentDocument } from '../incidents/schemas/incident.schema.js';
import { Issue, type IssueDocument } from '../issues/schemas/issue.schema.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Trace, type TraceDocument } from '../telemetry/schemas/trace.schema.js';
import type {
  CompareReleasesQueryDto,
  ListReleasesQueryDto,
  RegisterReleaseDto,
} from './dto/releases.dto.js';
import {
  compareReleaseMetrics,
  computeReleaseWindowStats,
  detectReleaseRegressions,
  type ReleaseHealthStatus,
  type ReleaseRegressionFinding,
  type ReleaseWindowStats,
} from './releases-intelligence.util.js';
import { Release, type ReleaseDocument } from './schemas/release.schema.js';

export interface ReleaseView {
  id: string;
  projectId: string;
  version: string;
  environment: string;
  services: string[];
  deployedAt: string;
  commitSha: string | null;
  author: string | null;
  notes: string | null;
  source: 'api' | 'manual';
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ReleaseHealthView {
  release: ReleaseView;
  windowMinutes: number;
  status: ReleaseHealthStatus;
  assessmentNote: string;
  before: ReleaseWindowStats;
  after: ReleaseWindowStats;
  newErrors: Array<{
    id: string;
    name: string;
    title: string;
    occurrenceCount: number;
    firstSeenAt: string;
  }>;
  affectedServices: Array<{
    serviceName: string;
    requestCount: number;
    errorCount: number;
    errorRatePercent: number;
    avgLatencyMs: number;
  }>;
  affectedEndpoints: Array<{
    endpoint: string;
    requestCount: number;
    errorCount: number;
    errorRatePercent: number;
  }>;
  regressions: ReleaseRegressionFinding[];
  relatedIssuesCount: number;
  relatedIncidents: Array<{
    id: string;
    title: string;
    severity: string;
    status: string;
    startedAt: string;
  }>;
}

@Injectable()
export class ReleasesService {
  constructor(
    @InjectModel(Release.name)
    private readonly releaseModel: Model<ReleaseDocument>,
    @InjectModel(Trace.name)
    private readonly traceModel: Model<TraceDocument>,
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    @InjectModel(Issue.name)
    private readonly issueModel: Model<IssueDocument>,
    private readonly projectsService: ProjectsService,
    @Optional()
    @InjectModel(Incident.name)
    private readonly incidentModel?: Model<IncidentDocument>,
  ) {}

  private toView(doc: ReleaseDocument | Record<string, unknown>): ReleaseView {
    const raw = doc as Record<string, unknown>;
    const toIso = (val: unknown): string =>
      val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : new Date().toISOString();

    return {
      id: String(raw._id),
      projectId: String(raw.projectId),
      version: String(raw.version),
      environment: String(raw.environment),
      services: Array.isArray(raw.services) ? (raw.services as string[]) : [],
      deployedAt: toIso(raw.deployedAt),
      commitSha: raw.commitSha ? String(raw.commitSha) : null,
      author: raw.author ? String(raw.author) : null,
      notes: raw.notes ? String(raw.notes) : null,
      source: ((raw.source as string) ?? 'api') as 'api' | 'manual',
      metadata:
        raw.metadata && typeof raw.metadata === 'object'
          ? (raw.metadata as Record<string, unknown>)
          : {},
      createdAt: toIso(raw.createdAt),
    };
  }

  async registerRelease(ownerId: string, dto: RegisterReleaseDto): Promise<ReleaseView> {
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const env = dto.environment.trim().toLowerCase();
    const version = dto.version.trim();
    const services = Array.from(
      new Set((dto.services ?? []).map((s) => s.trim()).filter(Boolean)),
    );
    const deployedAt = dto.deployedAt ? new Date(dto.deployedAt) : new Date();

    const existing = await this.releaseModel
      .findOne({ projectId: project._id, environment: env, version })
      .lean()
      .exec();
    if (existing) {
      throw new ConflictException(
        `Release "${version}" is already registered for environment "${env}".`,
      );
    }

    const created = await this.releaseModel.create({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      version,
      environment: env,
      services,
      deployedAt,
      commitSha: dto.commitSha?.trim() || null,
      author: dto.author?.trim() || null,
      notes: dto.notes?.trim() || null,
      source: dto.source ?? 'api',
      metadata: dto.metadata ?? {},
    });

    return this.toView(created.toObject());
  }

  async listReleases(ownerId: string, query: ListReleasesQueryDto) {
    const project = await this.projectsService.assertOwnedProject(ownerId, query.projectId);
    const filter: FilterQuery<ReleaseDocument> = { projectId: project._id };
    if (query.environment && query.environment !== 'all') {
      filter.environment = query.environment.trim().toLowerCase();
    }
    if (query.serviceName && query.serviceName !== 'all') {
      filter.services = query.serviceName.trim();
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.releaseModel
        .find(filter)
        .sort({ deployedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.releaseModel.countDocuments(filter).exec(),
    ]);

    return {
      items: items.map((r) => this.toView(r)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getReleaseHealth(
    ownerId: string,
    projectId: string,
    releaseId: string,
    windowMinutes = 60,
  ): Promise<ReleaseHealthView> {
    if (!Types.ObjectId.isValid(releaseId)) {
      throw new NotFoundException('Release not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const release = await this.releaseModel
      .findOne({ _id: new Types.ObjectId(releaseId), projectId: project._id })
      .lean()
      .exec();
    if (!release) {
      throw new NotFoundException('Release not found.');
    }

    const winMin = Math.max(5, Math.min(10080, windowMinutes));
    const winMs = winMin * 60_000;
    const deployedMs = release.deployedAt.getTime();
    const beforeStart = new Date(deployedMs - winMs);
    const afterEnd = new Date(deployedMs + winMs);

    const baseTraceFilter: FilterQuery<TraceDocument> = {
      projectId: project._id,
      environment: release.environment,
    };
    if (release.services.length > 0) {
      baseTraceFilter.serviceName = { $in: release.services };
    }

    const [beforeTraces, afterTraces, newErrors, relatedIssuesCount, relatedIncidents] =
      await Promise.all([
        this.traceModel
          .find(
            { ...baseTraceFilter, startedAt: { $gte: beforeStart, $lt: release.deployedAt } },
            { duration: 1, status: 1, errorCount: 1 },
          )
          .limit(3000)
          .lean()
          .exec(),
        this.traceModel
          .find(
            { ...baseTraceFilter, startedAt: { $gte: release.deployedAt, $lte: afterEnd } },
            { duration: 1, status: 1, errorCount: 1, serviceName: 1, operationName: 1 },
          )
          .limit(3000)
          .lean()
          .exec(),
        this.errorGroupModel
          .find({
            projectId: project._id,
            affectedEnvironments: release.environment,
            firstSeenAt: { $gte: release.deployedAt, $lte: afterEnd },
            ...(release.services.length > 0
              ? { affectedServices: { $in: release.services } }
              : {}),
          })
          .sort({ occurrenceCount: -1, firstSeenAt: -1 })
          .limit(15)
          .lean()
          .exec(),
        this.issueModel
          .countDocuments({
            projectId: project._id,
            environment: release.environment,
            firstSeenAt: { $gte: release.deployedAt, $lte: afterEnd },
          })
          .exec(),
        this.incidentModel
          ? this.incidentModel
              .find(
                {
                  projectId: project._id,
                  $or: [
                    { releaseIds: release._id },
                    { deploymentVersion: release.version },
                  ],
                },
                { title: 1, severity: 1, status: 1, startedAt: 1 },
              )
              .sort({ startedAt: -1 })
              .limit(10)
              .lean()
              .exec()
          : Promise.resolve([]),
      ]);

    const before = computeReleaseWindowStats(beforeTraces, winMin);
    const after = computeReleaseWindowStats(afterTraces, winMin);
    const evaluation = detectReleaseRegressions({
      before,
      after,
      newErrorGroupCount: newErrors.length,
    });

    // Aggregate affected services & endpoints from post-deploy telemetry
    const svcMap = new Map<string, { req: number; err: number; latSum: number }>();
    const epMap = new Map<string, { req: number; err: number }>();
    for (const t of afterTraces) {
      const svc = t.serviceName || 'unknown';
      const isErr = t.status === 'error' || (t.errorCount ?? 0) > 0;
      const curSvc = svcMap.get(svc) ?? { req: 0, err: 0, latSum: 0 };
      curSvc.req += 1;
      if (isErr) curSvc.err += 1;
      curSvc.latSum += Number.isFinite(t.duration) ? t.duration : 0;
      svcMap.set(svc, curSvc);

      const ep = t.operationName || 'unknown';
      const curEp = epMap.get(ep) ?? { req: 0, err: 0 };
      curEp.req += 1;
      if (isErr) curEp.err += 1;
      epMap.set(ep, curEp);
    }

    const affectedServices = Array.from(svcMap.entries())
      .map(([serviceName, s]) => ({
        serviceName,
        requestCount: s.req,
        errorCount: s.err,
        errorRatePercent: Number(((s.err / s.req) * 100).toFixed(1)),
        avgLatencyMs: Math.round(s.latSum / s.req),
      }))
      .sort((a, b) => b.errorRatePercent - a.errorRatePercent || b.requestCount - a.requestCount);

    const affectedEndpoints = Array.from(epMap.entries())
      .map(([endpoint, e]) => ({
        endpoint,
        requestCount: e.req,
        errorCount: e.err,
        errorRatePercent: Number(((e.err / e.req) * 100).toFixed(1)),
      }))
      .sort((a, b) => b.errorRatePercent - a.errorRatePercent || b.requestCount - a.requestCount)
      .slice(0, 10);

    return {
      release: this.toView(release),
      windowMinutes: winMin,
      status: evaluation.status,
      assessmentNote: evaluation.assessmentNote,
      before,
      after,
      newErrors: newErrors.map((e) => ({
        id: String(e._id),
        name: e.name,
        title: e.title,
        occurrenceCount: e.occurrenceCount,
        firstSeenAt: e.firstSeenAt.toISOString(),
      })),
      affectedServices,
      affectedEndpoints,
      regressions: evaluation.findings,
      relatedIssuesCount,
      relatedIncidents: relatedIncidents.map((inc) => ({
        id: String(inc._id),
        title: inc.title,
        severity: inc.severity,
        status: inc.status,
        startedAt: inc.startedAt.toISOString(),
      })),
    };
  }

  async compareReleases(ownerId: string, query: CompareReleasesQueryDto) {
    const winMin = query.windowMinutes ?? 60;
    const [baseHealth, targetHealth] = await Promise.all([
      this.getReleaseHealth(ownerId, query.projectId, query.baseId, winMin),
      this.getReleaseHealth(ownerId, query.projectId, query.targetId, winMin),
    ]);

    const deltas = compareReleaseMetrics(
      {
        ...baseHealth.after,
        issueCount: baseHealth.relatedIssuesCount,
        incidentCount: baseHealth.relatedIncidents.length,
      },
      {
        ...targetHealth.after,
        issueCount: targetHealth.relatedIssuesCount,
        incidentCount: targetHealth.relatedIncidents.length,
      },
    );

    return {
      windowMinutes: winMin,
      base: {
        release: baseHealth.release,
        status: baseHealth.status,
        stats: baseHealth.after,
        issueCount: baseHealth.relatedIssuesCount,
        incidentCount: baseHealth.relatedIncidents.length,
        regressions: baseHealth.regressions,
      },
      target: {
        release: targetHealth.release,
        status: targetHealth.status,
        stats: targetHealth.after,
        issueCount: targetHealth.relatedIssuesCount,
        incidentCount: targetHealth.relatedIncidents.length,
        regressions: targetHealth.regressions,
      },
      deltas,
    };
  }

  async deleteRelease(ownerId: string, projectId: string, releaseId: string) {
    if (!Types.ObjectId.isValid(releaseId)) {
      throw new NotFoundException('Release not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const deleted = await this.releaseModel
      .findOneAndDelete({
        _id: new Types.ObjectId(releaseId),
        projectId: project._id,
      })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Release not found.');
    }
    return { deleted: true as const };
  }
}
