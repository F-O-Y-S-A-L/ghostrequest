export type TelemetrySchemaVersion = '1.0';

export type TelemetryEventType =
  | 'http.request'
  | 'http.client'
  | 'db.query'
  | 'cache.op'
  | 'messaging'
  | 'middleware'
  | 'error'
  | 'custom';

export type TelemetryStatus = 'ok' | 'error';

export type ResponseOutcome =
  | 'success'
  | 'client_error'
  | 'server_error'
  | 'cancelled'
  | 'unknown';

export interface TelemetryRequestInfo {
  method: string;
  route: string;
  url: string;
}

export interface TelemetryResponseInfo {
  statusCode: number;
  duration: number;
  outcome: ResponseOutcome;
}

export interface TelemetryErrorInfo {
  name: string;
  message: string;
  stackTrace?: string;
}

/**
 * Matches the Ghost Request Phase 3 ingestion contract (POST /api/v1/ingest/events).
 */
export interface TelemetryEvent {
  schemaVersion: TelemetrySchemaVersion;
  eventId: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
  timestamp: string;
  eventType: TelemetryEventType;
  serviceName: string;
  serviceNamespace?: string | null;
  serviceVersion?: string | null;
  serviceInstanceId?: string | null;
  spanKind?: number | null;
  environment: string;
  operationName: string;
  request?: TelemetryRequestInfo;
  response?: TelemetryResponseInfo;
  duration: number;
  status: TelemetryStatus;
  error?: TelemetryErrorInfo;
  metadata?: Record<string, unknown>;
}

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  traceFlags?: string;
}

export interface TraceOptions {
  eventType?: TelemetryEventType;
  spanKind?: number | null;
  metadata?: Record<string, unknown>;
  request?: TelemetryRequestInfo;
  response?: TelemetryResponseInfo;
  parentSpanId?: string | null;
  traceId?: string;
}

export interface CaptureErrorOptions {
  operationName?: string;
  eventType?: TelemetryEventType;
  metadata?: Record<string, unknown>;
  request?: TelemetryRequestInfo;
  response?: TelemetryResponseInfo;
}

export type StructuredLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  eventId: string;
  level: StructuredLogLevel;
  message: string;
  serviceName: string;
  environment: string;
  timestamp: string;
  traceId?: string | null;
  spanId?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface LogOptions {
  traceId?: string | null;
  spanId?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
  timestamp?: string;
}

export interface DbQueryOptions {
  dbSystem?: string;
  collection?: string;
  operation?: string;
  metadata?: Record<string, unknown>;
}

export interface CacheOpOptions {
  cacheSystem?: string;
  operation?: string;
  serverAddress?: string;
  metadata?: Record<string, unknown>;
}

export interface MessagingOptions {
  messagingSystem?: string;
  destination?: string;
  operation?: 'publish' | 'send' | 'receive' | 'process' | string;
  direction?: 'producer' | 'consumer';
  metadata?: Record<string, unknown>;
}

export interface HttpCallOptions {
  metadata?: Record<string, unknown>;
  extractStatusCode?: (result: unknown) => number | undefined;
}

export interface SpanHandle {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId: string | null;
  readonly operationName: string;
  setMetadata(key: string, value: unknown): void;
  addMetadata(data: Record<string, unknown>): void;
  setRequest(req: TelemetryRequestInfo): void;
  setResponse(res: TelemetryResponseInfo): void;
  recordError(error: unknown): void;
  setStatus(status: TelemetryStatus): void;
}

export interface RedactionConfig {
  /** Additional key names/substrings to redact (merged with secure defaults). */
  additionalKeys?: string[];
  /** Additional query parameter names to redact. */
  additionalQueryParams?: string[];
  /** Replacement marker string. Defaults to "[REDACTED]". */
  replacement?: string;
}

export interface GhostRequestConfig {
  apiKey: string;
  endpoint?: string;
  serviceName: string;
  serviceNamespace?: string;
  serviceVersion?: string;
  serviceInstanceId?: string;
  environment?: string;
  enabled?: boolean;
  sampleRate?: number;
  flushInterval?: number;
  maxBatchSize?: number;
  maxBufferSize?: number;
  requestTimeout?: number;
  shutdownTimeout?: number;
  maxRetries?: number;
  maxMetadataBytes?: number;
  maxStackTraceChars?: number;
  captureQueryParams?: boolean;
  captureRequestBody?: boolean;
  captureResponseBody?: boolean;
  maxBodyBytes?: number;
  redaction?: RedactionConfig;
  debug?: boolean;
  /** Optional custom fetch implementation (primarily for testing). */
  fetchImpl?: typeof fetch;
}

export interface ResolvedGhostRequestConfig {
  apiKey: string;
  ingestUrl: string;
  serviceName: string;
  serviceNamespace?: string;
  serviceVersion?: string;
  serviceInstanceId?: string;
  environment: string;
  enabled: boolean;
  sampleRate: number;
  flushInterval: number;
  maxBatchSize: number;
  maxBufferSize: number;
  requestTimeout: number;
  shutdownTimeout: number;
  maxRetries: number;
  maxMetadataBytes: number;
  maxStackTraceChars: number;
  captureQueryParams: boolean;
  captureRequestBody: boolean;
  captureResponseBody: boolean;
  maxBodyBytes: number;
  redaction: Required<RedactionConfig>;
  debug: boolean;
  fetchImpl: typeof fetch;
}

export interface TransportStats {
  queued: number;
  sent: number;
  dropped: number;
  failed: number;
}
