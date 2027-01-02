import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, SortOrder, Types } from 'mongoose';
import {
  AlertEvent,
  AlertEventDocument,
} from '../alerts/schemas/alert-event.schema.js';
import {
  ErrorGroup,
  ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import type { LiveActivityEvent } from '../observability/live-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Span, SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import type {
  ListTracesQueryDto,
  TraceActivityQueryDto,
  TraceSearchQueryDto,
  TraceStatsQueryDto,
} from './dto/list-traces-query.dto.js';

export interface TraceView {
  id: string;
  traceId: string;
  projectId: string;
  serviceName: string;
  environment: string;
  operationName: string;
  httpMethod: string | null;
  statusCode: number | null;
  startedAt: string;
  completedAt: string;
  duration: number;
  status: 'ok' | 'error';
  eventCount: number;
  errorCount: number;
  createdAt: string;
}

export interface SpanView {
  id: string;
  schemaVersion: string;
  eventId: string;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  projectId: string;
  serviceName: string;
  serviceNamespace: string | null;
  serviceVersion: string | null;
  serviceInstanceId: string | null;
  spanKind: number | null;
  environment: string;
  eventType: string;
  operationName: string;
  startedAt: string;
  completedAt: string;
  duration: number;
  status: 'ok' | 'error';
  statusMessage: string | null;
  request: Span['request'];
  response: Span['response'];
  error: Span['error'];
  spanEvents: Span['spanEvents'];
  spanLinks: Span['spanLinks'];
  metadata: Span['metadata'];
}

export interface PaginatedTracesView {
  items: TraceView[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface TraceActivityBucket {
  label: string;
  timestamp: string;
  requests: number;
  errors: number;
  avgDurationMs: number;
}

export type ServiceHealthStatus = 'healthy' | 'degraded' | 'down' | 'unknown';

export interface ServiceHealthView {
  serviceName: string;
  status: ServiceHealthStatus;
  total: number;
  successful: number;
  failed: number;
  errorRate: number;
  avgDuration: number;
  maxDuration: number;
  lastSeenAt: string;
  environments: string[];
}

export interface ProjectTraceStatsView {
  total: number;
  successful: number;
  failed: number;
  errorRate: number;
  avgDuration: number;
  hasTelemetry: boolean;
  services: string[];
  environments: string[];
  serviceHealth: ServiceHealthView[];
  buckets: TraceActivityBucket[];
  recentTraces: TraceView[];
  recentErrors: TraceView[];
}

export interface GlobalSearchErrorItem {
  id: string;
  name: string;
  title: string;
  message: string;
  status: string;
  occurrenceCount: number;
  latestTraceId: string;
  affectedServices: string[];
  lastSeenAt: string;
}

export interface GlobalSearchLogItem {
  id: string;
  eventId: string;
  traceId: string;
  spanId: string;
  serviceName: string;
  environment: string;
  eventType: string;
  operationName: string;
  status: 'ok' | 'error';
  duration: number;
  errorMessage: string | null;
  startedAt: string;
}

export interface GlobalSearchServiceItem {
  serviceName: string;
  status: ServiceHealthStatus;
  total: number;
  failed: number;
  errorRate: number;
  avgDuration: number;
  lastSeenAt: string;
}

export interface GlobalSearchAlertItem {
  id: string;
  title: string;
  message: string;
  severity: string;
  environment: string | null;
  triggeredAt: string;
}

export interface GlobalSearchResultView {
  query: string;
  traces: TraceView[];
  errors: GlobalSearchErrorItem[];
  logs: GlobalSearchLogItem[];
  services: GlobalSearchServiceItem[];
  alerts: GlobalSearchAlertItem[];
  totalMatches: number;
}

type BucketGranularity = 'minute' | 'hour' | 'day';

const DEFAULT_SLOW_SERVICE_THRESHOLD_MS = 1000;

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatBucketLabel(date: Date, granularity: BucketGranularity): string {
  if (granularity === 'day') {
    return date.toISOString().slice(5, 10);
  }
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return granularity === 'minute' ? `${hh}:${mm}` : `${hh}:00`;
}

function classifyServiceHealth(
  total: number,
  failed: number,
  errorRate: number,
  avgDuration: number,
  slowThresholdMs: number,
): ServiceHealthStatus {
  if (total <= 0) return 'unknown';
  if (errorRate >= 5 || failed === total) return 'down';
  if (errorRate > 0 || avgDuration >= slowThresholdMs) return 'degraded';
  return 'healthy';
}

const SERVICE_STATUS_RANK: Record<ServiceHealthStatus, number> = {
  down: 0,
  degraded: 1,
  unknown: 2,
  healthy: 3,
};

@Injectable()
export class TracesService {
  constructor(
    @InjectModel(Trace.name) private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name) private readonly spanModel: Model<SpanDocument>,
    private readonly projectsService: ProjectsService,
    @Optional()
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel?: Model<ErrorGroupDocument>,
    @Optional()
    @InjectModel(AlertEvent.name)
    private readonly alertEventModel?: Model<AlertEventDocument>,
  ) {}

  toTraceView(doc: TraceDocument): TraceView {
    return {
      id: doc._id.toString(),
      traceId: doc.traceId,
      projectId: doc.projectId.toString(),
      serviceName: doc.serviceName,
      environment: doc.environment,
      operationName: doc.operationName,
      httpMethod: doc.httpMethod ?? null,
      statusCode: doc.statusCode ?? null,
      startedAt: doc.startedAt.toISOString(),
      completedAt: doc.completedAt.toISOString(),
      duration: doc.duration,
      status: doc.status,
      eventCount: doc.eventCount,
      errorCount: doc.errorCount,
      createdAt: doc.createdAt.toISOString(),
    };
  }

  toSpanView(doc: SpanDocument): SpanView {
    return {
      id: doc._id.toString(),
      schemaVersion: doc.schemaVersion,
      eventId: doc.eventId,
      traceId: doc.traceId,
      spanId: doc.spanId,
      parentSpanId: doc.parentSpanId ?? null,
      projectId: doc.projectId.toString(),
      serviceName: doc.serviceName,
      serviceNamespace: doc.serviceNamespace ?? null,
      serviceVersion: doc.serviceVersion ?? null,
      serviceInstanceId: doc.serviceInstanceId ?? null,
      spanKind: typeof doc.spanKind === 'number' ? doc.spanKind : null,
      environment: doc.environment,
      eventType: doc.eventType,
      operationName: doc.operationName,
      startedAt: doc.startedAt.toISOString(),
      completedAt: doc.completedAt.toISOString(),
      duration: doc.duration,
      status: doc.status,
      statusMessage: doc.statusMessage ?? null,
      request: doc.request ?? null,
      response: doc.response ?? null,
      error: doc.error ?? null,
      spanEvents: doc.spanEvents ?? null,
      spanLinks: doc.spanLinks ?? null,
      metadata: doc.metadata ?? null,
    };
  }

  async getProjectStats(
    ownerId: string,
    query: TraceStatsQueryDto,
  ): Promise<ProjectTraceStatsView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );

    const projectFilter: Record<string, unknown> = { projectId: project._id };
    const filter: Record<string, unknown> = { projectId: project._id };

    if (query.environment) {
      filter.environment = query.environment.trim().toLowerCase();
    }
    if (query.serviceName) {
      filter.serviceName = query.serviceName.trim();
    }
    if (query.from || query.to) {
      const range: Record<string, Date> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.startedAt = range;
    }

    const fromMs = query.from ? new Date(query.from).getTime() : Date.now() - 24 * 60 * 60_000;
    const toMs = query.to ? new Date(query.to).getTime() : Date.now();
    const spanMs = Math.max(0, toMs - fromMs);
    const granularity: BucketGranularity =
      spanMs <= 2 * 60 * 60_000
        ? 'minute'
        : spanMs <= 48 * 60 * 60_000
          ? 'hour'
          : 'day';
    const bucketFormat =
      granularity === 'day'
        ? '%Y-%m-%d'
        : granularity === 'hour'
          ? '%Y-%m-%dT%H:00:00.000Z'
          : '%Y-%m-%dT%H:%M:00.000Z';
    const bucketLimit = granularity === 'minute' ? 60 : granularity === 'hour' ? 48 : 90;
    const slowThresholdMs =
      typeof project.slowTraceThresholdMs === 'number' && project.slowTraceThresholdMs > 0
        ? project.slowTraceThresholdMs
        : DEFAULT_SLOW_SERVICE_THRESHOLD_MS;

    const [facetResult, services, environments, recentTraceDocs, recentErrorDocs, totalEver] =
      await Promise.all([
        this.traceModel
          .aggregate<{
            summary: Array<{
              total: number;
              failed: number;
              avgDuration: number;
            }>;
            buckets: Array<{
              _id: string;
              requests: number;
              errors: number;
              avgDurationMs: number;
            }>;
            serviceHealth: Array<{
              _id: string;
              total: number;
              failed: number;
              avgDuration: number;
              maxDuration: number;
              lastSeenAt: Date;
              environments: string[];
            }>;
          }>([
            { $match: filter },
            {
              $facet: {
                summary: [
                  {
                    $group: {
                      _id: null,
                      total: { $sum: 1 },
                      failed: {
                        $sum: {
                          $cond: [
                            {
                              $or: [
                                { $eq: ['$status', 'error'] },
                                { $gt: ['$errorCount', 0] },
                              ],
                            },
                            1,
                            0,
                          ],
                        },
                      },
                      avgDuration: { $avg: '$duration' },
                    },
                  },
                ],
                buckets: [
                  {
                    $group: {
                      _id: {
                        $dateToString: {
                          format: bucketFormat,
                          date: '$startedAt',
                          timezone: 'UTC',
                        },
                      },
                      requests: { $sum: 1 },
                      errors: {
                        $sum: {
                          $cond: [
                            {
                              $or: [
                                { $eq: ['$status', 'error'] },
                                { $gt: ['$errorCount', 0] },
                              ],
                            },
                            1,
                            0,
                          ],
                        },
                      },
                      avgDurationMs: { $avg: '$duration' },
                    },
                  },
                  { $sort: { _id: -1 } },
                  { $limit: bucketLimit },
                  { $sort: { _id: 1 } },
                ],
                serviceHealth: [
                  {
                    $group: {
                      _id: '$serviceName',
                      total: { $sum: 1 },
                      failed: {
                        $sum: {
                          $cond: [
                            {
                              $or: [
                                { $eq: ['$status', 'error'] },
                                { $gt: ['$errorCount', 0] },
                              ],
                            },
                            1,
                            0,
                          ],
                        },
                      },
                      avgDuration: { $avg: '$duration' },
                      maxDuration: { $max: '$duration' },
                      lastSeenAt: { $max: '$startedAt' },
                      environments: { $addToSet: '$environment' },
                    },
                  },
                  { $sort: { total: -1 } },
                  { $limit: 25 },
                ],
              },
            },
          ])
          .exec(),
        this.traceModel.distinct('serviceName', projectFilter).exec(),
        this.traceModel.distinct('environment', projectFilter).exec(),
        this.traceModel
          .find(filter)
          .sort({ startedAt: -1, _id: -1 })
          .limit(6)
          .exec(),
        this.traceModel
          .find({
            ...filter,
            $or: [{ status: 'error' }, { errorCount: { $gt: 0 } }],
          })
          .sort({ startedAt: -1, _id: -1 })
          .limit(5)
          .exec(),
        this.traceModel.countDocuments(projectFilter).exec(),
      ]);

    const summary = facetResult[0]?.summary?.[0];
    const total = summary?.total ?? 0;
    const failed = summary?.failed ?? 0;
    const successful = Math.max(0, total - failed);
    const errorRate = total > 0 ? Math.round((failed / total) * 10000) / 100 : 0;
    const avgDuration = summary?.avgDuration
      ? Math.round(summary.avgDuration * 100) / 100
      : 0;

    const rawBuckets = facetResult[0]?.buckets ?? [];
    const buckets: TraceActivityBucket[] = rawBuckets.map((b) => {
      const parsed = new Date(granularity === 'day' ? `${b._id}T00:00:00.000Z` : b._id);
      return {
        label: Number.isNaN(parsed.getTime())
          ? b._id
          : formatBucketLabel(parsed, granularity),
        timestamp: Number.isNaN(parsed.getTime()) ? b._id : parsed.toISOString(),
        requests: b.requests,
        errors: b.errors,
        avgDurationMs: Math.round((b.avgDurationMs ?? 0) * 100) / 100,
      };
    });

    const serviceHealth: ServiceHealthView[] = (facetResult[0]?.serviceHealth ?? [])
      .filter((row) => Boolean(row._id))
      .map((row) => {
        const svcTotal = row.total ?? 0;
        const svcFailed = row.failed ?? 0;
        const svcSuccessful = Math.max(0, svcTotal - svcFailed);
        const svcErrorRate =
          svcTotal > 0 ? Math.round((svcFailed / svcTotal) * 10000) / 100 : 0;
        const svcAvgDuration = row.avgDuration
          ? Math.round(row.avgDuration * 100) / 100
          : 0;
        return {
          serviceName: row._id,
          status: classifyServiceHealth(
            svcTotal,
            svcFailed,
            svcErrorRate,
            svcAvgDuration,
            slowThresholdMs,
          ),
          total: svcTotal,
          successful: svcSuccessful,
          failed: svcFailed,
          errorRate: svcErrorRate,
          avgDuration: svcAvgDuration,
          maxDuration: Math.round((row.maxDuration ?? 0) * 100) / 100,
          lastSeenAt:
            row.lastSeenAt instanceof Date
              ? row.lastSeenAt.toISOString()
              : String(row.lastSeenAt),
          environments: Array.isArray(row.environments)
            ? row.environments.filter(Boolean).sort()
            : [],
        };
      })
      .sort((a, b) => {
        const rankDiff = SERVICE_STATUS_RANK[a.status] - SERVICE_STATUS_RANK[b.status];
        if (rankDiff !== 0) return rankDiff;
        return b.total - a.total;
      });

    return {
      total,
      successful,
      failed,
      errorRate,
      avgDuration,
      hasTelemetry: totalEver > 0,
      services: (services as string[]).filter(Boolean).sort(),
      environments: (environments as string[]).filter(Boolean).sort(),
      serviceHealth,
      buckets,
      recentTraces: recentTraceDocs.map((d) => this.toTraceView(d)),
      recentErrors: recentErrorDocs.map((d) => this.toTraceView(d)),
    };
  }

  async getActivityFeed(
    ownerId: string,
    query: TraceActivityQueryDto,
  ): Promise<LiveActivityEvent[]> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );

    const limit = Math.min(100, Math.max(1, query.limit ?? 30));
    const perSourceLimit = Math.min(40, Math.max(10, limit));
    const env = query.environment?.trim().toLowerCase() || undefined;

    const dateRange: Record<string, Date> = {};
    if (query.from) dateRange.$gte = new Date(query.from);
    if (query.to) dateRange.$lte = new Date(query.to);
    const hasRange = Object.keys(dateRange).length > 0;

    const traceFilter: Record<string, unknown> = { projectId: project._id };
    const spanFilter: Record<string, unknown> = {
      projectId: project._id,
      $or: [{ eventType: { $in: ['custom', 'error'] } }, { status: 'error' }],
    };
    const errorFilter: Record<string, unknown> = { projectId: project._id };
    const alertFilter: Record<string, unknown> = { projectId: project._id };

    if (env) {
      traceFilter.environment = env;
      spanFilter.environment = env;
      errorFilter.affectedEnvironments = env;
      alertFilter.$or = [{ environment: env }, { environment: null }];
    }
    if (hasRange) {
      traceFilter.startedAt = dateRange;
      spanFilter.startedAt = dateRange;
      errorFilter.lastSeenAt = dateRange;
      alertFilter.triggeredAt = dateRange;
    }

    const [traceDocs, spanDocs, errorDocs, alertDocs] = await Promise.all([
      this.traceModel
        .find(traceFilter)
        .sort({ startedAt: -1, _id: -1 })
        .limit(perSourceLimit)
        .exec(),
      this.spanModel
        .find(spanFilter, {
          eventId: 1,
          traceId: 1,
          serviceName: 1,
          environment: 1,
          eventType: 1,
          operationName: 1,
          status: 1,
          duration: 1,
          startedAt: 1,
          'request.method': 1,
          'response.statusCode': 1,
          'error.name': 1,
          'error.message': 1,
        })
        .sort({ startedAt: -1, _id: -1 })
        .limit(perSourceLimit)
        .exec(),
      this.errorGroupModel
        ? this.errorGroupModel
            .find(
              errorFilter,
              'name title message operationName affectedServices affectedEnvironments latestTraceId lastSeenAt',
            )
            .sort({ lastSeenAt: -1, _id: -1 })
            .limit(Math.min(20, perSourceLimit))
            .exec()
        : Promise.resolve([]),
      this.alertEventModel
        ? this.alertEventModel
            .find(alertFilter, {
              title: 1,
              message: 1,
              severity: 1,
              environment: 1,
              triggeredAt: 1,
            })
            .sort({ triggeredAt: -1, _id: -1 })
            .limit(Math.min(20, perSourceLimit))
            .exec()
        : Promise.resolve([]),
    ]);

    const projectIdStr = project._id.toString();
    const events: LiveActivityEvent[] = [];

    for (const trace of traceDocs) {
      events.push({
        id: `trace:${trace.traceId}`,
        kind: 'trace',
        projectId: projectIdStr,
        environment: trace.environment,
        serviceName: trace.serviceName,
        title: trace.operationName.slice(0, 180),
        subtitle: `${trace.serviceName} · ${trace.environment}`,
        status: trace.status === 'error' || trace.errorCount > 0 ? 'error' : 'ok',
        statusCode: trace.statusCode ?? null,
        duration: trace.duration,
        traceId: trace.traceId,
        errorGroupId: null,
        httpMethod: trace.httpMethod ?? null,
        timestamp: trace.startedAt.toISOString(),
      });
    }

    for (const span of spanDocs) {
      const isErr = span.status === 'error' || span.eventType === 'error' || Boolean(span.error);
      events.push({
        id: isErr ? `span-err:${span.eventId}` : `span:${span.eventId}`,
        kind: isErr ? 'error' : 'log',
        projectId: projectIdStr,
        environment: span.environment,
        serviceName: span.serviceName,
        title: isErr
          ? span.error?.name
            ? `${span.error.name}: ${span.error.message}`.slice(0, 180)
            : `Error in ${span.operationName}`.slice(0, 180)
          : span.operationName.slice(0, 180),
        subtitle: span.operationName,
        status: isErr ? 'error' : 'info',
        statusCode: span.response?.statusCode ?? null,
        duration: span.duration,
        traceId: span.traceId,
        errorGroupId: null,
        httpMethod: span.request?.method ?? null,
        timestamp: span.startedAt.toISOString(),
      });
    }

    for (const errGroup of errorDocs) {
      events.push({
        id: `error:${errGroup._id.toString()}`,
        kind: 'error',
        projectId: projectIdStr,
        environment: env ?? errGroup.affectedEnvironments?.[0] ?? null,
        serviceName: errGroup.affectedServices?.[0] ?? null,
        title: (errGroup.title || `${errGroup.name}: ${errGroup.message}`).slice(0, 180),
        subtitle: errGroup.operationName,
        status: 'error',
        statusCode: null,
        duration: null,
        traceId: errGroup.latestTraceId || null,
        errorGroupId: errGroup._id.toString(),
        httpMethod: null,
        timestamp: errGroup.lastSeenAt.toISOString(),
      });
    }

    for (const alert of alertDocs) {
      events.push({
        id: `alert:${alert._id.toString()}`,
        kind: 'alert',
        projectId: projectIdStr,
        environment: alert.environment ?? null,
        serviceName: null,
        title: alert.title.slice(0, 180),
        subtitle: alert.message.slice(0, 220),
        status:
          alert.severity === 'critical'
            ? 'error'
            : alert.severity === 'warning'
              ? 'warning'
              : 'info',
        statusCode: null,
        duration: null,
        traceId: null,
        errorGroupId: null,
        httpMethod: null,
        timestamp: alert.triggeredAt.toISOString(),
      });
    }

    const deduped = new Map<string, LiveActivityEvent>();
    for (const event of events) {
      const existing = deduped.get(event.id);
      if (!existing || existing.timestamp < event.timestamp) {
        deduped.set(event.id, event);
      }
    }

    return Array.from(deduped.values())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async globalSearch(
    ownerId: string,
    query: TraceSearchQueryDto,
  ): Promise<GlobalSearchResultView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );

    const trimmed = query.q.trim();
    if (!trimmed) {
      return {
        query: '',
        traces: [],
        errors: [],
        logs: [],
        services: [],
        alerts: [],
        totalMatches: 0,
      };
    }

    const limit = Math.min(25, Math.max(1, query.limit ?? 8));
    const pattern = new RegExp(escapeRegex(trimmed), 'i');
    const env = query.environment?.trim().toLowerCase() || undefined;
    const slowThresholdMs =
      typeof project.slowTraceThresholdMs === 'number' && project.slowTraceThresholdMs > 0
        ? project.slowTraceThresholdMs
        : DEFAULT_SLOW_SERVICE_THRESHOLD_MS;

    const dateRange: Record<string, Date> = {};
    if (query.from) dateRange.$gte = new Date(query.from);
    if (query.to) dateRange.$lte = new Date(query.to);
    const hasRange = Object.keys(dateRange).length > 0;

    const traceFilter: Record<string, unknown> = {
      projectId: project._id,
      $or: [
        { traceId: pattern },
        { operationName: pattern },
        { serviceName: pattern },
        { httpMethod: pattern },
      ],
    };
    const spanFilter: Record<string, unknown> = {
      projectId: project._id,
      $or: [
        { eventId: pattern },
        { spanId: pattern },
        { traceId: pattern },
        { operationName: pattern },
        { serviceName: pattern },
        { 'error.message': pattern },
        { 'error.name': pattern },
      ],
    };
    const serviceMatch: Record<string, unknown> = {
      projectId: project._id,
      serviceName: pattern,
    };
    const errorFilter: Record<string, unknown> = {
      projectId: project._id,
      $or: [
        { name: pattern },
        { title: pattern },
        { message: pattern },
        { operationName: pattern },
        { affectedServices: pattern },
        { latestTraceId: pattern },
      ],
    };
    const alertFilter: Record<string, unknown> = {
      projectId: project._id,
      $or: [{ title: pattern }, { message: pattern }],
    };

    if (env) {
      traceFilter.environment = env;
      spanFilter.environment = env;
      serviceMatch.environment = env;
      errorFilter.affectedEnvironments = env;
      alertFilter.environment = env;
    }
    if (hasRange) {
      traceFilter.startedAt = dateRange;
      spanFilter.startedAt = dateRange;
      serviceMatch.startedAt = dateRange;
      errorFilter.lastSeenAt = dateRange;
      alertFilter.triggeredAt = dateRange;
    }

    const [traceDocs, spanDocs, serviceRows, errorDocs, alertDocs] = await Promise.all([
      this.traceModel
        .find(traceFilter)
        .sort({ startedAt: -1, _id: -1 })
        .limit(limit)
        .exec(),
      this.spanModel
        .find(spanFilter, {
          eventId: 1,
          traceId: 1,
          spanId: 1,
          serviceName: 1,
          environment: 1,
          eventType: 1,
          operationName: 1,
          status: 1,
          duration: 1,
          startedAt: 1,
          'error.message': 1,
        })
        .sort({ startedAt: -1, _id: -1 })
        .limit(limit)
        .exec(),
      this.traceModel
        .aggregate<{
          _id: string;
          total: number;
          failed: number;
          avgDuration: number;
          lastSeenAt: Date;
        }>([
          { $match: serviceMatch },
          {
            $group: {
              _id: '$serviceName',
              total: { $sum: 1 },
              failed: {
                $sum: {
                  $cond: [
                    {
                      $or: [
                        { $eq: ['$status', 'error'] },
                        { $gt: ['$errorCount', 0] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
              avgDuration: { $avg: '$duration' },
              lastSeenAt: { $max: '$startedAt' },
            },
          },
          { $sort: { total: -1 } },
          { $limit: limit },
        ])
        .exec(),
      this.errorGroupModel
        ? this.errorGroupModel
            .find(
              errorFilter,
              'name title message status occurrenceCount latestTraceId affectedServices lastSeenAt',
            )
            .sort({ lastSeenAt: -1, _id: -1 })
            .limit(limit)
            .exec()
        : Promise.resolve([]),
      this.alertEventModel
        ? this.alertEventModel
            .find(alertFilter, {
              title: 1,
              message: 1,
              severity: 1,
              environment: 1,
              triggeredAt: 1,
            })
            .sort({ triggeredAt: -1, _id: -1 })
            .limit(limit)
            .exec()
        : Promise.resolve([]),
    ]);

    const traces = traceDocs.map((d) => this.toTraceView(d));
    const logs: GlobalSearchLogItem[] = spanDocs.map((s) => ({
      id: s._id.toString(),
      eventId: s.eventId,
      traceId: s.traceId,
      spanId: s.spanId,
      serviceName: s.serviceName,
      environment: s.environment,
      eventType: s.eventType,
      operationName: s.operationName,
      status: s.status,
      duration: s.duration,
      errorMessage: s.error?.message ? s.error.message.slice(0, 200) : null,
      startedAt: s.startedAt.toISOString(),
    }));
    const services: GlobalSearchServiceItem[] = serviceRows
      .filter((r) => Boolean(r._id))
      .map((r) => {
        const svcTotal = r.total ?? 0;
        const svcFailed = r.failed ?? 0;
        const svcErrorRate =
          svcTotal > 0 ? Math.round((svcFailed / svcTotal) * 10000) / 100 : 0;
        const svcAvgDuration = r.avgDuration
          ? Math.round(r.avgDuration * 100) / 100
          : 0;
        return {
          serviceName: r._id,
          status: classifyServiceHealth(
            svcTotal,
            svcFailed,
            svcErrorRate,
            svcAvgDuration,
            slowThresholdMs,
          ),
          total: svcTotal,
          failed: svcFailed,
          errorRate: svcErrorRate,
          avgDuration: svcAvgDuration,
          lastSeenAt:
            r.lastSeenAt instanceof Date
              ? r.lastSeenAt.toISOString()
              : String(r.lastSeenAt),
        };
      });
    const errors: GlobalSearchErrorItem[] = errorDocs.map((e) => ({
      id: e._id.toString(),
      name: e.name,
      title: e.title,
      message: e.message.slice(0, 200),
      status: e.status,
      occurrenceCount: e.occurrenceCount,
      latestTraceId: e.latestTraceId,
      affectedServices: e.affectedServices ?? [],
      lastSeenAt: e.lastSeenAt.toISOString(),
    }));
    const alerts: GlobalSearchAlertItem[] = alertDocs.map((a) => ({
      id: a._id.toString(),
      title: a.title,
      message: a.message.slice(0, 200),
      severity: a.severity,
      environment: a.environment ?? null,
      triggeredAt: a.triggeredAt.toISOString(),
    }));

    return {
      query: trimmed,
      traces,
      errors,
      logs,
      services,
      alerts,
      totalMatches:
        traces.length + errors.length + logs.length + services.length + alerts.length,
    };
  }

  async list(
    ownerId: string,
    query: ListTracesQueryDto,
    errorsOnly = false,
  ): Promise<PaginatedTracesView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );

    const filter: Record<string, unknown> = {
      projectId: project._id,
    };

    if (errorsOnly) {
      filter.$or = [{ status: 'error' }, { errorCount: { $gt: 0 } }];
    } else if (query.status) {
      filter.status = query.status;
    }

    if (query.httpMethod) {
      filter.httpMethod = query.httpMethod.trim().toUpperCase();
    }
    if (query.environment) {
      filter.environment = query.environment.trim().toLowerCase();
    }
    if (query.serviceName) {
      filter.serviceName = query.serviceName.trim();
    }

    if (query.from || query.to) {
      const range: Record<string, Date> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.startedAt = range;
    }

    if (query.minDuration !== undefined || query.maxDuration !== undefined) {
      const durationRange: Record<string, number> = {};
      if (query.minDuration !== undefined) durationRange.$gte = query.minDuration;
      if (query.maxDuration !== undefined) durationRange.$lte = query.maxDuration;
      filter.duration = durationRange;
    }

    if (query.search && query.search.trim().length > 0) {
      const pattern = new RegExp(escapeRegex(query.search.trim()), 'i');
      const searchClause = [{ traceId: pattern }, { operationName: pattern }];
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchClause }];
        delete filter.$or;
      } else {
        filter.$or = searchClause;
      }
    }

    const sortDir: SortOrder = query.sortOrder === 'asc' ? 1 : -1;
    const sort: Record<string, SortOrder> = {
      [query.sortBy]: sortDir,
      _id: sortDir,
    };

    const skip = (query.page - 1) * query.limit;

    const [docs, total] = await Promise.all([
      this.traceModel
        .find(filter)
        .sort(sort)
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.traceModel.countDocuments(filter).exec(),
    ]);

    return {
      items: docs.map((d) => this.toTraceView(d)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getTraceDetail(
    ownerId: string,
    projectId: string,
    traceId: string,
  ): Promise<{ trace: TraceView; spans: SpanView[] }> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const trace = await this.traceModel
      .findOne({
        projectId: new Types.ObjectId(project._id.toString()),
        traceId: traceId.trim(),
      })
      .exec();

    if (!trace) {
      throw new NotFoundException('Trace not found.');
    }

    const spans = await this.spanModel
      .find({
        projectId: project._id,
        traceId: trace.traceId,
      })
      .sort({ startedAt: 1, _id: 1 })
      .exec();

    return {
      trace: this.toTraceView(trace),
      spans: spans.map((s) => this.toSpanView(s)),
    };
  }

  async getTraceSpans(
    ownerId: string,
    projectId: string,
    traceId: string,
  ): Promise<SpanView[]> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const exists = await this.traceModel
      .findOne({
        projectId: project._id,
        traceId: traceId.trim(),
      })
      .exec();

    if (!exists) {
      throw new NotFoundException('Trace not found.');
    }

    const spans = await this.spanModel
      .find({
        projectId: project._id,
        traceId: traceId.trim(),
      })
      .sort({ startedAt: 1, _id: 1 })
      .exec();

    return spans.map((s) => this.toSpanView(s));
  }
}
