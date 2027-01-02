import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, type Connection, type PipelineStage } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Span, SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import { extractDestinationHost } from '../telemetry/telemetry-sanitizer.util.js';
import type {
  AnalyticsQueryDto,
  SlowTracesQueryDto,
} from './dto/analytics.dto.js';

export interface PercentileMetrics {
  p50: number | null;
  p75: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
}

export interface AnalyticsOverviewView {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  errorRate: number;
  avgDuration: number;
  throughputRpm: number;
  windowMinutes: number;
  bucketGranularity: 'minute' | 'hour' | 'day';
  percentiles: PercentileMetrics;
  percentileMethod: 'mongodb-tdigest-approximate';
  slowThresholdMs: number;
  thresholdSource: 'project' | 'default';
  slowTraceCount: number;
  slowSpanCount: number;
  services: string[];
  environments: string[];
  slowestOperations: Array<{
    operationName: string;
    serviceName: string;
    count: number;
    errorCount: number;
    avgDuration: number;
    maxDuration: number;
    p95Duration: number | null;
    sampleTraceId: string;
  }>;
  slowestServices: Array<{
    serviceName: string;
    count: number;
    errorCount: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
  }>;
  trends: Array<{
    timestamp: string;
    label: string;
    requests: number;
    errors: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
  }>;
  environmentComparison: Array<{
    environment: string;
    total: number;
    failed: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
  }>;
}

function round2(val: number | null | undefined): number {
  if (val === null || val === undefined || !Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

function roundPercentile(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  return Math.round(val * 100) / 100;
}

@Injectable()
export class AnalyticsService {
  private readonly defaultSlowThresholdMs: number;

  constructor(
    @InjectModel(Trace.name) private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name) private readonly spanModel: Model<SpanDocument>,
    private readonly projectsService: ProjectsService,
    configService: ConfigService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {
    const appConfig = configService.getOrThrow<AppConfig>('app');
    this.defaultSlowThresholdMs = appConfig.defaultSlowTraceThresholdMs;
  }

  private buildFilter(
    projectId: unknown,
    query: { environment?: string; serviceName?: string; from?: string; to?: string },
  ): Record<string, unknown> {
    const filter: Record<string, unknown> = { projectId };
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
    return filter;
  }

  private resolveThreshold(projectThreshold: number | null | undefined): {
    thresholdMs: number;
    source: 'project' | 'default';
  } {
    if (projectThreshold && projectThreshold > 0) {
      return { thresholdMs: projectThreshold, source: 'project' };
    }
    return { thresholdMs: this.defaultSlowThresholdMs, source: 'default' };
  }

  async getOverview(
    ownerId: string,
    query: AnalyticsQueryDto,
  ): Promise<AnalyticsOverviewView> {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );
    const { thresholdMs, source } = this.resolveThreshold(
      project.slowTraceThresholdMs,
    );

    const filter = this.buildFilter(project._id, query);
    const projectOnlyFilter = { projectId: project._id };

    const fromMs = query.from
      ? new Date(query.from).getTime()
      : Date.now() - 24 * 60 * 60_000;
    const toMs = query.to ? new Date(query.to).getTime() : Date.now();
    const spanMs = Math.max(60_000, toMs - fromMs);
    const windowMinutes = Math.max(1, Math.round(spanMs / 60_000));
    const bucketGranularity: 'minute' | 'hour' | 'day' =
      spanMs > 48 * 60 * 60_000
        ? 'day'
        : spanMs <= 2 * 60 * 60_000
          ? 'minute'
          : 'hour';
    const bucketFormat =
      bucketGranularity === 'day'
        ? '%Y-%m-%d'
        : bucketGranularity === 'minute'
          ? '%Y-%m-%dT%H:%M:00.000Z'
          : '%Y-%m-%dT%H:00:00.000Z';

    const [facetRes, slowSpanCount, services, environments] = await Promise.all([
      this.traceModel
        .aggregate<{
          summary: Array<{
            total: number;
            failed: number;
            avgDuration: number;
            slowCount: number;
            percentiles: Array<number | null>;
          }>;
          operations: Array<{
            _id: { operationName: string; serviceName: string };
            count: number;
            errorCount: number;
            avgDuration: number;
            maxDuration: number;
            p95: Array<number | null>;
            sampleTraceId: string;
          }>;
          services: Array<{
            _id: string;
            count: number;
            errorCount: number;
            avgDuration: number;
            p95: Array<number | null>;
          }>;
          trends: Array<{
            _id: string;
            requests: number;
            errors: number;
            avgDuration: number;
            p95: Array<number | null>;
          }>;
          envComparison: Array<{
            _id: string;
            total: number;
            failed: number;
            avgDuration: number;
            p95: Array<number | null>;
          }>;
        }>(([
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
                    slowCount: {
                      $sum: {
                        $cond: [{ $gte: ['$duration', thresholdMs] }, 1, 0],
                      },
                    },
                    avgDuration: { $avg: '$duration' },
                    percentiles: {
                      $percentile: {
                        input: '$duration',
                        p: [0.5, 0.75, 0.9, 0.95, 0.99],
                        method: 'approximate',
                      },
                    },
                  },
                },
              ],
              operations: [
                { $sort: { duration: -1 } },
                {
                  $group: {
                    _id: {
                      operationName: '$operationName',
                      serviceName: '$serviceName',
                    },
                    count: { $sum: 1 },
                    errorCount: {
                      $sum: {
                        $cond: [{ $eq: ['$status', 'error'] }, 1, 0],
                      },
                    },
                    avgDuration: { $avg: '$duration' },
                    maxDuration: { $max: '$duration' },
                    p95: {
                      $percentile: {
                        input: '$duration',
                        p: [0.95],
                        method: 'approximate',
                      },
                    },
                    sampleTraceId: { $first: '$traceId' },
                  },
                },
                { $sort: { avgDuration: -1 } },
                { $limit: 10 },
              ],
              services: [
                {
                  $group: {
                    _id: '$serviceName',
                    count: { $sum: 1 },
                    errorCount: {
                      $sum: {
                        $cond: [{ $eq: ['$status', 'error'] }, 1, 0],
                      },
                    },
                    avgDuration: { $avg: '$duration' },
                    p95: {
                      $percentile: {
                        input: '$duration',
                        p: [0.95],
                        method: 'approximate',
                      },
                    },
                  },
                },
                { $sort: { avgDuration: -1 } },
                { $limit: 15 },
              ],
              trends: [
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
                        $cond: [{ $eq: ['$status', 'error'] }, 1, 0],
                      },
                    },
                    avgDuration: { $avg: '$duration' },
                    p95: {
                      $percentile: {
                        input: '$duration',
                        p: [0.95],
                        method: 'approximate',
                      },
                    },
                  },
                },
                { $sort: { _id: 1 } },
                { $limit: 48 },
              ],
              envComparison: [
                {
                  $group: {
                    _id: '$environment',
                    total: { $sum: 1 },
                    failed: {
                      $sum: {
                        $cond: [{ $eq: ['$status', 'error'] }, 1, 0],
                      },
                    },
                    avgDuration: { $avg: '$duration' },
                    p95: {
                      $percentile: {
                        input: '$duration',
                        p: [0.95],
                        method: 'approximate',
                      },
                    },
                  },
                },
                { $sort: { total: -1 } },
                { $limit: 10 },
              ],
            },
          },
        ] as unknown) as PipelineStage[])
        .exec(),
      this.spanModel
        .countDocuments({ ...filter, duration: { $gte: thresholdMs } })
        .exec(),
      this.traceModel.distinct('serviceName', projectOnlyFilter).exec(),
      this.traceModel.distinct('environment', projectOnlyFilter).exec(),
    ]);

    const facet = facetRes[0];
    const summary = facet?.summary?.[0];
    const totalRequests = summary?.total ?? 0;
    const failedRequests = summary?.failed ?? 0;
    const successfulRequests = Math.max(0, totalRequests - failedRequests);
    const errorRate =
      totalRequests > 0 ? round2((failedRequests / totalRequests) * 100) : 0;
    const successRate =
      totalRequests > 0 ? round2((successfulRequests / totalRequests) * 100) : 0;
    const pct = summary?.percentiles ?? [];

    return {
      totalRequests,
      successfulRequests,
      failedRequests,
      successRate,
      errorRate,
      avgDuration: round2(summary?.avgDuration),
      throughputRpm: round2(totalRequests / windowMinutes),
      windowMinutes,
      bucketGranularity,
      percentiles: {
        p50: roundPercentile(pct[0]),
        p75: roundPercentile(pct[1]),
        p90: roundPercentile(pct[2]),
        p95: roundPercentile(pct[3]),
        p99: roundPercentile(pct[4]),
      },
      percentileMethod: 'mongodb-tdigest-approximate',
      slowThresholdMs: thresholdMs,
      thresholdSource: source,
      slowTraceCount: summary?.slowCount ?? 0,
      slowSpanCount,
      services: (services as string[]).filter(Boolean).sort(),
      environments: (environments as string[]).filter(Boolean).sort(),
      slowestOperations: (facet?.operations ?? []).map((op) => ({
        operationName: op._id.operationName,
        serviceName: op._id.serviceName,
        count: op.count,
        errorCount: op.errorCount,
        avgDuration: round2(op.avgDuration),
        maxDuration: round2(op.maxDuration),
        p95Duration: roundPercentile(op.p95?.[0]),
        sampleTraceId: op.sampleTraceId,
      })),
      slowestServices: (facet?.services ?? []).map((svc) => ({
        serviceName: svc._id,
        count: svc.count,
        errorCount: svc.errorCount,
        errorRate: svc.count > 0 ? round2((svc.errorCount / svc.count) * 100) : 0,
        avgDuration: round2(svc.avgDuration),
        p95Duration: roundPercentile(svc.p95?.[0]),
      })),
      trends: (facet?.trends ?? []).map((b) => {
        const ts = bucketGranularity === 'day' ? `${b._id}T00:00:00.000Z` : b._id;
        const label =
          bucketGranularity === 'day' ? b._id.slice(5, 10) : b._id.slice(11, 16);
        return {
          timestamp: ts,
          label,
          requests: b.requests,
          errors: b.errors,
          errorRate: b.requests > 0 ? round2((b.errors / b.requests) * 100) : 0,
          avgDuration: round2(b.avgDuration),
          p95Duration: roundPercentile(b.p95?.[0]),
        };
      }),
      environmentComparison: (facet?.envComparison ?? []).map((e) => ({
        environment: e._id,
        total: e.total,
        failed: e.failed,
        errorRate: e.total > 0 ? round2((e.failed / e.total) * 100) : 0,
        avgDuration: round2(e.avgDuration),
        p95Duration: roundPercentile(e.p95?.[0]),
      })),
    };
  }

  async getSlowItems(ownerId: string, query: SlowTracesQueryDto) {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );
    const resolved = this.resolveThreshold(project.slowTraceThresholdMs);
    const thresholdMs = query.thresholdMs ?? resolved.thresholdMs;
    const filter = {
      ...this.buildFilter(project._id, query),
      duration: { $gte: thresholdMs },
    };

    const [traces, spans] = await Promise.all([
      this.traceModel
        .find(filter)
        .sort({ duration: -1, startedAt: -1 })
        .limit(query.limit)
        .exec(),
      this.spanModel
        .find(filter)
        .sort({ duration: -1, startedAt: -1 })
        .limit(query.limit)
        .exec(),
    ]);

    return {
      thresholdMs,
      thresholdSource: query.thresholdMs ? 'override' : resolved.source,
      slowTraces: traces.map((t) => ({
        id: t._id.toString(),
        traceId: t.traceId,
        serviceName: t.serviceName,
        environment: t.environment,
        operationName: t.operationName,
        httpMethod: t.httpMethod ?? null,
        statusCode: t.statusCode ?? null,
        duration: t.duration,
        status: t.status,
        startedAt: t.startedAt.toISOString(),
      })),
      slowSpans: spans.map((s) => ({
        id: s._id.toString(),
        traceId: s.traceId,
        spanId: s.spanId,
        serviceName: s.serviceName,
        environment: s.environment,
        eventType: s.eventType,
        operationName: s.operationName,
        duration: s.duration,
        status: s.status,
        startedAt: s.startedAt.toISOString(),
      })),
    };
  }

  private async getMongoPoolSnapshot(): Promise<{
    readyState: number;
    stateLabel: 'disconnected' | 'connected' | 'connecting' | 'disconnecting';
    poolStatsSupported: boolean;
    current: number | null;
    available: number | null;
    totalCreated: number | null;
    maxPoolSize: number | null;
    note: string;
  }> {
    const conn = this.connection;
    if (!conn) {
      return {
        readyState: 0,
        stateLabel: 'disconnected',
        poolStatsSupported: false,
        current: null,
        available: null,
        totalCreated: null,
        maxPoolSize: null,
        note: 'Connection inspection unavailable in this runtime context.',
      };
    }

    const stateMap: Record<number, 'disconnected' | 'connected' | 'connecting' | 'disconnecting'> = {
      0: 'disconnected',
      1: 'connected',
      2: 'connecting',
      3: 'disconnecting',
    };
    const readyState = typeof conn.readyState === 'number' ? conn.readyState : 0;
    const stateLabel = stateMap[readyState] ?? 'disconnected';

    let maxPoolSize: number | null = null;
    try {
      const client = (conn as unknown as { getClient?: () => { options?: { maxPoolSize?: number } } }).getClient?.();
      if (typeof client?.options?.maxPoolSize === 'number') {
        maxPoolSize = client.options.maxPoolSize;
      }
    } catch {
      maxPoolSize = null;
    }

    if (readyState !== 1 || !conn.db) {
      return {
        readyState,
        stateLabel,
        poolStatsSupported: false,
        current: null,
        available: null,
        totalCreated: null,
        maxPoolSize,
        note: 'MongoDB connection is not currently active.',
      };
    }

    try {
      const status = (await conn.db.admin().serverStatus()) as {
        connections?: {
          current?: number;
          available?: number;
          totalCreated?: number;
        };
      };
      const connections = status?.connections;
      if (connections && typeof connections.current === 'number') {
        return {
          readyState,
          stateLabel,
          poolStatsSupported: true,
          current: connections.current,
          available: typeof connections.available === 'number' ? connections.available : null,
          totalCreated: typeof connections.totalCreated === 'number' ? connections.totalCreated : null,
          maxPoolSize,
          note: 'Live MongoDB server connection counts via serverStatus.',
        };
      }
    } catch {
      // Restricted MongoDB tiers (e.g. Atlas M0/M2/M5) deny serverStatus.
    }

    return {
      readyState,
      stateLabel,
      poolStatsSupported: false,
      current: null,
      available: null,
      totalCreated: null,
      maxPoolSize,
      note: 'Server-level pool metrics are restricted by MongoDB user permissions; showing driver readyState only.',
    };
  }

  private classifyExternalFailure(span: {
    status: string;
    response?: { statusCode?: number; outcome?: string } | null;
    error?: { name?: string; message?: string } | null;
    metadata?: Record<string, unknown> | null;
  }): 'timeout' | 'connection' | 'http_error' | 'error' | null {
    const isErr = span.status === 'error' || Boolean(span.error);
    if (!isErr) return null;

    const code = String(
      (span.metadata?.errorCode ?? span.metadata?.code ?? ''),
    ).toLowerCase();
    const errText = `${span.error?.name ?? ''} ${span.error?.message ?? ''} ${code}`.toLowerCase();

    if (
      span.metadata?.timeout === true ||
      span.response?.outcome === 'cancelled' ||
      /etimedout|timeout|timed out|econnaborted|aborterror|abort/.test(errText)
    ) {
      return 'timeout';
    }
    if (
      /econnrefused|econnreset|enotfound|ehostunreach|enetunreach|socket hang up|fetch failed/.test(
        errText,
      )
    ) {
      return 'connection';
    }
    if (typeof span.response?.statusCode === 'number' && span.response.statusCode >= 400) {
      return 'http_error';
    }
    return 'error';
  }

  async getDatabaseMonitoring(ownerId: string, query: SlowTracesQueryDto) {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );
    const resolved = this.resolveThreshold(project.slowTraceThresholdMs);
    const thresholdMs = query.thresholdMs ?? resolved.thresholdMs;

    const baseFilter: Record<string, unknown> = {
      projectId: project._id,
      eventType: 'db.query',
    };
    const filter = {
      ...baseFilter,
      ...this.buildFilter(project._id, query),
      eventType: 'db.query',
    };

    const fromMs = query.from
      ? new Date(query.from).getTime()
      : Date.now() - 24 * 60 * 60_000;
    const toMs = query.to ? new Date(query.to).getTime() : Date.now();
    const spanMs = Math.max(60_000, toMs - fromMs);
    const bucketGranularity: 'minute' | 'hour' | 'day' =
      spanMs > 48 * 60 * 60_000
        ? 'day'
        : spanMs <= 2 * 60 * 60_000
          ? 'minute'
          : 'hour';
    const bucketFormat =
      bucketGranularity === 'day'
        ? '%Y-%m-%d'
        : bucketGranularity === 'minute'
          ? '%Y-%m-%dT%H:%M:00.000Z'
          : '%Y-%m-%dT%H:00:00.000Z';

    const [facetRes, recentIssues, services, environments, connectionPool] =
      await Promise.all([
        this.spanModel
          .aggregate<{
            summary: Array<{
              total: number;
              failed: number;
              slow: number;
              avgDuration: number;
              p95: Array<number | null>;
            }>;
            operations: Array<{
              _id: { operationName: string; serviceName: string };
              count: number;
              errorCount: number;
              avgDuration: number;
              maxDuration: number;
              p95: Array<number | null>;
              sampleTraceId: string;
            }>;
            trends: Array<{
              _id: string;
              count: number;
              errors: number;
              avgDuration: number;
            }>;
          }>(([
            { $match: filter },
            {
              $facet: {
                summary: [
                  {
                    $group: {
                      _id: null,
                      total: { $sum: 1 },
                      failed: {
                        $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] },
                      },
                      slow: {
                        $sum: {
                          $cond: [{ $gte: ['$duration', thresholdMs] }, 1, 0],
                        },
                      },
                      avgDuration: { $avg: '$duration' },
                      p95: {
                        $percentile: {
                          input: '$duration',
                          p: [0.95],
                          method: 'approximate',
                        },
                      },
                    },
                  },
                ],
                operations: [
                  { $sort: { duration: -1 } },
                  {
                    $group: {
                      _id: {
                        operationName: '$operationName',
                        serviceName: '$serviceName',
                      },
                      count: { $sum: 1 },
                      errorCount: {
                        $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] },
                      },
                      avgDuration: { $avg: '$duration' },
                      maxDuration: { $max: '$duration' },
                      p95: {
                        $percentile: {
                          input: '$duration',
                          p: [0.95],
                          method: 'approximate',
                        },
                      },
                      sampleTraceId: { $first: '$traceId' },
                    },
                  },
                  { $sort: { avgDuration: -1 } },
                  { $limit: 15 },
                ],
                trends: [
                  {
                    $group: {
                      _id: {
                        $dateToString: {
                          format: bucketFormat,
                          date: '$startedAt',
                          timezone: 'UTC',
                        },
                      },
                      count: { $sum: 1 },
                      errors: {
                        $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] },
                      },
                      avgDuration: { $avg: '$duration' },
                    },
                  },
                  { $sort: { _id: 1 } },
                  { $limit: 48 },
                ],
              },
            },
          ] as unknown) as PipelineStage[])
          .exec(),
        this.spanModel
          .find({
            ...filter,
            $or: [{ status: 'error' }, { duration: { $gte: thresholdMs } }],
          })
          .sort({ startedAt: -1 })
          .limit(query.limit)
          .select(
            'traceId spanId parentSpanId serviceName environment operationName duration status error metadata startedAt',
          )
          .exec(),
        this.spanModel.distinct('serviceName', baseFilter).exec(),
        this.spanModel.distinct('environment', baseFilter).exec(),
        this.getMongoPoolSnapshot(),
      ]);

    const summary = facetRes[0]?.summary?.[0];
    const totalOperations = summary?.total ?? 0;
    const failedOperations = summary?.failed ?? 0;

    return {
      summary: {
        totalOperations,
        failedOperations,
        slowOperations: summary?.slow ?? 0,
        errorRate:
          totalOperations > 0 ? round2((failedOperations / totalOperations) * 100) : 0,
        avgDuration: round2(summary?.avgDuration),
        p95Duration: roundPercentile(summary?.p95?.[0]),
        slowThresholdMs: thresholdMs,
        thresholdSource: query.thresholdMs ? 'override' : resolved.source,
      },
      slowestOperations: (facetRes[0]?.operations ?? []).map((op) => ({
        operationName: op._id.operationName,
        serviceName: op._id.serviceName,
        count: op.count,
        errorCount: op.errorCount,
        avgDuration: round2(op.avgDuration),
        maxDuration: round2(op.maxDuration),
        p95Duration: roundPercentile(op.p95?.[0]),
        sampleTraceId: op.sampleTraceId,
      })),
      recentIssues: recentIssues.map((s) => ({
        id: s._id.toString(),
        traceId: s.traceId,
        spanId: s.spanId,
        parentSpanId: s.parentSpanId ?? null,
        serviceName: s.serviceName,
        environment: s.environment,
        operationName: s.operationName,
        duration: s.duration,
        status: s.status,
        error: s.error
          ? { name: s.error.name, message: s.error.message }
          : null,
        startedAt: s.startedAt.toISOString(),
      })),
      trends: (facetRes[0]?.trends ?? []).map((b) => ({
        timestamp: bucketGranularity === 'day' ? `${b._id}T00:00:00.000Z` : b._id,
        label: bucketGranularity === 'day' ? b._id.slice(5, 10) : b._id.slice(11, 16),
        requests: b.count,
        errors: b.errors,
        avgDuration: round2(b.avgDuration),
      })),
      connectionPool,
      facets: {
        services: (services as string[]).filter(Boolean).sort(),
        environments: (environments as string[]).filter(Boolean).sort(),
      },
    };
  }

  async getExternalMonitoring(ownerId: string, query: SlowTracesQueryDto) {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );
    const resolved = this.resolveThreshold(project.slowTraceThresholdMs);
    const thresholdMs = query.thresholdMs ?? resolved.thresholdMs;

    const baseFilter: Record<string, unknown> = {
      projectId: project._id,
      eventType: 'http.client',
    };
    const filter = {
      ...baseFilter,
      ...this.buildFilter(project._id, query),
      eventType: 'http.client',
    };

    const fromMs = query.from
      ? new Date(query.from).getTime()
      : Date.now() - 24 * 60 * 60_000;
    const toMs = query.to ? new Date(query.to).getTime() : Date.now();
    const spanMs = Math.max(60_000, toMs - fromMs);
    const bucketGranularity: 'minute' | 'hour' | 'day' =
      spanMs > 48 * 60 * 60_000
        ? 'day'
        : spanMs <= 2 * 60 * 60_000
          ? 'minute'
          : 'hour';
    const bucketFormat =
      bucketGranularity === 'day'
        ? '%Y-%m-%d'
        : bucketGranularity === 'minute'
          ? '%Y-%m-%dT%H:%M:00.000Z'
          : '%Y-%m-%dT%H:00:00.000Z';

    const [spans, trendsRaw, services, environments] = await Promise.all([
      this.spanModel
        .find(filter)
        .sort({ startedAt: -1 })
        .limit(1000)
        .select(
          'traceId spanId parentSpanId serviceName environment operationName duration status request response error metadata startedAt',
        )
        .exec(),
      this.spanModel
        .aggregate<{
          _id: string;
          count: number;
          errors: number;
          avgDuration: number;
        }>([
          { $match: filter },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: bucketFormat,
                  date: '$startedAt',
                  timezone: 'UTC',
                },
              },
              count: { $sum: 1 },
              errors: {
                $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] },
              },
              avgDuration: { $avg: '$duration' },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: 48 },
        ])
        .exec(),
      this.spanModel.distinct('serviceName', baseFilter).exec(),
      this.spanModel.distinct('environment', baseFilter).exec(),
    ]);

    let failedCalls = 0;
    let timeoutCalls = 0;
    let connectionErrorCalls = 0;
    let slowCalls = 0;
    let durationSum = 0;
    const allDurations: number[] = [];

    const destMap = new Map<
      string,
      {
        destination: string;
        methods: Set<string>;
        count: number;
        errorCount: number;
        timeoutCount: number;
        connectionErrorCount: number;
        durations: number[];
        sampleTraceId: string;
      }
    >();

    const recentFailures: Array<{
      id: string;
      traceId: string;
      spanId: string;
      parentSpanId: string | null;
      serviceName: string;
      environment: string;
      method: string | null;
      destination: string;
      url: string | null;
      statusCode: number | null;
      duration: number;
      status: string;
      failureKind: 'timeout' | 'connection' | 'http_error' | 'error' | null;
      error: { name: string; message: string } | null;
      startedAt: string;
    }> = [];

    for (const s of spans) {
      const failureKind = this.classifyExternalFailure(s);
      const isSlow = s.duration >= thresholdMs;
      durationSum += s.duration;
      allDurations.push(s.duration);

      if (s.status === 'error' || Boolean(s.error)) failedCalls += 1;
      if (failureKind === 'timeout') timeoutCalls += 1;
      if (failureKind === 'connection') connectionErrorCalls += 1;
      if (isSlow) slowCalls += 1;

      const metaHost =
        typeof s.metadata?.destination === 'string'
          ? s.metadata.destination
          : typeof s.metadata?.host === 'string'
            ? s.metadata.host
            : null;
      const destination =
        (metaHost ? metaHost.toLowerCase().slice(0, 180) : null) ??
        extractDestinationHost(s.request?.url) ??
        extractDestinationHost(s.operationName.replace(/^[A-Z]+\s+/, '')) ??
        s.operationName.slice(0, 120);

      let entry = destMap.get(destination);
      if (!entry) {
        entry = {
          destination,
          methods: new Set<string>(),
          count: 0,
          errorCount: 0,
          timeoutCount: 0,
          connectionErrorCount: 0,
          durations: [],
          sampleTraceId: s.traceId,
        };
        destMap.set(destination, entry);
      }
      entry.count += 1;
      entry.durations.push(s.duration);
      if (s.request?.method) entry.methods.add(s.request.method.toUpperCase());
      if (s.status === 'error' || Boolean(s.error)) entry.errorCount += 1;
      if (failureKind === 'timeout') entry.timeoutCount += 1;
      if (failureKind === 'connection') entry.connectionErrorCount += 1;

      if ((failureKind || isSlow) && recentFailures.length < query.limit) {
        recentFailures.push({
          id: s._id.toString(),
          traceId: s.traceId,
          spanId: s.spanId,
          parentSpanId: s.parentSpanId ?? null,
          serviceName: s.serviceName,
          environment: s.environment,
          method: s.request?.method ?? null,
          destination,
          url: s.request?.url ?? null,
          statusCode: s.response?.statusCode ?? null,
          duration: s.duration,
          status: s.status,
          failureKind,
          error: s.error
            ? { name: s.error.name, message: s.error.message }
            : null,
          startedAt: s.startedAt.toISOString(),
        });
      }
    }

    const computeP95 = (arr: number[]): number | null => {
      if (arr.length === 0) return null;
      const sorted = [...arr].sort((a, b) => a - b);
      const idx = Math.min(sorted.length - 1, Math.floor(0.95 * (sorted.length - 1)));
      return round2(sorted[idx]);
    };

    const totalCalls = spans.length;
    const destinations = [...destMap.values()]
      .map((d) => ({
        destination: d.destination,
        methods: [...d.methods].sort(),
        count: d.count,
        errorCount: d.errorCount,
        timeoutCount: d.timeoutCount,
        connectionErrorCount: d.connectionErrorCount,
        errorRate: d.count > 0 ? round2((d.errorCount / d.count) * 100) : 0,
        avgDuration:
          d.count > 0
            ? round2(d.durations.reduce((sum, v) => sum + v, 0) / d.count)
            : 0,
        p95Duration: computeP95(d.durations),
        sampleTraceId: d.sampleTraceId,
      }))
      .sort((a, b) => b.errorCount - a.errorCount || b.avgDuration - a.avgDuration)
      .slice(0, 20);

    return {
      summary: {
        totalCalls,
        failedCalls,
        timeoutCalls,
        connectionErrorCalls,
        slowCalls,
        errorRate: totalCalls > 0 ? round2((failedCalls / totalCalls) * 100) : 0,
        avgDuration: totalCalls > 0 ? round2(durationSum / totalCalls) : 0,
        p95Duration: computeP95(allDurations),
        slowThresholdMs: thresholdMs,
        thresholdSource: query.thresholdMs ? 'override' : resolved.source,
      },
      destinations,
      recentFailures,
      trends: trendsRaw.map((b) => ({
        timestamp: bucketGranularity === 'day' ? `${b._id}T00:00:00.000Z` : b._id,
        label: bucketGranularity === 'day' ? b._id.slice(5, 10) : b._id.slice(11, 16),
        requests: b.count,
        errors: b.errors,
        avgDuration: round2(b.avgDuration),
      })),
      facets: {
        services: (services as string[]).filter(Boolean).sort(),
        environments: (environments as string[]).filter(Boolean).sort(),
      },
    };
  }
}
