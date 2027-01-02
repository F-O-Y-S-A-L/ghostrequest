import type { GhostRequest } from '../client.js';
import { generateId, outcomeFromStatusCode } from '../tracer.js';
import { sanitizeUrl } from '../utils/redaction.js';

export type FetchRouteHandler<TRequest extends Request = Request> = (
  request: TRequest,
  context?: any,
) => Promise<Response> | Response;

export interface FetchRouteOptions {
  /** Framework label attached to metadata (defaults to 'nextjs'). */
  framework?: string;
  /** Attach `x-ghost-trace-id` header to HTTP responses. Defaults to true. */
  setResponseTraceHeader?: boolean;
}

/**
 * Wraps a Next.js App Router or Web Fetch API route handler (`GET`, `POST`, etc.)
 * with W3C `traceparent` propagation, URL sanitization, error capture, and `http.request`
 * SERVER span recording.
 */
export function withGhostRequestRoute<TRequest extends Request = Request>(
  client: GhostRequest,
  routePattern: string,
  handler: FetchRouteHandler<TRequest>,
  options?: FetchRouteOptions,
): FetchRouteHandler<TRequest> {
  const framework = options?.framework ?? 'nextjs';
  const setHeader = options?.setResponseTraceHeader ?? true;

  return async function ghostWrappedRoute(
    request: TRequest,
    context?: any,
  ): Promise<Response> {
    const settings = client.getIntegrationSettings();
    if (!settings.enabled) {
      return handler(request, context);
    }

    const incoming = client.extractTraceContext(request.headers);
    const traceId = incoming?.traceId ?? generateId('tr', 12);
    const spanId = incoming?.spanId ?? generateId('sp', 8);
    const parentSpanId = incoming?.parentSpanId ?? null;
    const startedAtIso = new Date().toISOString();
    const startHr = process.hrtime.bigint();
    const method = (request.method || 'GET').toUpperCase();
    const route = sanitizeUrl(routePattern || '/', settings.redactionRules, {
      includeQueryParams: false,
      maxLength: 512,
    });
    const url = sanitizeUrl(request.url || route, settings.redactionRules, {
      includeQueryParams: settings.captureQueryParams,
      maxLength: 2048,
    });

    let statusCode = 200;
    let caughtError: unknown;

    return client.runWithContext({ traceId, spanId, parentSpanId }, async () => {
      try {
        const response = await handler(request, context);
        statusCode = response.status || 200;
        if (setHeader && typeof response.headers?.set === 'function') {
          try {
            response.headers.set('x-ghost-trace-id', traceId);
          } catch {
            // Immutable response headers (e.g., Response.redirect) are safe to skip.
          }
        }
        return response;
      } catch (err) {
        caughtError = err;
        statusCode = 500;
        throw err;
      } finally {
        const durationMs = Number(process.hrtime.bigint() - startHr) / 1_000_000;
        client.recordEvent({
          traceId,
          spanId,
          parentSpanId,
          timestamp: startedAtIso,
          eventType: 'http.request',
          spanKind: 2, // SERVER
          operationName: `${method} ${route}`,
          duration: durationMs,
          status: caughtError !== undefined || statusCode >= 500 ? 'error' : 'ok',
          request: { method, route, url },
          response: {
            statusCode,
            duration: durationMs,
            outcome: outcomeFromStatusCode(statusCode),
          },
          error: caughtError,
          metadata: {
            sdkLanguage: 'nodejs',
            framework,
          },
        });
      }
    });
  };
}
