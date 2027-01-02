import {
  BadRequestException,
  Injectable,
  Optional,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { Model, SortOrder, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import type { IngestContext } from '../ingestion/guards/api-key-auth.guard.js';
import { LiveEventsService } from '../observability/live-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  redactStringSecrets,
  sanitizeMetadata,
} from '../telemetry/telemetry-sanitizer.util.js';
import { IngestLogEntryDto, ListLogsQueryDto } from './dto/logs.dto.js';
import {
  LogEntry,
  LogEntryDocument,
  type LogLevel,
} from './schemas/log-entry.schema.js';

export interface LogEntryView {
  id: string;
  projectId: string;
  eventId: string | null;
  level: LogLevel;
  message: string;
  serviceName: string;
  environment: string;
  traceId: string | null;
  spanId: string | null;
  requestId: string | null;
  errorGroupId: string | null;
  metadata: Record<string, unknown> | null;
  timestamp: string;
  createdAt: string;
}

export interface PerLogResult {
  index: number;
  eventId?: string;
  status: 'accepted' | 'duplicate' | 'rejected';
  reason?: string;
}

export interface IngestLogsBatchResult {
  accepted: number;
  duplicates: number;
  rejected: number;
  total: number;
  results: PerLogResult[];
}

interface BulkWriteErrorLike {
  code?: number;
  writeErrors?: Array<{ index: number; code: number }>;
}

const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
const MAX_PAST_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class LogsService {
  private readonly appConfig: AppConfig;

  constructor(
    @InjectModel(LogEntry.name)
    private readonly logModel: Model<LogEntryDocument>,
    private readonly projectsService: ProjectsService,
    configService: ConfigService,
    @Optional() private readonly liveEventsService?: LiveEventsService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  toView(doc: LogEntryDocument): LogEntryView {
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      eventId: doc.eventId ?? null,
      level: doc.level,
      message: doc.message,
      serviceName: doc.serviceName,
      environment: doc.environment,
      traceId: doc.traceId ?? null,
      spanId: doc.spanId ?? null,
      requestId: doc.requestId ?? null,
      errorGroupId: doc.errorGroupId ? doc.errorGroupId.toString() : null,
      metadata: doc.metadata ?? null,
      timestamp: doc.timestamp.toISOString(),
      createdAt: doc.createdAt ? doc.createdAt.toISOString() : doc.timestamp.toISOString(),
    };
  }

  async ingest(
    context: IngestContext,
    payload: unknown,
  ): Promise<{ statusCode: number; body: IngestLogsBatchResult }> {
    const rawLogs = this.extractLogs(payload);
    if (rawLogs.length === 0) {
      throw new BadRequestException('At least one log entry is required.');
    }
    if (rawLogs.length > this.appConfig.ingestMaxBatchSize) {
      throw new PayloadTooLargeException(
        `Batch exceeds maximum size of ${this.appConfig.ingestMaxBatchSize} log entries.`,
      );
    }

    const projectObjectId = new Types.ObjectId(context.projectId);
    const results: PerLogResult[] = new Array(rawLogs.length);
    const prepared: Array<{
      index: number;
      doc: {
        projectId: Types.ObjectId;
        eventId: string | null;
        level: LogLevel;
        message: string;
        serviceName: string;
        environment: string;
        traceId: string | null;
        spanId: string | null;
        requestId: string | null;
        errorGroupId: Types.ObjectId | null;
        metadata: Record<string, unknown> | null;
        timestamp: Date;
      };
    }> = [];
    const seenEventIds = new Set<string>();
    const now = Date.now();

    for (let i = 0; i < rawLogs.length; i += 1) {
      const raw = rawLogs[i];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        results[i] = {
          index: i,
          status: 'rejected',
          reason: 'Log entry must be a JSON object.',
        };
        continue;
      }

      const candidate = raw as Record<string, unknown>;
      const dto = plainToInstance(IngestLogEntryDto, candidate);
      const validationErrors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });

      if (validationErrors.length > 0) {
        results[i] = {
          index: i,
          eventId: typeof candidate.eventId === 'string' ? candidate.eventId : undefined,
          status: 'rejected',
          reason: this.flattenValidationErrors(validationErrors),
        };
        continue;
      }

      const timestamp = new Date(dto.timestamp);
      if (Number.isNaN(timestamp.getTime())) {
        results[i] = {
          index: i,
          eventId: dto.eventId,
          status: 'rejected',
          reason: 'Invalid UTC timestamp.',
        };
        continue;
      }

      const ageMs = now - timestamp.getTime();
      if (ageMs < -MAX_FUTURE_SKEW_MS || ageMs > MAX_PAST_AGE_MS) {
        results[i] = {
          index: i,
          eventId: dto.eventId,
          status: 'rejected',
          reason: 'Log timestamp is outside the accepted ingestion window.',
        };
        continue;
      }

      const eventId = dto.eventId ? dto.eventId.trim() : null;
      if (eventId) {
        if (seenEventIds.has(eventId)) {
          results[i] = {
            index: i,
            eventId,
            status: 'duplicate',
            reason: 'Duplicate eventId within batch.',
          };
          continue;
        }
        seenEventIds.add(eventId);
      }

      const sanitizedMetadata = sanitizeMetadata(
        dto.metadata,
        this.appConfig.ingestMaxMetadataBytes,
      );

      const reportedEnvironment = dto.environment.trim().toLowerCase();
      const effectiveEnvironment = context.environment ?? reportedEnvironment;
      const metadataWithEnv =
        context.environment && reportedEnvironment !== context.environment
          ? { ...(sanitizedMetadata ?? {}), reportedEnvironment }
          : sanitizedMetadata;

      prepared.push({
        index: i,
        doc: {
          projectId: projectObjectId,
          eventId,
          level: dto.level,
          message: redactStringSecrets(dto.message.trim(), 4096),
          serviceName: dto.serviceName.trim(),
          environment: effectiveEnvironment,
          traceId: dto.traceId ? dto.traceId.trim() : null,
          spanId: dto.spanId ? dto.spanId.trim() : null,
          requestId: dto.requestId ? dto.requestId.trim() : null,
          errorGroupId: null,
          metadata: metadataWithEnv,
          timestamp,
        },
      });
    }

    const acceptedDocs: Array<(typeof prepared)[number]['doc'] & { _id?: Types.ObjectId }> = [];

    if (prepared.length > 0) {
      const bulkOps = prepared.map((item) => ({
        insertOne: { document: item.doc },
      }));

      const duplicateIndices = new Set<number>();
      const failedIndices = new Set<number>();

      try {
        await this.logModel.bulkWrite(bulkOps, { ordered: false });
      } catch (err) {
        const bulkErr = err as BulkWriteErrorLike;
        if (Array.isArray(bulkErr.writeErrors)) {
          for (const writeErr of bulkErr.writeErrors) {
            if (writeErr.code === 11000) {
              duplicateIndices.add(writeErr.index);
            } else {
              failedIndices.add(writeErr.index);
            }
          }
        } else if (bulkErr.code === 11000 && prepared.length === 1) {
          duplicateIndices.add(0);
        } else {
          throw err;
        }
      }

      prepared.forEach((item, prepIdx) => {
        if (duplicateIndices.has(prepIdx)) {
          results[item.index] = {
            index: item.index,
            eventId: item.doc.eventId ?? undefined,
            status: 'duplicate',
            reason: 'Log entry already ingested for this project.',
          };
        } else if (failedIndices.has(prepIdx)) {
          results[item.index] = {
            index: item.index,
            eventId: item.doc.eventId ?? undefined,
            status: 'rejected',
            reason: 'Database write rejected for this log entry.',
          };
        } else {
          results[item.index] = {
            index: item.index,
            eventId: item.doc.eventId ?? undefined,
            status: 'accepted',
          };
          acceptedDocs.push(item.doc);
        }
      });
    }

    if (acceptedDocs.length > 0 && this.liveEventsService) {
      for (const entry of acceptedDocs) {
        const status =
          entry.level === 'error'
            ? 'error'
            : entry.level === 'warn'
              ? 'warning'
              : 'info';
        this.liveEventsService.emit({
          id: `log:${entry.eventId ?? `${entry.timestamp.getTime()}:${entry.serviceName}`}`,
          kind: 'log',
          projectId: entry.projectId.toString(),
          environment: entry.environment,
          serviceName: entry.serviceName,
          title: `[${entry.level.toUpperCase()}] ${entry.message}`.slice(0, 180),
          subtitle: entry.traceId ? `Trace ${entry.traceId}` : entry.serviceName,
          status,
          statusCode: null,
          duration: null,
          traceId: entry.traceId,
          errorGroupId: null,
          httpMethod: null,
          timestamp: entry.timestamp.toISOString(),
        });
      }
    }

    const accepted = results.filter((r) => r.status === 'accepted').length;
    const duplicates = results.filter((r) => r.status === 'duplicate').length;
    const rejected = results.filter((r) => r.status === 'rejected').length;

    const statusCode =
      rejected === results.length
        ? 400
        : rejected > 0
          ? 207
          : 202;

    return {
      statusCode,
      body: {
        accepted,
        duplicates,
        rejected,
        total: results.length,
        results,
      },
    };
  }

  async list(ownerId: string, query: ListLogsQueryDto) {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );

    const projectFilter: Record<string, unknown> = { projectId: project._id };
    const filter: Record<string, unknown> = { projectId: project._id };

    if (query.level) {
      filter.level = query.level;
    }
    if (query.serviceName) {
      filter.serviceName = query.serviceName.trim();
    }
    if (query.environment) {
      filter.environment = query.environment.trim().toLowerCase();
    }
    if (query.traceId) {
      filter.traceId = query.traceId.trim();
    }
    if (query.requestId) {
      filter.requestId = query.requestId.trim();
    }
    if (query.from || query.to) {
      const range: Record<string, Date> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.timestamp = range;
    }
    if (query.search && query.search.trim()) {
      const pattern = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [
        { message: pattern },
        { serviceName: pattern },
        { traceId: pattern },
        { requestId: pattern },
      ];
    }

    const sortDir: SortOrder = query.sortOrder === 'asc' ? 1 : -1;
    const skip = (query.page - 1) * query.limit;

    const [docs, total, services, environments, levelCounts] = await Promise.all([
      this.logModel
        .find(filter)
        .sort({ timestamp: sortDir, _id: sortDir })
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.logModel.countDocuments(filter).exec(),
      this.logModel.distinct('serviceName', projectFilter).exec(),
      this.logModel.distinct('environment', projectFilter).exec(),
      this.logModel
        .aggregate<{ _id: LogLevel; count: number }>([
          {
            $match: {
              projectId: project._id,
              ...(query.environment
                ? { environment: query.environment.trim().toLowerCase() }
                : {}),
              ...(query.from || query.to
                ? { timestamp: filter.timestamp }
                : {}),
            },
          },
          { $group: { _id: '$level', count: { $sum: 1 } } },
        ])
        .exec(),
    ]);

    const counts: Record<LogLevel, number> = {
      debug: 0,
      info: 0,
      warn: 0,
      error: 0,
    };
    for (const row of levelCounts) {
      if (row._id in counts) counts[row._id] = row.count;
    }

    return {
      items: docs.map((d) => this.toView(d)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      summary: {
        levelCounts: counts,
      },
      facets: {
        services: (services as string[]).filter(Boolean).sort(),
        environments: (environments as string[]).filter(Boolean).sort(),
      },
    };
  }

  private extractLogs(payload: unknown): unknown[] {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException(
        'Payload must be a log entry object or { logs: [...] }.',
      );
    }
    const obj = payload as Record<string, unknown>;
    if ('logs' in obj) {
      if (!Array.isArray(obj.logs)) {
        throw new BadRequestException('Field "logs" must be an array.');
      }
      return obj.logs;
    }
    return [payload];
  }

  private flattenValidationErrors(errors: ValidationError[]): string {
    const messages: string[] = [];
    for (const err of errors) {
      if (err.constraints) {
        messages.push(...Object.values(err.constraints));
      }
      if (err.children && err.children.length > 0) {
        messages.push(this.flattenValidationErrors(err.children));
      }
    }
    return messages.filter(Boolean).slice(0, 4).join(' ');
  }
}
