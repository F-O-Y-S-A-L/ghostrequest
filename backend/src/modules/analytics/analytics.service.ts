import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type PipelineStage } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Span, SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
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
    const useDayGranularity = toMs - fromMs > 48 * 60 * 60_000;
    const bucketFormat = useDayGranularity
      ? '%Y-%m-%d'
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
        const ts = useDayGranularity ? `${b._id}T00:00:00.000Z` : b._id;
        const label = useDayGranularity ? b._id.slice(5, 10) : b._id.slice(11, 16);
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
}
