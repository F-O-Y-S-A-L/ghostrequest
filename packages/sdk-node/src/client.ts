import { randomUUID } from 'node:crypto';
import { resolveConfig, resolveIngestLogsUrl } from './config.js';
import { TraceContextManager } from './context.js';
import { generateId, Tracer } from './tracer.js';
import { HttpTransport } from './transport.js';
import type {
  CacheOpOptions,
  CaptureErrorOptions,
  DbQueryOptions,
  GhostRequestConfig,
  HttpCallOptions,
  LogOptions,
  MessagingOptions,
  ResolvedGhostRequestConfig,
  SpanHandle,
  StructuredLogEntry,
  StructuredLogLevel,
  TelemetryEvent,
  TelemetryRequestInfo,
  TelemetryResponseInfo,
  TelemetryStatus,
  TraceContext,
  TraceOptions,
  TransportStats,
} from './types.js';
import {
  buildRedactionRules,
  isSensitiveKey,
  redactText,
  sanitizeUrl,
  type RedactionRules,
} from './utils/redaction.js';

function sanitizeValue(
  value: unknown,
  rules: RedactionRules,
  apiKey: string,
  depth = 0,
): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    return redactText(value, rules, 512, apiKey);
  }
  if (depth >= 4) return '[MAX_DEPTH]';
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeValue(item, rules, apiKey, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (count >= 50) break;
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k.slice(0, 80)] = isSensitiveKey(k, rules)
        ? rules.replacement
        : sanitizeValue(v, rules, apiKey, depth + 1);
      count += 1;
    }
    return out;
  }
  return String(value).slice(0, 128);
}

function classifyHttpErrorCode(err: unknown): {
  code?: string;
  timeout: boolean;
  connectionFailure: boolean;
} {
  if (!err || typeof err !== 'object') {
    return { timeout: false, connectionFailure: false };
  }
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string } };
  const code = (e.code ?? e.cause?.code ?? '').toString();
  const hay = `${e.name ?? ''} ${e.message ?? ''} ${code}`.toLowerCase();
  const timeout = /etimedout|timeout|timed out|econnaborted|aborterror|abort/.test(hay);
  const connectionFailure =
    !timeout &&
    /econnrefused|econnreset|enotfound|ehostunreach|enetunreach|socket hang up|fetch failed/.test(
      hay,
    );
  return {
    ...(code ? { code } : {}),
    timeout,
    connectionFailure,
  };
}

const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

function normalizeHexId(raw: string, prefix: string, length: number): string | undefined {
  const cleaned = raw.trim().toLowerCase().replace(new RegExp(`^${prefix}_`), '');
  if (!/^[0-9a-f]+$/.test(cleaned) || cleaned.length > length) {
    return undefined;
  }
  const padded = cleaned.padStart(length, '0');
  if (/^0+$/.test(padded)) {
    return undefined;
  }
  return padded;
}

export function formatTraceparent(
  traceId: string,
  spanId: string,
  traceFlags = '01',
): string | undefined {
  const tid = normalizeHexId(traceId, 'tr', 32);
  const sid = normalizeHexId(spanId, 'sp', 16);
  const flags = /^[0-9a-f]{2}$/i.test(traceFlags) ? traceFlags.toLowerCase() : '01';
  if (!tid || !sid) return undefined;
  return `00-${tid}-${sid}-${flags}`;
}

export function parseTraceparentHeader(header: string | undefined | null): TraceContext | undefined {
  if (typeof header !== 'string' || header.trim().length === 0) return undefined;
  const match = TRACEPARENT_RE.exec(header.trim());
  if (!match) return undefined;
  const [, version, traceId, parentSpanId, traceFlags] = match;
  if (version.toLowerCase() === 'ff') return undefined;
  if (/^0+$/.test(traceId) || /^0+$/.test(parentSpanId)) return undefined;
  return {
    traceId: traceId.toLowerCase(),
    spanId: generateId('sp', 8).slice(3),
    parentSpanId: parentSpanId.toLowerCase(),
    traceFlags: traceFlags.toLowerCase(),
  };
}

export class GhostRequest {
  private readonly config: ResolvedGhostRequestConfig;
  private readonly ingestLogsUrl: string;
  private readonly redactionRules: RedactionRules;
  private readonly contextManager: TraceContextManager;
  private readonly transport: HttpTransport;
  private readonly tracer: Tracer;
  private readonly logBuffer: StructuredLogEntry[] = [];
  private activeLogFlush: Promise<void> | null = null;

  constructor(config: GhostRequestConfig) {
    this.config = resolveConfig(config);
    this.ingestLogsUrl = resolveIngestLogsUrl(this.config.ingestUrl);
    this.redactionRules = buildRedactionRules(this.config.redaction);
    this.contextManager = new TraceContextManager();
    this.transport = new HttpTransport(this.config);
    this.tracer = new Tracer(this.config, this.redactionRules, this.contextManager, {
      enqueue: (event: TelemetryEvent) => {
        this.transport.enqueue(event);
      },
    });
  }

  /**
   * Executes an async or sync operation inside a traced span, propagating
   * parent-child context via AsyncLocalStorage.
   */
  async trace<T>(
    operationName: string,
    fn: (span: SpanHandle) => Promise<T> | T,
    options?: TraceOptions,
  ): Promise<T> {
    return this.tracer.trace(operationName, fn, options);
  }

  /**
   * Wraps a database operation in a `db.query` span while scrubbing literals
   * and sensitive credentials from the operation name and metadata.
   */
  async traceDbQuery<T>(
    operationName: string,
    fn: (span: SpanHandle) => Promise<T> | T,
    options?: DbQueryOptions,
  ): Promise<T> {
    const safeOp = redactText(operationName.trim(), this.redactionRules, 256, this.config.apiKey)
      .replace(/('(?:\\'|[^'])*'|"(?:\\"|[^"])*")/g, "'?'")
      .replace(/\b\d{4,}\b/g, '?');
    const safeMeta: Record<string, unknown> = {
      sdkLanguage: 'nodejs',
      ...(options?.dbSystem ? { dbSystem: options.dbSystem } : {}),
      ...(options?.collection ? { collection: options.collection } : {}),
      ...(options?.operation ? { operation: options.operation } : {}),
      ...(options?.metadata ?? {}),
    };
    return this.tracer.trace(safeOp, fn, {
      eventType: 'db.query',
      spanKind: 3, // CLIENT
      metadata: safeMeta,
    });
  }

  /**
   * Wraps a cache operation (Redis, Memcached, etc.) in a `cache.op` CLIENT span.
   */
  async traceCacheOp<T>(
    operationName: string,
    fn: (span: SpanHandle) => Promise<T> | T,
    options?: CacheOpOptions,
  ): Promise<T> {
    const safeOp = redactText(operationName.trim(), this.redactionRules, 256, this.config.apiKey);
    const safeMeta: Record<string, unknown> = {
      sdkLanguage: 'nodejs',
      ...(options?.cacheSystem ? { cacheSystem: options.cacheSystem } : {}),
      ...(options?.operation ? { operation: options.operation } : {}),
      ...(options?.serverAddress ? { serverAddress: options.serverAddress } : {}),
      ...(options?.metadata ?? {}),
    };
    return this.tracer.trace(safeOp, fn, {
      eventType: 'cache.op',
      spanKind: 3, // CLIENT
      metadata: safeMeta,
    });
  }

  /**
   * Wraps a message broker publish/consume operation in a `messaging` span
   * (SpanKind PRODUCER=4 or CONSUMER=5).
   */
  async traceMessaging<T>(
    operationName: string,
    fn: (span: SpanHandle) => Promise<T> | T,
    options?: MessagingOptions,
  ): Promise<T> {
    const safeOp = redactText(operationName.trim(), this.redactionRules, 256, this.config.apiKey);
    const direction = options?.direction ?? 'producer';
    const safeMeta: Record<string, unknown> = {
      sdkLanguage: 'nodejs',
      ...(options?.messagingSystem ? { messagingSystem: options.messagingSystem } : {}),
      ...(options?.destination ? { messagingDestination: options.destination } : {}),
      ...(options?.operation ? { operation: options.operation } : {}),
      ...(options?.metadata ?? {}),
    };
    return this.tracer.trace(safeOp, fn, {
      eventType: 'messaging',
      spanKind: direction === 'consumer' ? 5 : 4,
      metadata: safeMeta,
    });
  }

  /**
   * Wraps an outgoing HTTP call in an `http.client` span, sanitizing URLs,
   * recording destination host and status code, and detecting timeouts /
   * connection failures while correlating with the active parent trace.
   */
  async traceHttpCall<T>(
    method: string,
    url: string,
    fn: (span: SpanHandle) => Promise<T> | T,
    options?: HttpCallOptions,
  ): Promise<T> {
    const upperMethod = method.toUpperCase().trim() || 'GET';
    const sanitizedUrl = sanitizeUrl(url, this.redactionRules, {
      includeQueryParams: this.config.captureQueryParams,
      maxLength: 2048,
    });
    let destination = '';
    let route = sanitizedUrl;
    try {
      const parsed = new URL(url);
      destination = parsed.host.toLowerCase();
      route = parsed.pathname || '/';
    } catch {
      destination = '';
    }

    const opName = `${upperMethod} ${destination || route}`.slice(0, 256);

    return this.tracer.trace(
      opName,
      async (span) => {
        span.setRequest({
          method: upperMethod,
          route,
          url: sanitizedUrl,
        });
        if (destination) {
          span.setMetadata('destination', destination);
        }
        if (options?.metadata) {
          span.addMetadata(options.metadata);
        }

        const startedAt = Date.now();
        try {
          const result = await fn(span);
          const statusCode = options?.extractStatusCode
            ? options.extractStatusCode(result)
            : typeof result === 'object' &&
                result !== null &&
                'status' in result &&
                typeof (result as { status: unknown }).status === 'number'
              ? (result as { status: number }).status
              : undefined;

          if (typeof statusCode === 'number') {
            const outcome =
              statusCode >= 500
                ? 'server_error'
                : statusCode >= 400
                  ? 'client_error'
                  : 'success';
            span.setResponse({
              statusCode,
              duration: Math.max(0, Date.now() - startedAt),
              outcome,
            });
            if (statusCode >= 400) {
              span.setStatus('error');
            }
          }
          return result;
        } catch (err) {
          const classified = classifyHttpErrorCode(err);
          if (classified.code) {
            span.setMetadata('errorCode', classified.code);
          }
          if (classified.timeout) {
            span.setMetadata('timeout', true);
            span.setResponse({
              statusCode: 0,
              duration: Math.max(0, Date.now() - startedAt),
              outcome: 'cancelled',
            });
          } else if (classified.connectionFailure) {
            span.setMetadata('connectionFailure', true);
          }
          throw err;
        }
      },
      {
        eventType: 'http.client',
        spanKind: 3, // CLIENT
        metadata: { sdkLanguage: 'nodejs' },
      },
    );
  }

  /**
   * Queues a structured log entry (DEBUG/INFO/WARN/ERROR) correlated with
   * the active trace context (if any) and redacted before transmission.
   */
  log(
    level: StructuredLogLevel,
    message: string,
    options?: LogOptions,
  ): string | undefined {
    if (!this.config.enabled) return undefined;

    const current = this.contextManager.getCurrent();
    const eventId = `log_${randomUUID().replace(/-/g, '')}`;
    const entry: StructuredLogEntry = {
      eventId,
      level,
      message: redactText(String(message), this.redactionRules, 4096, this.config.apiKey),
      serviceName: this.config.serviceName,
      environment: this.config.environment,
      timestamp: options?.timestamp ?? new Date().toISOString(),
      traceId: options?.traceId !== undefined ? options.traceId : (current?.traceId ?? null),
      spanId: options?.spanId !== undefined ? options.spanId : (current?.spanId ?? null),
      requestId: options?.requestId ?? null,
      ...(options?.metadata
        ? {
            metadata: sanitizeValue(
              options.metadata,
              this.redactionRules,
              this.config.apiKey,
            ) as Record<string, unknown>,
          }
        : {}),
    };

    if (this.logBuffer.length >= this.config.maxBufferSize) {
      this.logBuffer.shift();
    }
    this.logBuffer.push(entry);

    if (this.logBuffer.length >= this.config.maxBatchSize) {
      void this.flushLogs();
    }

    return eventId;
  }

  /**
   * Records a standalone error event linked to the active trace context if present.
   */
  captureError(error: unknown, options?: CaptureErrorOptions): string | undefined {
    return this.tracer.captureError(error, options);
  }

  /**
   * Returns the active trace context inside the current async execution flow.
   */
  getCurrentTraceContext(): TraceContext | undefined {
    return this.contextManager.getCurrent();
  }

  /**
   * Returns a W3C `traceparent` header for the active span, if valid.
   */
  getTraceparentHeader(): string | undefined {
    const current = this.contextManager.getCurrent();
    if (!current) return undefined;
    return formatTraceparent(current.traceId, current.spanId, current.traceFlags ?? '01');
  }

  /**
   * Injects the active W3C `traceparent` header into an outgoing header map.
   */
  injectTraceHeaders<T extends Record<string, string>>(headers: T): T {
    const traceparent = this.getTraceparentHeader();
    if (traceparent) {
      return { ...headers, traceparent };
    }
    return headers;
  }

  /**
   * Extracts a valid W3C `traceparent` context from incoming HTTP headers.
   */
  extractTraceContext(
    headers: Record<string, string | string[] | undefined> | Headers | undefined | null,
  ): TraceContext | undefined {
    if (!headers) return undefined;
    let raw: string | undefined;
    if (typeof (headers as Headers).get === 'function') {
      raw = (headers as Headers).get('traceparent') ?? undefined;
    } else {
      const record = headers as Record<string, string | string[] | undefined>;
      for (const [k, v] of Object.entries(record)) {
        if (k.toLowerCase() === 'traceparent') {
          raw = Array.isArray(v) ? v[0] : v;
          break;
        }
      }
    }
    return parseTraceparentHeader(raw);
  }

  /**
   * Runs a callback inside an explicit trace context.
   * Used internally by Express/NestJS/Fastify/Fetch integrations.
   */
  runWithContext<T>(context: TraceContext, fn: () => T): T {
    return this.contextManager.run(context, fn);
  }

  /**
   * Records a pre-computed telemetry event (used by framework middleware/interceptors).
   */
  recordEvent(params: {
    traceId?: string;
    spanId?: string;
    parentSpanId?: string | null;
    timestamp?: string;
    eventType: TelemetryEvent['eventType'];
    spanKind?: number | null;
    operationName: string;
    duration: number;
    status: TelemetryStatus;
    request?: TelemetryRequestInfo;
    response?: TelemetryResponseInfo;
    error?: unknown;
    metadata?: Record<string, unknown>;
  }): string | undefined {
    return this.tracer.recordEvent(params);
  }

  private async flushLogs(): Promise<void> {
    if (!this.config.enabled || this.logBuffer.length === 0) return;
    if (this.activeLogFlush) {
      await this.activeLogFlush;
      if (this.logBuffer.length === 0) return;
    }

    const send = async (): Promise<void> => {
      while (this.logBuffer.length > 0) {
        const batch = this.logBuffer.splice(0, this.config.maxBatchSize);
        const controller = new AbortController();
        const timeoutHandle = setTimeout(() => controller.abort(), this.config.requestTimeout);
        if (typeof timeoutHandle.unref === 'function') timeoutHandle.unref();
        try {
          await this.config.fetchImpl(this.ingestLogsUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-api-key': this.config.apiKey,
              'user-agent': 'ghost-request-node/0.1.0-beta.1',
            },
            body: JSON.stringify({ logs: batch }),
            signal: controller.signal,
          });
        } catch {
          // Never crash host application due to log delivery failure.
        } finally {
          clearTimeout(timeoutHandle);
        }
      }
    };

    this.activeLogFlush = send().finally(() => {
      this.activeLogFlush = null;
    });
    await this.activeLogFlush;
  }

  /**
   * Flushes all buffered telemetry events and structured logs immediately.
   */
  async flush(): Promise<void> {
    await Promise.all([this.transport.flush(), this.flushLogs()]);
  }

  /**
   * Stops periodic flushing and drains buffered events and logs within the timeout.
   * Safe to call multiple times (idempotent).
   */
  async shutdown(timeoutMs?: number): Promise<void> {
    await Promise.all([this.flushLogs(), this.transport.shutdown(timeoutMs)]);
  }

  /**
   * Returns transport delivery counters (queued, sent, dropped, failed).
   */
  getStats(): TransportStats {
    return this.transport.getStats();
  }

  /**
   * Exposes resolved non-secret privacy & capture settings for integrations.
   */
  getIntegrationSettings(): {
    enabled: boolean;
    captureQueryParams: boolean;
    captureRequestBody: boolean;
    captureResponseBody: boolean;
    maxBodyBytes: number;
    redactionRules: RedactionRules;
    scrubToken: string;
  } {
    return {
      enabled: this.config.enabled,
      captureQueryParams: this.config.captureQueryParams,
      captureRequestBody: this.config.captureRequestBody,
      captureResponseBody: this.config.captureResponseBody,
      maxBodyBytes: this.config.maxBodyBytes,
      redactionRules: this.redactionRules,
      scrubToken: this.config.apiKey,
    };
  }
}
