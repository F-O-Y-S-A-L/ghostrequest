import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, SortOrder, Types } from 'mongoose';
import { ProjectsService } from '../projects/projects.service.js';
import { Span, SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import type {
  ListTracesQueryDto,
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
  environment: string;
  eventType: string;
  operationName: string;
  startedAt: string;
  completedAt: string;
  duration: number;
  status: 'ok' | 'error';
  request: Span['request'];
  response: Span['response'];
  error: Span['error'];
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

export interface ProjectTraceStatsView {
  total: number;
  successful: number;
  failed: number;
  errorRate: number;
  avgDuration: number;
  hasTelemetry: boolean;
  services: string[];
  environments: string[];
  buckets: TraceActivityBucket[];
  recentTraces: TraceView[];
  recentErrors: TraceView[];
}

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatBucketLabel(date: Date, useDayGranularity: boolean): string {
  if (useDayGranularity) {
    return date.toISOString().slice(5, 10);
  }
  return `${String(date.getUTCHours()).padStart(2, '0')}:00`;
}

@Injectable()
export class TracesService {
  constructor(
    @InjectModel(Trace.name) private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name) private readonly spanModel: Model<SpanDocument>,
    private readonly projectsService: ProjectsService,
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
      environment: doc.environment,
      eventType: doc.eventType,
      operationName: doc.operationName,
      startedAt: doc.startedAt.toISOString(),
      completedAt: doc.completedAt.toISOString(),
      duration: doc.duration,
      status: doc.status,
      request: doc.request ?? null,
      response: doc.response ?? null,
      error: doc.error ?? null,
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
    const useDayGranularity = toMs - fromMs > 48 * 60 * 60_000;
    const bucketFormat = useDayGranularity ? '%Y-%m-%d' : '%Y-%m-%dT%H:00:00.000Z';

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
                  { $sort: { _id: 1 } },
                  { $limit: 48 },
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
      const parsed = new Date(useDayGranularity ? `${b._id}T00:00:00.000Z` : b._id);
      return {
        label: Number.isNaN(parsed.getTime())
          ? b._id
          : formatBucketLabel(parsed, useDayGranularity),
        timestamp: Number.isNaN(parsed.getTime()) ? b._id : parsed.toISOString(),
        requests: b.requests,
        errors: b.errors,
        avgDurationMs: Math.round((b.avgDurationMs ?? 0) * 100) / 100,
      };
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
      buckets,
      recentTraces: recentTraceDocs.map((d) => this.toTraceView(d)),
      recentErrors: recentErrorDocs.map((d) => this.toTraceView(d)),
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
