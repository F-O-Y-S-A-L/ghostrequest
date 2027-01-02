import { describe, expect, it, jest } from '@jest/globals';
import {
  GhostRequest,
  formatTraceparent,
  parseTraceparentHeader,
  registerGhostFastifyHooks,
  withGhostRequestRoute,
  type FastifyLikeInstance,
  type TelemetryEvent,
} from '../src/index.js';

function createCapturingGhost(overrides: Record<string, unknown> = {}) {
  const batches: TelemetryEvent[][] = [];
  const fetchImpl = jest.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.body && typeof init.body === 'string') {
      const parsed = JSON.parse(init.body) as { events?: TelemetryEvent[] };
      if (Array.isArray(parsed.events)) {
        batches.push(parsed.events);
      }
    }
    return new Response(JSON.stringify({ accepted: true }), { status: 202 });
  }) as unknown as typeof fetch;

  const ghost = new GhostRequest({
    apiKey: 'gr_test1234_secretkeyvalue',
    serviceName: 'checkout-api',
    serviceNamespace: 'commerce',
    serviceVersion: '2.4.1',
    serviceInstanceId: 'checkout-pod-abc',
    environment: 'staging',
    endpoint: 'http://127.0.0.1:4000',
    flushInterval: 60_000,
    fetchImpl,
    ...overrides,
  });

  return { ghost, batches };
}

describe('Multi-language OTel & identity support (@ghost-request/node)', () => {
  it('emits serviceNamespace, serviceVersion, serviceInstanceId, and spanKind on spans', async () => {
    const { ghost, batches } = createCapturingGhost();

    await ghost.traceCacheOp('redis.get cart', async () => 'cached', {
      cacheSystem: 'redis',
      operation: 'GET',
      serverAddress: 'redis.internal:6379',
    });

    await ghost.traceMessaging('kafka.publish order.created', async () => undefined, {
      messagingSystem: 'kafka',
      destination: 'order.created',
      operation: 'publish',
      direction: 'producer',
    });

    await ghost.traceMessaging('kafka.consume order.created', async () => undefined, {
      messagingSystem: 'kafka',
      destination: 'order.created',
      operation: 'process',
      direction: 'consumer',
    });

    await ghost.shutdown();
    const events = batches.flat();
    expect(events).toHaveLength(3);

    const [cacheEv, prodEv, consEv] = events;
    expect(cacheEv.eventType).toBe('cache.op');
    expect(cacheEv.spanKind).toBe(3);
    expect(cacheEv.serviceNamespace).toBe('commerce');
    expect(cacheEv.serviceVersion).toBe('2.4.1');
    expect(cacheEv.serviceInstanceId).toBe('checkout-pod-abc');
    expect(cacheEv.metadata).toMatchObject({
      sdkLanguage: 'nodejs',
      cacheSystem: 'redis',
      serverAddress: 'redis.internal:6379',
    });

    expect(prodEv.eventType).toBe('messaging');
    expect(prodEv.spanKind).toBe(4);
    expect(prodEv.metadata).toMatchObject({
      messagingSystem: 'kafka',
      messagingDestination: 'order.created',
    });

    expect(consEv.eventType).toBe('messaging');
    expect(consEv.spanKind).toBe(5);
  });

  it('parses, validates, and formats W3C traceparent headers', () => {
    const valid = parseTraceparentHeader(
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    );
    expect(valid).toBeDefined();
    expect(valid?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(valid?.parentSpanId).toBe('00f067aa0ba902b7');

    // Reject invalid version ff and all-zero trace/span IDs
    expect(
      parseTraceparentHeader('ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'),
    ).toBeUndefined();
    expect(
      parseTraceparentHeader('00-00000000000000000000000000000000-00f067aa0ba902b7-01'),
    ).toBeUndefined();
    expect(
      parseTraceparentHeader('00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01'),
    ).toBeUndefined();

    // Formats both prefixed internal IDs and W3C hex IDs
    expect(formatTraceparent('tr_11223344556677889900aabb', 'sp_1122334455667788')).toBe(
      '00-0000000011223344556677889900aabb-1122334455667788-01',
    );
  });

  it('injects active traceparent header during traced execution', async () => {
    const { ghost } = createCapturingGhost();
    let injected: Record<string, string> = {};

    await ghost.trace(
      'GET /api/orders',
      async () => {
        injected = ghost.injectTraceHeaders({ 'content-type': 'application/json' });
      },
      { traceId: '4bf92f3577b34da6a3ce929d0e0e4736' },
    );

    expect(injected.traceparent).toMatch(
      /^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/,
    );
    await ghost.shutdown();
  });

  it('reads identity and sampleRate defaults from GHOST_REQUEST_* env vars', async () => {
    const prevNs = process.env.GHOST_REQUEST_SERVICE_NAMESPACE;
    const prevVer = process.env.GHOST_REQUEST_SERVICE_VERSION;
    const prevInst = process.env.GHOST_REQUEST_SERVICE_INSTANCE_ID;
    const prevEnv = process.env.GHOST_REQUEST_ENVIRONMENT;
    const prevRate = process.env.GHOST_REQUEST_SAMPLE_RATE;

    process.env.GHOST_REQUEST_SERVICE_NAMESPACE = 'billing';
    process.env.GHOST_REQUEST_SERVICE_VERSION = '3.0.0';
    process.env.GHOST_REQUEST_SERVICE_INSTANCE_ID = 'pod-99';
    process.env.GHOST_REQUEST_ENVIRONMENT = 'prod';
    process.env.GHOST_REQUEST_SAMPLE_RATE = '0';

    try {
      const { ghost, batches } = createCapturingGhost({
        serviceNamespace: undefined,
        serviceVersion: undefined,
        serviceInstanceId: undefined,
        environment: undefined,
      });
      await ghost.trace('dropped.by.sampling', async () => 'ok');
      await ghost.shutdown();
      expect(batches.flat()).toHaveLength(0);
    } finally {
      process.env.GHOST_REQUEST_SERVICE_NAMESPACE = prevNs;
      process.env.GHOST_REQUEST_SERVICE_VERSION = prevVer;
      process.env.GHOST_REQUEST_SERVICE_INSTANCE_ID = prevInst;
      process.env.GHOST_REQUEST_ENVIRONMENT = prevEnv;
      process.env.GHOST_REQUEST_SAMPLE_RATE = prevRate;
    }
  });

  it('traces Fastify requests via lifecycle hooks with incoming traceparent', async () => {
    const { ghost, batches } = createCapturingGhost();
    const hooks: Record<string, ((...args: any[]) => unknown)[]> = {};
    const fastify: FastifyLikeInstance = {
      addHook(name, hook) {
        hooks[name] = hooks[name] ?? [];
        hooks[name].push(hook);
      },
    };

    registerGhostFastifyHooks(fastify, ghost);
    const req = {
      method: 'POST',
      url: '/v1/orders?token=secret123',
      routeOptions: { url: '/v1/orders' },
      headers: {
        traceparent: '00-aaaabbbbccccddddeeeeffff00001111-2222333344445555-01',
      },
    };
    const reply = { statusCode: 201, header: jest.fn() };

    await new Promise<void>((resolve) => {
      hooks.onRequest[0](req, reply, () => resolve());
    });
    await new Promise<void>((resolve) => {
      hooks.onResponse[0](req, reply, () => resolve());
    });

    await ghost.shutdown();
    const [ev] = batches.flat();
    expect(ev.traceId).toBe('aaaabbbbccccddddeeeeffff00001111');
    expect(ev.parentSpanId).toBe('2222333344445555');
    expect(ev.spanKind).toBe(2);
    expect(ev.request?.url).not.toContain('secret123');
    expect(ev.metadata).toMatchObject({ framework: 'fastify' });
    expect(reply.header).toHaveBeenCalledWith(
      'x-ghost-trace-id',
      'aaaabbbbccccddddeeeeffff00001111',
    );
  });

  it('traces Next.js App Router / Fetch route handlers and preserves W3C traceparent', async () => {
    const { ghost, batches } = createCapturingGhost();
    const wrapped = withGhostRequestRoute(ghost, '/api/invoices/[id]', async () => {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const req = new Request('https://app.example.com/api/invoices/42?apiKey=secret', {
      method: 'GET',
      headers: {
        traceparent: '00-99998888777766665555444433332222-1111222233334444-01',
      },
    });
    const res = await wrapped(req);
    expect(res.headers.get('x-ghost-trace-id')).toBe('99998888777766665555444433332222');

    await ghost.shutdown();
    const [ev] = batches.flat();
    expect(ev.traceId).toBe('99998888777766665555444433332222');
    expect(ev.parentSpanId).toBe('1111222233334444');
    expect(ev.spanKind).toBe(2);
    expect(ev.request?.url).not.toContain('secret');
    expect(ev.metadata).toMatchObject({ framework: 'nextjs' });
  });
});
