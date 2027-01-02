import type { GhostRequest } from '../client.js';
import {
  ghostExpressMiddleware,
  type ExpressLikeRequest,
  type ExpressLikeResponse,
  type ExpressMiddlewareOptions,
  type ExpressNextFunction,
} from '../middleware/express.js';
import { generateId, outcomeFromStatusCode } from '../tracer.js';
import { sanitizeUrl } from '../utils/redaction.js';
import { serializeBodyPreview } from '../utils/serialization.js';

export interface NestLikeMiddleware {
  use(
    req: ExpressLikeRequest,
    res: ExpressLikeResponse,
    next: ExpressNextFunction,
  ): void;
}

export interface NestHttpArgumentsHostLike {
  getRequest<T = ExpressLikeRequest>(): T;
  getResponse<T = ExpressLikeResponse>(): T;
}

export interface NestExecutionContextLike {
  getType(): string;
  switchToHttp(): NestHttpArgumentsHostLike;
  getClass(): { name?: string };
  getHandler(): { name?: string };
}

export interface NestObservableLike<T = unknown> {
  pipe?: (...ops: unknown[]) => unknown;
  subscribe(observer: {
    next?: (value: T) => void;
    error?: (err: unknown) => void;
    complete?: () => void;
  }): unknown;
}

export interface NestCallHandlerLike<T = unknown> {
  handle(): NestObservableLike<T>;
}

export interface NestLikeInterceptor<T = unknown> {
  intercept(context: NestExecutionContextLike, next: NestCallHandlerLike<T>): unknown;
}

export interface NestInterceptorOptions {
  /** Skip tracing specific HTTP requests. */
  ignore?: (req: ExpressLikeRequest) => boolean;
}

/**
 * Creates a NestJS-compatible HTTP middleware class instance without requiring
 * `@nestjs/common` as a runtime dependency. Register inside `AppModule.configure()`.
 */
export function createGhostNestMiddleware(
  client: GhostRequest,
  options?: ExpressMiddlewareOptions,
): NestLikeMiddleware {
  const handler = ghostExpressMiddleware(client, options);
  return {
    use(req: ExpressLikeRequest, res: ExpressLikeResponse, next: ExpressNextFunction): void {
      handler(req, res, next);
    },
  };
}

/**
 * Zero-dependency NestJS interceptor that traces HTTP controller execution and
 * captures thrown controller/service errors. Works with any RxJS-like Observable
 * returned by `CallHandler.handle()`.
 *
 * NOTE: Does NOT automatically trace database queries or arbitrary internal methods;
 * use `ghost.trace(...)` for granular child spans.
 */
export class GhostRequestNestInterceptor implements NestLikeInterceptor {
  constructor(
    private readonly client: GhostRequest,
    private readonly options?: NestInterceptorOptions,
  ) {}

  intercept(context: NestExecutionContextLike, next: NestCallHandlerLike): unknown {
    const settings = this.client.getIntegrationSettings();
    if (!settings.enabled || context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<ExpressLikeRequest>();
    const res = http.getResponse<ExpressLikeResponse>();

    if (this.options?.ignore?.(req)) {
      return next.handle();
    }

    const existing = this.client.getCurrentTraceContext();
    const traceId = existing?.traceId ?? req.ghostTraceId ?? generateId('tr', 12);
    const parentSpanId = existing?.spanId ?? null;
    const spanId = generateId('sp', 8);

    const controllerName = context.getClass()?.name || 'Controller';
    const handlerName = context.getHandler()?.name || 'handler';
    const operationName = `${controllerName}.${handlerName}`;
    const method = (req.method || 'GET').toUpperCase();
    const rawRoute = req.route?.path
      ? `${req.baseUrl ?? ''}${String(req.route.path)}`
      : req.path ?? req.originalUrl?.split('?')[0] ?? '/';
    const route = sanitizeUrl(rawRoute, settings.redactionRules, {
      includeQueryParams: false,
      maxLength: 512,
    });
    const url = sanitizeUrl(
      req.originalUrl ?? req.url ?? rawRoute,
      settings.redactionRules,
      {
        includeQueryParams: settings.captureQueryParams,
        maxLength: 2048,
      },
    );

    const startedAtIso = new Date().toISOString();
    const startHr = process.hrtime.bigint();
    let settled = false;

    const isHttpErrorCode = (value: unknown): value is number =>
      typeof value === 'number' && Number.isInteger(value) && value >= 400 && value <= 599;

    const resolveErrorStatusCode = (err: unknown): number | null => {
      if (!err || typeof err !== 'object') return null;
      const errObj = err as { getStatus?: () => unknown; status?: unknown; statusCode?: unknown };
      if (typeof errObj.getStatus === 'function') {
        try {
          const s = errObj.getStatus();
          if (isHttpErrorCode(s)) return s;
        } catch {
          // Ignore malformed getStatus() implementations and fall through.
        }
      }
      if (isHttpErrorCode(errObj.status)) {
        return errObj.status;
      }
      if (isHttpErrorCode(errObj.statusCode)) {
        return errObj.statusCode;
      }
      return null;
    };

    const record = (err?: unknown, responsePayload?: unknown): void => {
      if (settled) return;
      settled = true;
      const duration = Number(process.hrtime.bigint() - startHr) / 1_000_000;
      const extractedStatus = err !== undefined ? resolveErrorStatusCode(err) : null;
      const statusCode =
        err !== undefined
          ? extractedStatus ?? (res?.statusCode && res.statusCode >= 400 ? res.statusCode : 500)
          : res?.statusCode || 200;
      const isError =
        err !== undefined
          ? extractedStatus === null || extractedStatus >= 500
          : statusCode >= 500;

      const metadata: Record<string, unknown> = {
        controller: controllerName,
        handler: handlerName,
      };
      if (settings.captureResponseBody && responsePayload !== undefined) {
        metadata.responseBody = serializeBodyPreview(
          responsePayload,
          settings.redactionRules,
          settings.maxBodyBytes,
          settings.scrubToken,
        );
      }

      this.client.recordEvent({
        traceId,
        spanId,
        parentSpanId,
        timestamp: startedAtIso,
        eventType: 'middleware',
        operationName,
        duration,
        status: isError ? 'error' : 'ok',
        request: { method, route, url },
        response: {
          statusCode,
          duration,
          outcome: outcomeFromStatusCode(statusCode),
        },
        error: isError ? err : undefined,
        metadata,
      });
    };

    const contextValue = { traceId, spanId, parentSpanId };
    const source = this.client.runWithContext(contextValue, () => next.handle());

    const wrap = (obs: NestObservableLike): NestObservableLike => {
      const wrapped: NestObservableLike = {
        subscribe: (
          observerOrNext:
            | {
                next?: (val: unknown) => void;
                error?: (err: unknown) => void;
                complete?: () => void;
              }
            | ((val: unknown) => void),
        ) => {
          const observer =
            typeof observerOrNext === 'function'
              ? { next: observerOrNext }
              : observerOrNext;
          let lastValue: unknown;
          return this.client.runWithContext(contextValue, () =>
            obs.subscribe({
              next: (value) => {
                lastValue = value;
                observer.next?.(value);
              },
              error: (err) => {
                record(err);
                observer.error?.(err);
              },
              complete: () => {
                record(undefined, lastValue);
                observer.complete?.();
              },
            }),
          );
        },
      };

      if (typeof obs.pipe === 'function') {
        wrapped.pipe = (...ops: unknown[]) => {
          const piped = obs.pipe!(...ops) as NestObservableLike;
          return piped && typeof piped.subscribe === 'function' ? wrap(piped) : piped;
        };
      }

      return wrapped;
    };

    // Return a thin Observable wrapper so we stay 100% RxJS-free
    return wrap(source);
  }
}

/**
 * Helper implementing NestJS shutdown lifecycle hooks (`onModuleDestroy` and
 * `beforeApplicationShutdown`) so buffered telemetry drains cleanly on shutdown.
 */
export class GhostRequestLifecycle {
  constructor(private readonly client: GhostRequest) {}

  async onModuleDestroy(): Promise<void> {
    await this.client.shutdown();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.client.shutdown();
  }
}
