import { describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import {
  GhostRequest,
  GhostRequestLifecycle,
  GhostRequestNestInterceptor,
  createGhostNestMiddleware,
  ghostExpressErrorMiddleware,
  ghostExpressMiddleware,
  type ExpressLikeRequest,
  type ExpressLikeResponse,
  type TelemetryEvent,
} from '../src/index.js';

const VALID_KEY = 'gr_cafebabe_integrationsecret123';

function createMockResponse(initialStatus = 200) {
  const emitter = new EventEmitter();
  const headers: Record<string, string> = {};
  const res: ExpressLikeResponse & { emit: EventEmitter['emit'] } = {
    statusCode: initialStatus,
    headersSent: false,
    writableEnded: false,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    once(event: string, listener: (...args: unknown[]) => void) {
      return emitter.once(event, listener);
    },
    removeListener(event: string, listener: (...args: unknown[]) => void) {
      return emitter.removeListener(event, listener);
    },
    emit: (event: string, ...args: unknown[]) => emitter.emit(event, ...args),
  };
  return { res, headers };
}

function createHarness(overrides?: Partial<ConstructorParameters<typeof GhostRequest>[0]>) {
  const events: TelemetryEvent[] = [];
  const client = new GhostRequest({
    apiKey: VALID_KEY,
    serviceName: 'integration-api',
    flushInterval: 60_000,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { events: TelemetryEvent[] };
      events.push(...body.events);
      return new Response('{}', { status: 202 });
    },
    ...overrides,
  });
  return { client, events };
}

describe('Express & NestJS Integrations', () => {
  it('captures Express HTTP lifecycle, strips query params, sets trace header, and propagates context', async () => {
    const { client, events } = createHarness();
    const middleware = ghostExpressMiddleware(client, { captureHeaders: true });

    const req: ExpressLikeRequest = {
      method: 'POST',
      baseUrl: '/v1/orders',
      route: { path: '/:id' },
      originalUrl: '/v1/orders/99?token=secret123&dryRun=true',
      headers: {
        authorization: 'Bearer secret.jwt.token',
        'content-type': 'application/json',
      },
    };
    const { res, headers } = createMockResponse(201);

    await new Promise<void>((resolve) => {
      middleware(req, res, async () => {
        expect(req.ghostTraceId).toMatch(/^tr_/);
        expect(headers['x-ghost-trace-id']).toBe(req.ghostTraceId);
        await client.trace('save-order', async (span) => {
          expect(span.traceId).toBe(req.ghostTraceId);
          expect(span.parentSpanId).toBeTruthy();
        });
        res.writableEnded = true;
        res.emit('finish');
        resolve();
      });
    });

    await client.shutdown();

    const httpEvent = events.find((e) => e.eventType === 'http.request')!;
    const childEvent = events.find((e) => e.operationName === 'save-order')!;

    expect(httpEvent.operationName).toBe('POST /v1/orders/:id');
    expect(httpEvent.request?.url).toBe('/v1/orders/99');
    expect(httpEvent.response?.statusCode).toBe(201);
    expect(httpEvent.response?.outcome).toBe('success');
    expect((httpEvent.metadata?.headers as Record<string, string>).authorization).toBe(
      '[REDACTED]',
    );
    expect(childEvent.traceId).toBe(httpEvent.traceId);
    expect(childEvent.parentSpanId).toBe(httpEvent.spanId);
  });

  it('captures Express errors via ghostExpressErrorMiddleware and ignores skipped paths', async () => {
    const { client, events } = createHarness();
    const middleware = ghostExpressMiddleware(client, {
      ignore: (req) => req.url === '/health',
    });
    const errorMiddleware = ghostExpressErrorMiddleware(client);

    const healthReq: ExpressLikeRequest = { method: 'GET', url: '/health' };
    const healthRes = createMockResponse(200);
    middleware(healthReq, healthRes.res, () => {
      healthRes.res.writableEnded = true;
      healthRes.res.emit('finish');
    });

    const errReq: ExpressLikeRequest = { method: 'GET', url: '/boom' };
    const errRes = createMockResponse(500);
    const err = new Error('Unhandled route failure');
    const nextSpy = jest.fn();

    errorMiddleware(err, errReq, errRes.res, nextSpy);
    expect(nextSpy).toHaveBeenCalledWith(err);

    await client.shutdown();
    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe('error');
    expect(events[0].error?.message).toBe('Unhandled route failure');
  });

  it('supports NestJS middleware, interceptor (with lazy subscribe + pipe), and lifecycle shutdown', async () => {
    const { client, events } = createHarness();
    const nestMiddleware = createGhostNestMiddleware(client);
    const interceptor = new GhostRequestNestInterceptor(client);
    const lifecycle = new GhostRequestLifecycle(client);

    const req: ExpressLikeRequest = {
      method: 'GET',
      path: '/invoices/42',
      originalUrl: '/invoices/42?api_key=leak',
    };
    const { res } = createMockResponse(200);

    await new Promise<void>((resolve, reject) => {
      nestMiddleware.use(req, res, () => {
        const observable = interceptor.intercept(
          {
            getType: () => 'http',
            switchToHttp: () => ({
              getRequest: () => req as never,
              getResponse: () => res as never,
            }),
            getClass: () => ({ name: 'InvoicesController' }),
            getHandler: () => ({ name: 'getOne' }),
          },
          {
            handle: () => ({
              pipe: (fn: unknown) =>
                (fn as (src: unknown) => unknown)({
                  subscribe(observer: {
                    next?: (v: unknown) => void;
                    complete?: () => void;
                  }) {
                    const ctx = client.getCurrentTraceContext();
                    expect(ctx?.traceId).toBe(req.ghostTraceId);
                    observer.next?.({ id: 42 });
                    observer.complete?.();
                    return { unsubscribe() {} };
                  },
                }),
              subscribe(observer: {
                next?: (v: unknown) => void;
                complete?: () => void;
              }) {
                const ctx = client.getCurrentTraceContext();
                expect(ctx?.traceId).toBe(req.ghostTraceId);
                observer.next?.({ id: 42 });
                observer.complete?.();
                return { unsubscribe() {} };
              },
            }),
          },
        ) as {
          subscribe: (observer: {
            next?: (v: unknown) => void;
            error?: (e: unknown) => void;
            complete?: () => void;
          }) => unknown;
        };

        observable.subscribe({
          next: (val) => expect(val).toEqual({ id: 42 }),
          error: reject,
          complete: () => {
            res.writableEnded = true;
            res.emit('finish');
            resolve();
          },
        });
      });
    });

    await lifecycle.beforeApplicationShutdown();
    await lifecycle.onModuleDestroy();

    const httpEvent = events.find((e) => e.eventType === 'http.request')!;
    const interceptorEvent = events.find((e) => e.eventType === 'middleware')!;
    expect(interceptorEvent.operationName).toBe('InvoicesController.getOne');
    expect(interceptorEvent.traceId).toBe(httpEvent.traceId);
    expect(interceptorEvent.parentSpanId).toBe(httpEvent.spanId);
    expect(interceptorEvent.request?.url).toBe('/invoices/42');
  });

  it('captures errors emitted by NestJS interceptor observable', async () => {
    const { client, events } = createHarness();
    const interceptor = new GhostRequestNestInterceptor(client);
    const req: ExpressLikeRequest = { method: 'POST', path: '/payments' };
    const { res } = createMockResponse(500);
    const boom = new Error('Gateway down');

    await new Promise<void>((resolve) => {
      const obs = interceptor.intercept(
        {
          getType: () => 'http',
          switchToHttp: () => ({
            getRequest: () => req as never,
            getResponse: () => res as never,
          }),
          getClass: () => ({ name: 'PaymentsController' }),
          getHandler: () => ({ name: 'charge' }),
        },
        {
          handle: () => ({
            subscribe(observer) {
              observer.error?.(boom);
              return { unsubscribe() {} };
            },
          }),
        },
      ) as { subscribe: (o: { error?: (e: unknown) => void }) => void };

      obs.subscribe({
        error: (err) => {
          expect(err).toBe(boom);
          resolve();
        },
      });
    });

    await client.shutdown();
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe('error');
    expect(events[0].error?.message).toBe('Gateway down');
  });

  it('preserves 4xx status codes for NestJS HttpException errors instead of forcing 500', async () => {
    const { client, events } = createHarness();
    const interceptor = new GhostRequestNestInterceptor(client);
    const req: ExpressLikeRequest = { method: 'GET', path: '/users/999' };
    const { res } = createMockResponse(200);
    const notFoundErr = Object.assign(new Error('User not found'), {
      getStatus: () => 404,
    });

    await new Promise<void>((resolve) => {
      const obs = interceptor.intercept(
        {
          getType: () => 'http',
          switchToHttp: () => ({
            getRequest: () => req as never,
            getResponse: () => res as never,
          }),
          getClass: () => ({ name: 'UsersController' }),
          getHandler: () => ({ name: 'findOne' }),
        },
        {
          handle: () => ({
            subscribe(observer) {
              observer.error?.(notFoundErr);
              return { unsubscribe() {} };
            },
          }),
        },
      ) as { subscribe: (o: { error?: (e: unknown) => void }) => void };

      obs.subscribe({
        error: () => resolve(),
      });
    });

    await client.shutdown();
    expect(events).toHaveLength(1);
    expect(events[0].response?.statusCode).toBe(404);
    expect(events[0].response?.outcome).toBe('client_error');
    expect(events[0].status).toBe('ok');
  });

  it('preserves explicit status in recordEvent() even when error details are attached', async () => {
    const { client, events } = createHarness();
    client.recordEvent({
      eventType: 'http.request',
      operationName: 'GET /missing',
      duration: 12,
      status: 'ok',
      request: { method: 'GET', route: '/missing', url: '/missing' },
      response: { statusCode: 404, duration: 12, outcome: 'client_error' },
      error: new Error('Not found'),
    });

    await client.shutdown();
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe('ok');
    expect(events[0].error?.message).toBe('Not found');
    expect(events[0].response?.outcome).toBe('client_error');
  });

  it('handles 5xx and malformed getStatus() errors in NestJS interceptor and 4xx in Express error middleware', async () => {
    const { client, events } = createHarness();
    const interceptor = new GhostRequestNestInterceptor(client);
    const errorMiddleware = ghostExpressErrorMiddleware(client);

    const req: ExpressLikeRequest = { method: 'GET', path: '/items' };
    const runInterceptorError = async (err: unknown) => {
      const { res } = createMockResponse(200);
      await new Promise<void>((resolve) => {
        const obs = interceptor.intercept(
          {
            getType: () => 'http',
            switchToHttp: () => ({
              getRequest: () => req as never,
              getResponse: () => res as never,
            }),
            getClass: () => ({ name: 'ItemsController' }),
            getHandler: () => ({ name: 'list' }),
          },
          {
            handle: () => ({
              subscribe(observer) {
                observer.error?.(err);
                return { unsubscribe() {} };
              },
            }),
          },
        ) as { subscribe: (o: { error?: (e: unknown) => void }) => void };
        obs.subscribe({ error: () => resolve() });
      });
    };

    const serviceUnavailable = Object.assign(new Error('Upstream unavailable'), {
      getStatus: () => 503,
    });
    const brokenStatusErr = Object.assign(new Error('Malformed status error'), {
      getStatus: () => {
        throw new Error('broken getter');
      },
    });
    const floatStatusErr = Object.assign(new Error('Float status'), {
      getStatus: () => 404.5,
    });

    await runInterceptorError(serviceUnavailable);
    await runInterceptorError(brokenStatusErr);
    await runInterceptorError(floatStatusErr);

    const exprReq: ExpressLikeRequest = { method: 'GET', url: '/bad-input' };
    const exprRes = createMockResponse(400);
    const nextSpy = jest.fn();
    errorMiddleware(new Error('Validation failed'), exprReq, exprRes.res, nextSpy);
    expect(nextSpy).toHaveBeenCalled();

    await client.shutdown();
    expect(events).toHaveLength(4);
    expect(events[0].response?.statusCode).toBe(503);
    expect(events[0].response?.outcome).toBe('server_error');
    expect(events[0].status).toBe('error');
    expect(events[0].error?.message).toBe('Upstream unavailable');

    expect(events[1].response?.statusCode).toBe(500);
    expect(events[1].status).toBe('error');

    expect(events[2].response?.statusCode).toBe(500);
    expect(events[2].status).toBe('error');

    expect(events[3].response?.statusCode).toBe(400);
    expect(events[3].response?.outcome).toBe('client_error');
    expect(events[3].status).toBe('error');
  });
});
