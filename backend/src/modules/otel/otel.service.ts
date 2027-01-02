import {
  BadRequestException,
  Injectable,
  Optional,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { IngestionService } from '../ingestion/ingestion.service.js';
import type { IngestContext } from '../ingestion/guards/api-key-auth.guard.js';
import { LogsService } from '../logs/logs.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  extractAndSanitizeOtelContext,
  sanitizeMetadata,
} from '../telemetry/telemetry-sanitizer.util.js';
import {
  attributesToRecord,
  buildMetricDedupKey,
  extractOtlpAnyValue,
  mapOtlpSeverityToLogLevel,
  nanosToDate,
  type NormalizedMetricPoint,
  type OtlpKeyValue,
  parseTraceParent,
} from './otlp-parser.util.js';
import {
  OtelMetricPoint,
  OtelMetricPointDocument,
} from './schemas/otel-metric-point.schema.js';

interface OtlpSpanEvent {
  name?: string;
  timeUnixNano?: string | number;
  attributes?: OtlpKeyValue[];
}

interface OtlpSpanLink {
  traceId?: string;
  spanId?: string;
  traceState?: string;
  attributes?: OtlpKeyValue[];
}

interface OtlpSpan {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  name?: string;
  kind?: number;
  startTimeUnixNano?: string | number;
  endTimeUnixNano?: string | number;
  attributes?: OtlpKeyValue[];
  events?: OtlpSpanEvent[];
  links?: OtlpSpanLink[];
  status?: { code?: number; message?: string };
}

interface OtlpResourceSpans {
  resource?: { attributes?: OtlpKeyValue[] };
  scopeSpans?: Array<{ scope?: { name?: string }; spans?: OtlpSpan[] }>;
}

interface OtlpNumberDataPoint {
  attributes?: OtlpKeyValue[];
  timeUnixNano?: string | number;
  asDouble?: number;
  asInt?: string | number;
}

interface OtlpHistogramDataPoint {
  attributes?: OtlpKeyValue[];
  timeUnixNano?: string | number;
  count?: string | number;
  sum?: number;
  min?: number;
  max?: number;
}

interface OtlpMetric {
  name?: string;
  unit?: string;
  gauge?: { dataPoints?: OtlpNumberDataPoint[] };
  sum?: { dataPoints?: OtlpNumberDataPoint[] };
  histogram?: { dataPoints?: OtlpHistogramDataPoint[] };
}

interface OtlpResourceMetrics {
  resource?: { attributes?: OtlpKeyValue[] };
  scopeMetrics?: Array<{ scope?: { name?: string }; metrics?: OtlpMetric[] }>;
}

interface OtlpLogRecord {
  timeUnixNano?: string | number;
  observedTimeUnixNano?: string | number;
  severityNumber?: number;
  severityText?: string;
  body?: OtlpKeyValue['value'];
  attributes?: OtlpKeyValue[];
  traceId?: string;
  spanId?: string;
}

interface OtlpResourceLogs {
  resource?: { attributes?: OtlpKeyValue[] };
  scopeLogs?: Array<{ scope?: { name?: string }; logRecords?: OtlpLogRecord[] }>;
}

export type OtlpTransportProtocol = 'otlp-http-json' | 'otlp-http-protobuf' | 'otlp-grpc';

/**
 * Contract for future transport adapters (e.g., OTLP/HTTP Protobuf and OTLP/gRPC)
 * that normalize external wire payloads before passing them to the canonical ingestion pipeline.
 */
export interface OtlpTransportCapabilities {
  protocols: {
    'otlp-http-json': { supported: true; endpoints: string[] };
    'otlp-http-protobuf': { supported: false; reason: string };
    'otlp-grpc': { supported: false; reason: string };
  };
  w3cTraceContext: true;
  semanticIdentityAttributes: string[];
  collectorIntegration: {
    supported: true;
    configPath: string;
  };
  nativeSdks: Array<{
    language: string;
    packageName: string;
    status: 'verified' | 'source_implemented_ci_pending';
  }>;
  externalOtelOnly: string[];
}

const MAX_OTLP_ITEMS = 500;
const DEFAULT_INGEST_CHUNK_SIZE = 100;

function toDotFreeAttributes(
  raw: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, val] of Object.entries(raw)) {
    if (count >= 24) break;
    const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    if (!safeKey || safeKey.startsWith('$')) continue;
    out[safeKey] = val;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

@Injectable()
export class OtelService {
  constructor(
    @InjectModel(OtelMetricPoint.name)
    private readonly metricModel: Model<OtelMetricPointDocument>,
    private readonly ingestionService: IngestionService,
    private readonly logsService: LogsService,
    private readonly projectsService: ProjectsService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  getCapabilities(): OtlpTransportCapabilities {
    return {
      protocols: {
        'otlp-http-json': {
          supported: true,
          endpoints: [
            '/api/v1/otel/v1/traces',
            '/api/v1/otel/v1/metrics',
            '/api/v1/otel/v1/logs',
          ],
        },
        'otlp-http-protobuf': {
          supported: false,
          reason:
            'Use OTEL_EXPORTER_OTLP_PROTOCOL=http/json or export through the OpenTelemetry Collector.',
        },
        'otlp-grpc': {
          supported: false,
          reason:
            'Route gRPC (4317) telemetry through the OpenTelemetry Collector configured with otlphttp exporter.',
        },
      },
      w3cTraceContext: true,
      semanticIdentityAttributes: [
        'service.name',
        'service.namespace',
        'service.version',
        'deployment.environment.name',
        'service.instance.id',
      ],
      collectorIntegration: {
        supported: true,
        configPath: 'deploy/otel-collector/otel-collector-config.yaml',
      },
      nativeSdks: [
        {
          language: 'nodejs',
          packageName: '@ghost-request/node',
          status: 'verified',
        },
        {
          language: 'python',
          packageName: 'ghost-request',
          status: 'verified',
        },
        {
          language: 'browser-webjs',
          packageName: '@ghost-request/web',
          status: 'verified',
        },
        {
          language: 'go',
          packageName: 'github.com/ghost-request/sdk-go',
          status: 'source_implemented_ci_pending',
        },
        {
          language: 'java',
          packageName: 'io.ghostrequest:ghost-request-sdk',
          status: 'source_implemented_ci_pending',
        },
        {
          language: 'dotnet',
          packageName: 'GhostRequest.Sdk',
          status: 'source_implemented_ci_pending',
        },
        {
          language: 'php',
          packageName: 'ghost-request/sdk-php',
          status: 'source_implemented_ci_pending',
        },
      ],
      externalOtelOnly: [
        'ruby',
        'rust',
        'kotlin',
        'scala',
        'elixir',
      ],
    };
  }

  async ingestTraces(
    context: IngestContext,
    payload: unknown,
    traceParentHeader?: string,
  ) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('OTLP traces payload must be a JSON object.');
    }
    const resourceSpans = (payload as { resourceSpans?: OtlpResourceSpans[] }).resourceSpans;
    if (!Array.isArray(resourceSpans) || resourceSpans.length === 0) {
      throw new BadRequestException('OTLP payload must contain a non-empty resourceSpans array.');
    }

    const parsedParent = parseTraceParent(traceParentHeader);
    const events: Array<Record<string, unknown>> = [];

    for (const rs of resourceSpans) {
      const resourceAttrs = attributesToRecord(rs.resource?.attributes);
      const rawServiceName =
        typeof resourceAttrs['service.name'] === 'string' &&
        resourceAttrs['service.name'].trim().length > 0
          ? resourceAttrs['service.name'].trim()
          : '';
      const missingServiceName = !rawServiceName;
      const serviceName = (rawServiceName || 'unknown-service').slice(0, 120);
      const serviceNamespace =
        typeof resourceAttrs['service.namespace'] === 'string' &&
        resourceAttrs['service.namespace'].trim().length > 0
          ? resourceAttrs['service.namespace'].trim().slice(0, 120)
          : null;
      const serviceVersion =
        typeof resourceAttrs['service.version'] === 'string' &&
        resourceAttrs['service.version'].trim().length > 0
          ? resourceAttrs['service.version'].trim().slice(0, 64)
          : null;
      const serviceInstanceId =
        typeof resourceAttrs['service.instance.id'] === 'string' &&
        resourceAttrs['service.instance.id'].trim().length > 0
          ? resourceAttrs['service.instance.id'].trim().slice(0, 160)
          : null;
      const environment = String(
        context.environment ??
          resourceAttrs['deployment.environment.name'] ??
          resourceAttrs['deployment.environment'] ??
          'unknown',
      )
        .toLowerCase()
        .slice(0, 64);

      for (const scopeBlock of rs.scopeSpans ?? []) {
        for (const span of scopeBlock.spans ?? []) {
          if (events.length >= MAX_OTLP_ITEMS) {
            throw new PayloadTooLargeException(
              `OTLP trace batch exceeds maximum of ${MAX_OTLP_ITEMS} spans.`,
            );
          }

          const attrs = attributesToRecord(span.attributes);
          const traceId = (span.traceId ?? parsedParent?.traceId ?? '').trim();
          const spanId = (span.spanId ?? '').trim();
          if (traceId.length < 4 || spanId.length < 2) {
            continue;
          }
          const parentSpanId =
            span.parentSpanId && span.parentSpanId.trim().length > 0
              ? span.parentSpanId.trim()
              : parsedParent?.parentSpanId ?? null;

          const startDate = nanosToDate(span.startTimeUnixNano);
          const endDate = nanosToDate(span.endTimeUnixNano);
          const duration = Math.max(0, endDate.getTime() - startDate.getTime());
          const spanKind =
            typeof span.kind === 'number' &&
            Number.isInteger(span.kind) &&
            span.kind >= 0 &&
            span.kind <= 5
              ? span.kind
              : null;

          const statusCodeRaw =
            typeof attrs['http.response.status_code'] === 'number'
              ? attrs['http.response.status_code']
              : typeof attrs['http.status_code'] === 'number'
                ? attrs['http.status_code']
                : undefined;

          const isError =
            span.status?.code === 2 ||
            (statusCodeRaw !== undefined && statusCodeRaw >= 500);

          const method = String(
            attrs['http.request.method'] ?? attrs['http.method'] ?? 'GET',
          )
            .toUpperCase()
            .slice(0, 16);
          const route = String(
            attrs['http.route'] ?? attrs['url.path'] ?? attrs['http.target'] ?? span.name ?? '/',
          ).slice(0, 512);
          const url = String(attrs['url.full'] ?? attrs['http.url'] ?? route).slice(0, 2048);

          const dbSystemRaw =
            typeof attrs['db.system'] === 'string' ? attrs['db.system'].trim().toLowerCase() : '';
          const messagingSystemRaw =
            typeof attrs['messaging.system'] === 'string'
              ? attrs['messaging.system'].trim().toLowerCase()
              : '';
          const isCacheDb =
            dbSystemRaw === 'redis' ||
            dbSystemRaw === 'memcached' ||
            dbSystemRaw === 'valkey' ||
            dbSystemRaw === 'keydb';

          const eventType = isCacheDb
            ? 'cache.op'
            : dbSystemRaw
              ? 'db.query'
              : messagingSystemRaw || spanKind === 4 || spanKind === 5
                ? 'messaging'
                : spanKind === 3
                  ? 'http.client'
                  : spanKind === 2 || statusCodeRaw !== undefined
                    ? 'http.request'
                    : 'custom';

          const exceptionEvent = (span.events ?? []).find((e) => e.name === 'exception');
          const excAttrs = exceptionEvent ? attributesToRecord(exceptionEvent.attributes) : {};
          const errorObj = isError
            ? {
                name: String(excAttrs['exception.type'] ?? 'OtelSpanError').slice(0, 128),
                message: String(
                  excAttrs['exception.message'] ??
                    span.status?.message ??
                    `Span ${span.name ?? 'operation'} failed`,
                ).slice(0, 2048),
                ...(typeof excAttrs['exception.stacktrace'] === 'string'
                  ? { stackTrace: excAttrs['exception.stacktrace'].slice(0, 32768) }
                  : {}),
              }
            : undefined;

          // Extract canonical OTel semantic attributes into a dot-free object so
          // sanitizeMetadata's dot-key protection never strips db.system, k8s.*, etc.
          const otelContext = extractAndSanitizeOtelContext({
            resourceAttrs,
            spanAttrs: attrs,
            metadata: missingServiceName ? { missingServiceName: true } : null,
          });

          const metadata: Record<string, unknown> = {
            otel: true,
            ...(scopeBlock.scope?.name ? { scope: scopeBlock.scope.name } : {}),
            ...(otelContext ? { otelContext } : {}),
            ...(missingServiceName ? { missingServiceName: true } : {}),
          };

          const spanEvents = (span.events ?? [])
            .filter((ev) => typeof ev.name === 'string' && ev.name.trim().length > 0)
            .slice(0, 32)
            .map((ev) => {
              const evAttrs = toDotFreeAttributes(attributesToRecord(ev.attributes));
              return {
                name: ev.name!.trim().slice(0, 160),
                timestamp: nanosToDate(ev.timeUnixNano ?? span.startTimeUnixNano).toISOString(),
                ...(evAttrs ? { attributes: evAttrs } : {}),
              };
            });

          const spanLinks = (span.links ?? [])
            .filter(
              (l) =>
                typeof l.traceId === 'string' &&
                l.traceId.trim().length >= 4 &&
                typeof l.spanId === 'string' &&
                l.spanId.trim().length >= 2,
            )
            .slice(0, 32)
            .map((l) => {
              const linkAttrs = toDotFreeAttributes(attributesToRecord(l.attributes));
              return {
                traceId: l.traceId!.trim().slice(0, 128),
                spanId: l.spanId!.trim().slice(0, 128),
                ...(typeof l.traceState === 'string' && l.traceState.trim().length > 0
                  ? { traceState: l.traceState.trim().slice(0, 512) }
                  : {}),
                ...(linkAttrs ? { attributes: linkAttrs } : {}),
              };
            });

          const statusMessage =
            typeof span.status?.message === 'string' && span.status.message.trim().length > 0
              ? span.status.message.trim().slice(0, 512)
              : undefined;

          events.push({
            schemaVersion: '1.0',
            eventId: `otel_${traceId}_${spanId}`.slice(0, 128),
            traceId: traceId.slice(0, 128),
            spanId: spanId.slice(0, 128),
            parentSpanId: parentSpanId ? parentSpanId.slice(0, 128) : null,
            timestamp: startDate.toISOString(),
            eventType,
            serviceName,
            ...(serviceNamespace ? { serviceNamespace } : {}),
            ...(serviceVersion ? { serviceVersion } : {}),
            ...(serviceInstanceId ? { serviceInstanceId } : {}),
            ...(spanKind !== null ? { spanKind } : {}),
            environment,
            operationName: (span.name ?? `${method} ${route}`).slice(0, 256),
            duration,
            status: isError ? 'error' : 'ok',
            ...(statusMessage ? { statusMessage } : {}),
            ...(spanEvents.length > 0 ? { spanEvents } : {}),
            ...(spanLinks.length > 0 ? { spanLinks } : {}),
            ...(statusCodeRaw !== undefined && statusCodeRaw >= 100 && statusCodeRaw <= 599
              ? {
                  request: { method, route, url },
                  response: {
                    statusCode: Math.trunc(statusCodeRaw),
                    duration,
                    outcome:
                      statusCodeRaw >= 500
                        ? 'server_error'
                        : statusCodeRaw >= 400
                          ? 'client_error'
                          : 'success',
                  },
                }
              : eventType === 'http.request' || eventType === 'http.client'
                ? {
                    request: { method, route, url },
                  }
                : {}),
            ...(errorObj ? { error: errorObj } : {}),
            metadata,
          });
        }
      }
    }

    if (events.length === 0) {
      throw new BadRequestException('No valid OTLP spans found with traceId and spanId.');
    }

    const appCfg = this.configService?.get<AppConfig>('app');
    const chunkSize = Math.max(
      1,
      Math.min(appCfg?.ingestMaxBatchSize ?? DEFAULT_INGEST_CHUNK_SIZE, DEFAULT_INGEST_CHUNK_SIZE),
    );
    let accepted = 0;
    let duplicates = 0;
    let rejected = 0;
    const allResults: unknown[] = [];
    let lastStatusCode = 202;

    for (let offset = 0; offset < events.length; offset += chunkSize) {
      const slice = events.slice(offset, offset + chunkSize);
      const res = await this.ingestionService.ingest(context, { events: slice });
      lastStatusCode = res.statusCode;
      accepted += res.body?.accepted ?? 0;
      duplicates += res.body?.duplicates ?? 0;
      rejected += res.body?.rejected ?? 0;
      if (Array.isArray(res.body?.results)) {
        allResults.push(...res.body.results);
      }
    }

    return {
      statusCode: lastStatusCode,
      body: {
        format: 'otlp-http-json',
        protobufSupported: false,
        grpcSupported: false,
        accepted,
        duplicates,
        rejected,
        total: events.length,
        results: allResults,
      },
    };
  }

  async ingestMetrics(context: IngestContext, payload: unknown) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('OTLP metrics payload must be a JSON object.');
    }
    const resourceMetrics = (payload as { resourceMetrics?: OtlpResourceMetrics[] })
      .resourceMetrics;
    if (!Array.isArray(resourceMetrics) || resourceMetrics.length === 0) {
      throw new BadRequestException('OTLP payload must contain a non-empty resourceMetrics array.');
    }

    const points: NormalizedMetricPoint[] = [];

    for (const rm of resourceMetrics) {
      const resourceAttrs = attributesToRecord(rm.resource?.attributes);
      const serviceName = String(resourceAttrs['service.name'] ?? 'unknown-service').slice(0, 120);
      const metricOtelContext = extractAndSanitizeOtelContext({ resourceAttrs });
      const serviceNamespace =
        typeof resourceAttrs['service.namespace'] === 'string' &&
        resourceAttrs['service.namespace'].trim().length > 0
          ? resourceAttrs['service.namespace'].trim().slice(0, 120)
          : null;
      const serviceVersion =
        typeof resourceAttrs['service.version'] === 'string' &&
        resourceAttrs['service.version'].trim().length > 0
          ? resourceAttrs['service.version'].trim().slice(0, 64)
          : null;
      const environment = String(
        context.environment ??
          resourceAttrs['deployment.environment.name'] ??
          resourceAttrs['deployment.environment'] ??
          'unknown',
      )
        .toLowerCase()
        .slice(0, 64);

      for (const sm of rm.scopeMetrics ?? []) {
        for (const metric of sm.metrics ?? []) {
          const name = (metric.name ?? '').trim().slice(0, 160);
          if (!name) continue;
          const unit = (metric.unit ?? '').trim().slice(0, 40);

          const handleNumberPoints = (
            metricType: 'gauge' | 'sum',
            dataPoints?: OtlpNumberDataPoint[],
          ) => {
            for (const dp of dataPoints ?? []) {
              if (points.length >= MAX_OTLP_ITEMS) {
                throw new PayloadTooLargeException(
                  `OTLP metric batch exceeds maximum of ${MAX_OTLP_ITEMS} points.`,
                );
              }
              const val =
                typeof dp.asDouble === 'number'
                  ? dp.asDouble
                  : dp.asInt !== undefined && Number.isFinite(Number(dp.asInt))
                    ? Number(dp.asInt)
                    : null;
              if (val === null) continue;
              const ts = nanosToDate(dp.timeUnixNano);
              const attrs = attributesToRecord(dp.attributes);
              points.push({
                dedupKey: buildMetricDedupKey(name, serviceName, ts.toISOString(), attrs),
                name,
                metricType,
                unit,
                serviceName,
                environment,
                value: val,
                count: null,
                sum: null,
                min: null,
                max: null,
                attributes: sanitizeMetadata(attrs, 4096),
                resourceAttributes: sanitizeMetadata(
                  {
                    ...resourceAttrs,
                    ...(serviceNamespace ? { serviceNamespace } : {}),
                    ...(serviceVersion ? { serviceVersion } : {}),
                    ...(metricOtelContext ? { otelContext: metricOtelContext } : {}),
                  },
                  4096,
                ),
                timestamp: ts,
              });
            }
          };

          if (metric.gauge) handleNumberPoints('gauge', metric.gauge.dataPoints);
          if (metric.sum) handleNumberPoints('sum', metric.sum.dataPoints);

          if (metric.histogram) {
            for (const dp of metric.histogram.dataPoints ?? []) {
              if (points.length >= MAX_OTLP_ITEMS) {
                throw new PayloadTooLargeException(
                  `OTLP metric batch exceeds maximum of ${MAX_OTLP_ITEMS} points.`,
                );
              }
              const ts = nanosToDate(dp.timeUnixNano);
              const attrs = attributesToRecord(dp.attributes);
              const count = dp.count !== undefined ? Number(dp.count) : null;
              points.push({
                dedupKey: buildMetricDedupKey(name, serviceName, ts.toISOString(), attrs),
                name,
                metricType: 'histogram',
                unit,
                serviceName,
                environment,
                value: count && typeof dp.sum === 'number' && count > 0 ? dp.sum / count : null,
                count: Number.isFinite(count) ? count : null,
                sum: typeof dp.sum === 'number' ? dp.sum : null,
                min: typeof dp.min === 'number' ? dp.min : null,
                max: typeof dp.max === 'number' ? dp.max : null,
                attributes: sanitizeMetadata(attrs, 4096),
                resourceAttributes: sanitizeMetadata(
                  {
                    ...resourceAttrs,
                    ...(serviceNamespace ? { serviceNamespace } : {}),
                    ...(serviceVersion ? { serviceVersion } : {}),
                    ...(metricOtelContext ? { otelContext: metricOtelContext } : {}),
                  },
                  4096,
                ),
                timestamp: ts,
              });
            }
          }
        }
      }
    }

    if (points.length === 0) {
      throw new BadRequestException('No valid OTLP metric data points found.');
    }

    const projectId = new Types.ObjectId(context.projectId);
    let accepted = 0;
    let duplicates = 0;

    try {
      const result = await this.metricModel.bulkWrite(
        points.map((p) => ({
          updateOne: {
            filter: { projectId, dedupKey: p.dedupKey },
            update: { $setOnInsert: { projectId, ...p } },
            upsert: true,
          },
        })),
        { ordered: false },
      );
      accepted = result.upsertedCount ?? 0;
      duplicates = points.length - accepted;
    } catch (err) {
      const bulkErr = err as { code?: number; result?: { upsertedCount?: number } };
      if (bulkErr.code === 11000) {
        accepted = bulkErr.result?.upsertedCount ?? 0;
        duplicates = points.length - accepted;
      } else {
        throw err;
      }
    }

    return {
      statusCode: 202,
      body: {
        format: 'otlp-http-json',
        protobufSupported: false,
        grpcSupported: false,
        accepted,
        duplicates,
        total: points.length,
      },
    };
  }

  async ingestLogs(context: IngestContext, payload: unknown) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('OTLP logs payload must be a JSON object.');
    }
    const resourceLogs = (payload as { resourceLogs?: OtlpResourceLogs[] }).resourceLogs;
    if (!Array.isArray(resourceLogs) || resourceLogs.length === 0) {
      throw new BadRequestException('OTLP payload must contain a non-empty resourceLogs array.');
    }

    const logs: Array<Record<string, unknown>> = [];

    for (const rl of resourceLogs) {
      const resourceAttrs = attributesToRecord(rl.resource?.attributes);
      const serviceName = String(resourceAttrs['service.name'] ?? 'unknown-service').slice(0, 120);
      const serviceNamespace =
        typeof resourceAttrs['service.namespace'] === 'string' &&
        resourceAttrs['service.namespace'].trim().length > 0
          ? resourceAttrs['service.namespace'].trim().slice(0, 120)
          : null;
      const serviceVersion =
        typeof resourceAttrs['service.version'] === 'string' &&
        resourceAttrs['service.version'].trim().length > 0
          ? resourceAttrs['service.version'].trim().slice(0, 64)
          : null;
      const environment = String(
        context.environment ??
          resourceAttrs['deployment.environment.name'] ??
          resourceAttrs['deployment.environment'] ??
          'unknown',
      )
        .toLowerCase()
        .slice(0, 64);

      for (const sl of rl.scopeLogs ?? []) {
        for (const rec of sl.logRecords ?? []) {
          if (logs.length >= MAX_OTLP_ITEMS) {
            throw new PayloadTooLargeException(
              `OTLP log batch exceeds maximum of ${MAX_OTLP_ITEMS} records.`,
            );
          }
          const bodyVal = extractOtlpAnyValue(rec.body);
          const message =
            typeof bodyVal === 'string'
              ? bodyVal
              : bodyVal !== undefined
                ? JSON.stringify(bodyVal)
                : '';
          if (!message.trim()) continue;

          const ts = nanosToDate(rec.timeUnixNano ?? rec.observedTimeUnixNano);
          const attrs = attributesToRecord(rec.attributes);
          const logOtelContext = extractAndSanitizeOtelContext({
            resourceAttrs,
            spanAttrs: attrs,
          });
          const eventId = `otel_log_${serviceName}_${ts.getTime()}_${message.slice(0, 24)}`
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 128);

          logs.push({
            eventId,
            level: mapOtlpSeverityToLogLevel(rec.severityNumber, rec.severityText),
            message: message.slice(0, 4096),
            serviceName,
            environment,
            traceId: rec.traceId?.trim() || undefined,
            spanId: rec.spanId?.trim() || undefined,
            timestamp: ts.toISOString(),
            metadata: {
              otel: true,
              ...(serviceNamespace ? { serviceNamespace } : {}),
              ...(serviceVersion ? { serviceVersion } : {}),
              ...(logOtelContext ? { otelContext: logOtelContext } : {}),
              ...attrs,
            },
          });
        }
      }
    }

    if (logs.length === 0) {
      throw new BadRequestException('No valid OTLP log records found.');
    }

    const res = await this.logsService.ingest(context, { logs });
    return {
      statusCode: res.statusCode,
      body: {
        format: 'otlp-http-json',
        protobufSupported: false,
        grpcSupported: false,
        ...res.body,
      },
    };
  }

  async listMetrics(
    userId: string,
    projectId: string,
    options: { name?: string; serviceName?: string; limit?: number },
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    const filter: Record<string, unknown> = { projectId: project._id };
    if (options.name?.trim()) filter.name = options.name.trim();
    if (options.serviceName?.trim()) filter.serviceName = options.serviceName.trim();
    const limit = Math.max(1, Math.min(options.limit ?? 100, 500));

    const [docs, names] = await Promise.all([
      this.metricModel
        .find(filter)
        .sort({ timestamp: -1 })
        .limit(limit)
        .exec(),
      this.metricModel.distinct('name', { projectId: project._id }).exec(),
    ]);

    return {
      items: docs.map((d) => ({
        id: d._id.toString(),
        projectId: d.projectId.toString(),
        name: d.name,
        metricType: d.metricType,
        unit: d.unit,
        serviceName: d.serviceName,
        environment: d.environment,
        value: d.value,
        count: d.count,
        sum: d.sum,
        min: d.min,
        max: d.max,
        attributes: d.attributes,
        timestamp: d.timestamp.toISOString(),
      })),
      metricNames: (names as string[]).sort(),
    };
  }
}
