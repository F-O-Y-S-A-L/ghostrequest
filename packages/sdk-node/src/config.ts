import type { GhostRequestConfig, ResolvedGhostRequestConfig } from './types.js';
import { validateConfig } from './utils/validation.js';

export const DEFAULT_ENDPOINT = 'https://ghostrequest-backend.vercel.app';
export const INGEST_PATH = '/api/v1/ingest/events';
export const INGEST_LOGS_PATH = '/api/v1/ingest/logs';

export function resolveIngestUrl(endpoint: string): string {
  const trimmed = endpoint
    .trim()
    .replace(/\/+$/, '')
    .replace(/(\/api\/v1)+(?=\/|$)/gi, '/api/v1')
    .replace(/(\/ingest\/events)+$/i, '/ingest/events');

  if (trimmed.toLowerCase().endsWith(INGEST_PATH)) {
    return trimmed;
  }
  if (trimmed.toLowerCase().endsWith('/api/v1')) {
    return `${trimmed}/ingest/events`;
  }
  return `${trimmed}${INGEST_PATH}`;
}

export function resolveIngestLogsUrl(endpoint: string): string {
  const normalized = endpoint
    .trim()
    .replace(/\/+$/, '')
    .replace(/(\/api\/v1)+(?=\/|$)/gi, '/api/v1')
    .replace(/(\/ingest\/logs)+$/i, '/ingest/logs');

  if (normalized.toLowerCase().endsWith(INGEST_LOGS_PATH)) {
    return normalized;
  }
  const eventsUrl = resolveIngestUrl(normalized);
  if (eventsUrl.toLowerCase().endsWith('/ingest/events')) {
    return `${eventsUrl.slice(0, -'/ingest/events'.length)}/ingest/logs`;
  }
  return `${normalized}${INGEST_LOGS_PATH}`;
}

function parseEnvSampleRate(raw: string | undefined): number | undefined {
  if (!raw || raw.trim().length === 0) return undefined;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

function optionalTrim(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveConfig(input: GhostRequestConfig): ResolvedGhostRequestConfig {
  const envEndpoint = optionalTrim(process.env.GHOST_REQUEST_ENDPOINT);
  const envSampleRate = parseEnvSampleRate(process.env.GHOST_REQUEST_SAMPLE_RATE);
  const resolvedInput: GhostRequestConfig = {
    ...input,
    ...(input.endpoint === undefined && envEndpoint ? { endpoint: envEndpoint } : {}),
    ...(input.sampleRate === undefined && envSampleRate !== undefined
      ? { sampleRate: envSampleRate }
      : {}),
  };
  validateConfig(resolvedInput);

  const endpoint = resolvedInput.endpoint ?? DEFAULT_ENDPOINT;
  const fetchFn = resolvedInput.fetchImpl ?? globalThis.fetch;
  const serviceNamespace =
    optionalTrim(input.serviceNamespace) ??
    optionalTrim(process.env.GHOST_REQUEST_SERVICE_NAMESPACE);
  const serviceVersion =
    optionalTrim(input.serviceVersion) ??
    optionalTrim(process.env.GHOST_REQUEST_SERVICE_VERSION);
  const serviceInstanceId =
    optionalTrim(input.serviceInstanceId) ??
    optionalTrim(process.env.GHOST_REQUEST_SERVICE_INSTANCE_ID);

  return {
    apiKey: input.apiKey.trim(),
    ingestUrl: resolveIngestUrl(endpoint),
    serviceName: input.serviceName.trim(),
    ...(serviceNamespace ? { serviceNamespace: serviceNamespace.slice(0, 120) } : {}),
    ...(serviceVersion ? { serviceVersion: serviceVersion.slice(0, 64) } : {}),
    ...(serviceInstanceId ? { serviceInstanceId: serviceInstanceId.slice(0, 160) } : {}),
    environment: (
      optionalTrim(input.environment) ??
      optionalTrim(process.env.GHOST_REQUEST_ENVIRONMENT) ??
      optionalTrim(process.env.NODE_ENV) ??
      'development'
    ).toLowerCase(),
    enabled: input.enabled ?? true,
    sampleRate: resolvedInput.sampleRate ?? 1,
    flushInterval: input.flushInterval ?? 5000,
    maxBatchSize: input.maxBatchSize ?? 50,
    maxBufferSize: input.maxBufferSize ?? 1000,
    requestTimeout: input.requestTimeout ?? 5000,
    shutdownTimeout: input.shutdownTimeout ?? 5000,
    maxRetries: input.maxRetries ?? 3,
    maxMetadataBytes: input.maxMetadataBytes ?? 16384,
    maxStackTraceChars: input.maxStackTraceChars ?? 4096,
    captureQueryParams: input.captureQueryParams ?? false,
    captureRequestBody: input.captureRequestBody ?? false,
    captureResponseBody: input.captureResponseBody ?? false,
    maxBodyBytes: input.maxBodyBytes ?? 2048,
    redaction: {
      additionalKeys: (input.redaction?.additionalKeys ?? []).map((k) =>
        k.toLowerCase().trim(),
      ),
      additionalQueryParams: (input.redaction?.additionalQueryParams ?? []).map((k) =>
        k.toLowerCase().trim(),
      ),
      replacement: input.redaction?.replacement ?? '[REDACTED]',
    },
    debug: input.debug ?? false,
    fetchImpl: fetchFn,
  };
}
