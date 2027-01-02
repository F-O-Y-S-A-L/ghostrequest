import type { GhostRequest } from '../client.js';
import { generateId, outcomeFromStatusCode } from '../tracer.js';
import { redactHeaders, sanitizeUrl } from '../utils/redaction.js';

export interface FastifyLikeRequest {
  method?: string;
  url?: string;
  routeOptions?: { url?: string };
  routerPath?: string;
  headers?: Record<string, string | string[] | undefined>;
  __ghostStartHr?: bigint;
  __ghostStartIso?: string;
  __ghostTraceId?: string;
  __ghostSpanId?: string;
  __ghostParentSpanId?: string | null;
  __ghostError?: unknown;
}

export interface FastifyLikeReply {
  statusCode: number;
  header?: (name: string, value: string) => unknown;
}

export interface FastifyLikeInstance {
  addHook: (
    name: 'onRequest' | 'onResponse' | 'onError',
    hook: (...args: any[]) => unknown,
  ) => unknown;
}

export interface FastifyHookOptions {
  /** Skip tracing for specific requests (e.g., health checks). */
  ignore?: (req: FastifyLikeRequest) => boolean;
  /** Attach `x-ghost-trace-id` header to HTTP responses. Defaults to true. */
  setResponseTraceHeader?: boolean;
  /** Capture sanitized request headers in metadata. Defaults to false. */
  captureHeaders?: boolean;
}

/**
 * Registers zero-dependency Fastify lifecycle hooks (`onRequest`, `onResponse`, `onError`)
 * with W3C `traceparent` extraction and sensitive data redaction.
 */
export function registerGhostFastifyHooks(
  fastify: FastifyLikeInstance,
  client: GhostRequest,
  options?: FastifyHookOptions,
): void {
  const setHeader = options?.setResponseTraceHeader ?? true;
  const captureHeaders = options?.captureHeaders ?? false;

  fastify.addHook(
    'onRequest',
    (req: FastifyLikeRequest, reply: FastifyLikeReply, done: () => void) => {
      const settings = client.getIntegrationSettings();
      if (!settings.enabled || options?.ignore?.(req)) {
        done();
        return;
      }

      const incoming = client.extractTraceContext(req.headers);
      const traceId = incoming?.traceId ?? generateId('tr', 12);
      const spanId = incoming?.spanId ?? generateId('sp', 8);
      const parentSpanId = incoming?.parentSpanId ?? null;

      req.__ghostStartHr = process.hrtime.bigint();
      req.__ghostStartIso = new Date().toISOString();
      req.__ghostTraceId = traceId;
      req.__ghostSpanId = spanId;
      req.__ghostParentSpanId = parentSpanId;

      if (setHeader && typeof reply.header === 'function') {
        reply.header('x-ghost-trace-id', traceId);
      }

      client.runWithContext({ traceId, spanId, parentSpanId }, () => done());
    },
  );

  fastify.addHook(
    'onError',
    (
      req: FastifyLikeRequest,
      _reply: FastifyLikeReply,
      error: unknown,
      done: () => void,
    ) => {
      req.__ghostError = error;
      done();
    },
  );

  fastify.addHook(
    'onResponse',
    (req: FastifyLikeRequest, reply: FastifyLikeReply, done: () => void) => {
      const settings = client.getIntegrationSettings();
      if (!settings.enabled || !req.__ghostTraceId || !req.__ghostSpanId) {
        done();
        return;
      }

      const durationMs =
        req.__ghostStartHr !== undefined
          ? Number(process.hrtime.bigint() - req.__ghostStartHr) / 1_000_000
          : 0;
      const method = (req.method || 'GET').toUpperCase();
      const rawRoute =
        req.routeOptions?.url ??
        req.routerPath ??
        (req.url ? req.url.split('?')[0] : '/');
      const route = sanitizeUrl(rawRoute || '/', settings.redactionRules, {
        includeQueryParams: false,
        maxLength: 512,
      });
      const url = sanitizeUrl(req.url ?? route, settings.redactionRules, {
        includeQueryParams: settings.captureQueryParams,
        maxLength: 2048,
      });
      const statusCode = reply.statusCode || 200;
      const isError = statusCode >= 500 || req.__ghostError !== undefined;
      const metadata: Record<string, unknown> = {
        sdkLanguage: 'nodejs',
        framework: 'fastify',
      };
      if (captureHeaders && req.headers) {
        metadata.headers = redactHeaders(req.headers, settings.redactionRules);
      }

      client.recordEvent({
        traceId: req.__ghostTraceId,
        spanId: req.__ghostSpanId,
        parentSpanId: req.__ghostParentSpanId ?? null,
        timestamp: req.__ghostStartIso ?? new Date().toISOString(),
        eventType: 'http.request',
        spanKind: 2, // SERVER
        operationName: `${method} ${route}`,
        duration: durationMs,
        status: isError ? 'error' : 'ok',
        request: { method, route, url },
        response: {
          statusCode,
          duration: durationMs,
          outcome: outcomeFromStatusCode(statusCode),
        },
        error: req.__ghostError,
        metadata,
      });

      done();
    },
  );
}
