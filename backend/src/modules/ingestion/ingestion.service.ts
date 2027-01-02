import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { Model, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import {
  Span,
  SpanDocument,
  type SpanEventRecord,
  type SpanLinkRecord,
  type SpanOtelContext,
} from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import {
  extractAndSanitizeOtelContext,
  redactStringSecrets,
  sanitizeDbOperation,
  sanitizeError,
  sanitizeMetadata,
  sanitizeRequest,
  sanitizeResponse,
} from '../telemetry/telemetry-sanitizer.util.js';
import { ArchitectureDiscoveryService } from '../architecture/architecture-discovery.service.js';
import { ErrorsService } from '../errors/errors.service.js';
import { LiveEventsService } from '../observability/live-events.service.js';
import { MetricsService } from '../observability/metrics.service.js';
import { TelemetryEventDto } from './dto/telemetry-event.dto.js';
import type { IngestContext } from './guards/api-key-auth.guard.js';

export type PerEventStatus = 'accepted' | 'duplicate' | 'rejected';

export interface PerEventResult {
  index: number;
  eventId?: string;
  traceId?: string;
  status: PerEventStatus;
  reason?: string;
}

export interface IngestBatchResult {
  accepted: number;
  duplicates: number;
  rejected: number;
  total: number;
  results: PerEventResult[];
}

interface PreparedSpan {
  index: number;
  doc: {
    schemaVersion: string;
    eventId: string;
    traceId: string;
    spanId: string;
    parentSpanId: string | null;
    projectId: Types.ObjectId;
    serviceName: string;
    serviceNamespace: string | null;
    serviceVersion: string | null;
    serviceInstanceId: string | null;
    spanKind: number | null;
    environment: string;
    eventType: TelemetryEventDto['eventType'];
    operationName: string;
    startedAt: Date;
    completedAt: Date;
    duration: number;
    status: TelemetryEventDto['status'];
    request: ReturnType<typeof sanitizeRequest>;
    response: ReturnType<typeof sanitizeResponse>;
    error: ReturnType<typeof sanitizeError>;
    otel: SpanOtelContext | null;
    statusMessage: string | null;
    spanEvents: SpanEventRecord[] | null;
    spanLinks: SpanLinkRecord[] | null;
    metadata: Record<string, unknown> | null;
  };
}

interface BulkWriteErrorLike {
  code?: number;
  writeErrors?: Array<{ index: number; code: number }>;
}

const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
const MAX_PAST_AGE_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);
  private readonly appConfig: AppConfig;

  constructor(
    @InjectModel(Span.name) private readonly spanModel: Model<SpanDocument>,
    @InjectModel(Trace.name) private readonly traceModel: Model<TraceDocument>,
    configService: ConfigService,
    @Optional() private readonly errorsService?: ErrorsService,
    @Optional() private readonly metricsService?: MetricsService,
    @Optional() private readonly liveEventsService?: LiveEventsService,
    @Optional()
    private readonly architectureDiscoveryService?: ArchitectureDiscoveryService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  async ingest(
    context: IngestContext,
    payload: unknown,
  ): Promise<{ statusCode: number; body: IngestBatchResult }> {
    const startHr = process.hrtime.bigint();
    const rawEvents = this.extractEvents(payload);

    if (rawEvents.length === 0) {
      throw new BadRequestException('At least one telemetry event is required.');
    }

    if (rawEvents.length > this.appConfig.ingestMaxBatchSize) {
      throw new PayloadTooLargeException(
        `Batch exceeds maximum size of ${this.appConfig.ingestMaxBatchSize} events.`,
      );
    }

    const projectObjectId = new Types.ObjectId(context.projectId);
    const results: PerEventResult[] = new Array(rawEvents.length);
    const prepared: PreparedSpan[] = [];
    const seenEventIds = new Set<string>();
    const now = Date.now();

    for (let i = 0; i < rawEvents.length; i += 1) {
      const raw = rawEvents[i];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        results[i] = {
          index: i,
          status: 'rejected',
          reason: 'Event must be a JSON object.',
        };
        continue;
      }

      const candidate = raw as Record<string, unknown>;
      const dto = plainToInstance(TelemetryEventDto, candidate);
      const validationErrors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });

      if (validationErrors.length > 0) {
        results[i] = {
          index: i,
          eventId: typeof candidate.eventId === 'string' ? candidate.eventId : undefined,
          traceId: typeof candidate.traceId === 'string' ? candidate.traceId : undefined,
          status: 'rejected',
          reason: this.flattenValidationErrors(validationErrors),
        };
        continue;
      }

      const startedAt = new Date(dto.timestamp);
      if (Number.isNaN(startedAt.getTime())) {
        results[i] = {
          index: i,
          eventId: dto.eventId,
          traceId: dto.traceId,
          status: 'rejected',
          reason: 'Invalid UTC timestamp.',
        };
        continue;
      }

      const ageMs = now - startedAt.getTime();
      if (ageMs < -MAX_FUTURE_SKEW_MS || ageMs > MAX_PAST_AGE_MS) {
        results[i] = {
          index: i,
          eventId: dto.eventId,
          traceId: dto.traceId,
          status: 'rejected',
          reason: 'Event timestamp is outside the accepted ingestion window.',
        };
        continue;
      }

      if (seenEventIds.has(dto.eventId)) {
        results[i] = {
          index: i,
          eventId: dto.eventId,
          traceId: dto.traceId,
          status: 'duplicate',
          reason: 'Duplicate eventId within batch.',
        };
        continue;
      }
      seenEventIds.add(dto.eventId);

      const completedAt = new Date(startedAt.getTime() + dto.duration);

      const sanitizedMetadata = sanitizeMetadata(
        dto.metadata,
        this.appConfig.ingestMaxMetadataBytes,
      );
      const otelContext = extractAndSanitizeOtelContext({
        metadata: dto.metadata,
      });
      const metaNs =
        typeof dto.metadata?.serviceNamespace === 'string'
          ? dto.metadata.serviceNamespace.trim().slice(0, 120)
          : null;
      const metaVer =
        typeof dto.metadata?.serviceVersion === 'string'
          ? dto.metadata.serviceVersion.trim().slice(0, 64)
          : null;
      const metaInst =
        typeof dto.metadata?.serviceInstanceId === 'string'
          ? dto.metadata.serviceInstanceId.trim().slice(0, 160)
          : null;
      const metaKind =
        typeof dto.metadata?.spanKind === 'number' &&
        Number.isInteger(dto.metadata.spanKind) &&
        dto.metadata.spanKind >= 0 &&
        dto.metadata.spanKind <= 5
          ? dto.metadata.spanKind
          : null;

      const reportedEnvironment = dto.environment.trim().toLowerCase();
      const effectiveEnvironment = context.environment ?? reportedEnvironment;
      const metadataWithEnv =
        context.environment && reportedEnvironment !== context.environment
          ? { ...(sanitizedMetadata ?? {}), reportedEnvironment }
          : sanitizedMetadata;

      prepared.push({
        index: i,
        doc: {
          schemaVersion: dto.schemaVersion,
          eventId: dto.eventId.trim(),
          traceId: dto.traceId.trim(),
          spanId: dto.spanId.trim(),
          parentSpanId: dto.parentSpanId ? dto.parentSpanId.trim() : null,
          // Always bind projectId from the authenticated API key, never from payload.
          projectId: projectObjectId,
          serviceName: dto.serviceName.trim(),
          serviceNamespace: dto.serviceNamespace?.trim() || metaNs || null,
          serviceVersion: dto.serviceVersion?.trim() || metaVer || null,
          serviceInstanceId: dto.serviceInstanceId?.trim() || metaInst || null,
          spanKind:
            typeof dto.spanKind === 'number' ? dto.spanKind : metaKind,
          environment: effectiveEnvironment,
          eventType: dto.eventType,
          operationName:
            dto.eventType === 'db.query'
              ? sanitizeDbOperation(dto.operationName)
              : dto.operationName.trim(),
          startedAt,
          completedAt,
          duration: dto.duration,
          status: dto.status,
          request: sanitizeRequest(dto.request),
          response: sanitizeResponse(dto.response),
          error: sanitizeError(dto.error, this.appConfig.ingestMaxStackTraceChars),
          otel: otelContext,
          statusMessage:
            typeof dto.statusMessage === 'string' && dto.statusMessage.trim().length > 0
              ? redactStringSecrets(dto.statusMessage.trim(), 512)
              : null,
          spanEvents:
            Array.isArray(dto.spanEvents) && dto.spanEvents.length > 0
              ? dto.spanEvents.slice(0, 32).map((ev) => ({
                  name: redactStringSecrets(ev.name.trim(), 160),
                  timestamp: ev.timestamp,
                  attributes: sanitizeMetadata(ev.attributes, 2048),
                }))
              : null,
          spanLinks:
            Array.isArray(dto.spanLinks) && dto.spanLinks.length > 0
              ? dto.spanLinks.slice(0, 32).map((link) => ({
                  traceId: link.traceId.trim().slice(0, 128),
                  spanId: link.spanId.trim().slice(0, 128),
                  traceState:
                    typeof link.traceState === 'string' && link.traceState.trim().length > 0
                      ? redactStringSecrets(link.traceState.trim(), 512)
                      : null,
                  attributes: sanitizeMetadata(link.attributes, 2048),
                }))
              : null,
          metadata: metadataWithEnv,
        },
      });
    }

    const acceptedSpans: PreparedSpan['doc'][] = [];

    if (prepared.length > 0) {
      const bulkOps = prepared.map((item) => ({
        insertOne: { document: item.doc },
      }));

      const duplicateIndices = new Set<number>();
      const failedIndices = new Set<number>();

      try {
        await this.spanModel.bulkWrite(bulkOps, { ordered: false });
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
          this.metricsService?.recordDbFailure();
          this.metricsService?.recordIngestionFailure(
            Number(process.hrtime.bigint() - startHr) / 1_000_000,
          );
          throw err;
        }
      }

      prepared.forEach((item, prepIdx) => {
        if (duplicateIndices.has(prepIdx)) {
          results[item.index] = {
            index: item.index,
            eventId: item.doc.eventId,
            traceId: item.doc.traceId,
            status: 'duplicate',
            reason: 'Event already ingested for this project.',
          };
        } else if (failedIndices.has(prepIdx)) {
          results[item.index] = {
            index: item.index,
            eventId: item.doc.eventId,
            traceId: item.doc.traceId,
            status: 'rejected',
            reason: 'Database write rejected for this event.',
          };
        } else {
          results[item.index] = {
            index: item.index,
            eventId: item.doc.eventId,
            traceId: item.doc.traceId,
            status: 'accepted',
          };
          acceptedSpans.push(item.doc);
        }
      });
    }

    if (acceptedSpans.length > 0) {
      await this.upsertTraces(acceptedSpans);
      if (this.architectureDiscoveryService) {
        try {
          await this.architectureDiscoveryService.recordIngestedSpans(
            projectObjectId,
            acceptedSpans.map((span) => ({
              traceId: span.traceId,
              spanId: span.spanId,
              parentSpanId: span.parentSpanId,
              serviceName: span.serviceName,
              serviceNamespace: span.serviceNamespace,
              serviceVersion: span.serviceVersion,
              serviceInstanceId: span.serviceInstanceId,
              spanKind: span.spanKind,
              environment: span.environment,
              eventType: span.eventType,
              operationName: span.operationName,
              duration: span.duration,
              status: span.status,
              startedAt: span.startedAt,
              request: span.request,
              response: span.response,
              error: span.error,
              otel: span.otel,
              metadata: span.metadata,
            })),
          );
        } catch (err) {
          this.logger.warn(
            `Failed to record service dependencies for batch: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      if (this.errorsService) {
        for (const span of acceptedSpans) {
          if (span.status === 'error' || span.error) {
            try {
              await this.errorsService.recordErrorFromSpan({
                projectId: span.projectId,
                eventId: span.eventId,
                traceId: span.traceId,
                serviceName: span.serviceName,
                environment: span.environment,
                operationName: span.operationName,
                occurredAt: span.startedAt,
                eventType: span.eventType,
                statusCode: span.response?.statusCode ?? null,
                unhandled:
                  Boolean(span.metadata && span.metadata.unhandled === true) ||
                  span.eventType === 'error',
                error: {
                  name: span.error?.name ?? 'Error',
                  message:
                    span.error?.message ??
                    `Operation failed: ${span.operationName}`,
                  stackTrace: span.error?.stackTrace,
                },
              });
            } catch (err) {
              this.logger.warn(
                `Failed to record error group for span ${span.eventId}: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
          }
        }
      }

      if (this.liveEventsService) {
        for (const span of acceptedSpans) {
          if (span.status === 'error' || span.error) {
            this.liveEventsService.emit({
              id: `span-err:${span.eventId}`,
              kind: 'error',
              projectId: span.projectId.toString(),
              environment: span.environment,
              serviceName: span.serviceName,
              title: span.error?.name
                ? `${span.error.name}: ${span.error.message}`.slice(0, 180)
                : `Error in ${span.operationName}`.slice(0, 180),
              subtitle: span.operationName,
              status: 'error',
              statusCode: span.response?.statusCode ?? null,
              duration: span.duration,
              traceId: span.traceId,
              errorGroupId: null,
              httpMethod: span.request?.method ?? null,
              timestamp: span.startedAt.toISOString(),
            });
          } else if (span.eventType === 'custom') {
            this.liveEventsService.emit({
              id: `span:${span.eventId}`,
              kind: 'log',
              projectId: span.projectId.toString(),
              environment: span.environment,
              serviceName: span.serviceName,
              title: span.operationName.slice(0, 180),
              subtitle: span.serviceName,
              status: 'info',
              statusCode: span.response?.statusCode ?? null,
              duration: span.duration,
              traceId: span.traceId,
              errorGroupId: null,
              httpMethod: span.request?.method ?? null,
              timestamp: span.startedAt.toISOString(),
            });
          }
        }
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

    const durationMs = Number(process.hrtime.bigint() - startHr) / 1_000_000;
    this.metricsService?.recordIngestionBatch({
      accepted,
      duplicates,
      rejected,
      durationMs,
    });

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

  private async upsertTraces(spans: PreparedSpan['doc'][]): Promise<void> {
    const affected = new Map<
      string,
      { projectId: Types.ObjectId; traceId: string }
    >();

    for (const span of spans) {
      const key = `${span.projectId.toString()}:${span.traceId}`;
      if (!affected.has(key)) {
        affected.set(key, {
          projectId: span.projectId,
          traceId: span.traceId,
        });
      }
    }

    for (const { projectId, traceId } of affected.values()) {
      await this.recomputeTraceSummary(projectId, traceId);
    }
  }

  private async recomputeTraceSummary(
    projectId: Types.ObjectId,
    traceId: string,
  ): Promise<void> {
    const maxAttempts = 3;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const storedSpans = await this.spanModel
        .find(
          { projectId, traceId },
          {
            parentSpanId: 1,
            eventType: 1,
            serviceName: 1,
            serviceNamespace: 1,
            environment: 1,
            operationName: 1,
            startedAt: 1,
            completedAt: 1,
            status: 1,
            error: 1,
            'request.method': 1,
            'response.statusCode': 1,
          },
        )
        .sort({ startedAt: 1, _id: 1 })
        .exec();

      if (storedSpans.length === 0) return;

      let minStart = storedSpans[0].startedAt;
      let maxEnd = storedSpans[0].completedAt;
      let errorCount = 0;

      for (const s of storedSpans) {
        if (s.startedAt < minStart) minStart = s.startedAt;
        if (s.completedAt > maxEnd) maxEnd = s.completedAt;
        if (s.status === 'error' || Boolean(s.error)) {
          errorCount += 1;
        }
      }

      const rootHttpSpan = storedSpans.find(
        (s) => !s.parentSpanId && s.eventType === 'http.request',
      );
      const anyRootSpan = storedSpans.find((s) => !s.parentSpanId);
      const anyHttpSpan = storedSpans.find(
        (s) => s.eventType === 'http.request' || Boolean(s.request?.method),
      );
      const primary =
        rootHttpSpan ?? anyRootSpan ?? anyHttpSpan ?? storedSpans[0];

      const httpMethod =
        primary.request?.method ?? anyHttpSpan?.request?.method ?? null;
      const statusCode =
        primary.response?.statusCode ?? anyHttpSpan?.response?.statusCode ?? null;

      const summary = {
        projectId,
        traceId,
        serviceName: primary.serviceName,
        serviceNamespace: primary.serviceNamespace ?? null,
        environment: primary.environment,
        operationName: primary.operationName,
        startedAt: minStart,
        completedAt: maxEnd,
        duration: Math.max(0, maxEnd.getTime() - minStart.getTime()),
        status: errorCount > 0 ? ('error' as const) : ('ok' as const),
        eventCount: storedSpans.length,
        errorCount,
        httpMethod,
        statusCode,
      };

      try {
        await this.traceModel
          .findOneAndUpdate(
            { projectId, traceId },
            { $set: summary },
            { upsert: true, new: true },
          )
          .exec();
        this.liveEventsService?.emit({
          id: `trace:${traceId}`,
          kind: 'trace',
          projectId: projectId.toString(),
          environment: summary.environment,
          serviceName: summary.serviceName,
          title: summary.operationName.slice(0, 180),
          subtitle: `${summary.serviceName} · ${summary.environment}`,
          status: summary.status,
          statusCode: summary.statusCode,
          duration: summary.duration,
          traceId: summary.traceId,
          errorGroupId: null,
          httpMethod: summary.httpMethod,
          timestamp: summary.startedAt.toISOString(),
        });
        return;
      } catch (err) {
        const mongoErr = err as { code?: number };
        if (mongoErr.code === 11000 && attempt < maxAttempts - 1) {
          continue;
        }
        throw err;
      }
    }
  }

  private extractEvents(payload: unknown): unknown[] {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException(
        'Payload must be a telemetry event object or { events: [...] }.',
      );
    }
    const obj = payload as Record<string, unknown>;
    if ('events' in obj) {
      if (!Array.isArray(obj.events)) {
        throw new BadRequestException('Field "events" must be an array.');
      }
      return obj.events;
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
