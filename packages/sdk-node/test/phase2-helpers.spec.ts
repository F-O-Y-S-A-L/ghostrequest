import { describe, expect, it } from '@jest/globals';
import {
  GhostRequest,
  resolveIngestLogsUrl,
  type StructuredLogEntry,
  type TelemetryEvent,
} from '../src/index.js';

const VALID_KEY = 'gr_a1b2c3d4_testsecretvalue1234567890';

function createDualCapturingFetch() {
  const eventBatches: Array<{ url: string; events: TelemetryEvent[] }> = [];
  const logBatches: Array<{ url: string; logs: StructuredLogEntry[] }> = [];

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      events?: TelemetryEvent[];
      logs?: StructuredLogEntry[];
    };
    if (url.endsWith('/ingest/logs')) {
      logBatches.push({ url, logs: body.logs ?? [] });
      return new Response(
        JSON.stringify({ data: { accepted: body.logs?.length ?? 0, duplicates: 0, rejected: 0 } }),
        { status: 202, headers: { 'content-type': 'application/json' } },
      );
    }
    eventBatches.push({ url, events: body.events ?? [] });
    return new Response(
      JSON.stringify({ data: { accepted: body.events?.length ?? 0, duplicates: 0, rejected: 0 } }),
      { status: 202, headers: { 'content-type': 'application/json' } },
    );
  };

  return { eventBatches, logBatches, fetchImpl };
}

describe('GhostRequest SDK Phase 2 Helpers', () => {
  it('normalizes log ingestion URLs across localhost, production, trailing slashes, and duplicate prefixes', () => {
    expect(resolveIngestLogsUrl('http://localhost:4000/')).toBe(
      'http://localhost:4000/api/v1/ingest/logs',
    );
    expect(resolveIngestLogsUrl('https://ghostrequest-backend.vercel.app/api/v1/')).toBe(
      'https://ghostrequest-backend.vercel.app/api/v1/ingest/logs',
    );
    expect(
      resolveIngestLogsUrl(
        'https://ghostrequest-backend.vercel.app/api/v1/api/v1/ingest/events/',
      ),
    ).toBe('https://ghostrequest-backend.vercel.app/api/v1/ingest/logs');
    expect(
      resolveIngestLogsUrl('https://ghostrequest-backend.vercel.app/api/v1/ingest/logs/'),
    ).toBe('https://ghostrequest-backend.vercel.app/api/v1/ingest/logs');
  });

  it('correlates ghost.log() with active trace context, redacts secrets, and flushes to /api/v1/ingest/logs', async () => {
    const { logBatches, fetchImpl } = createDualCapturingFetch();
    const ghost = new GhostRequest({
      apiKey: VALID_KEY,
      endpoint: 'https://ghostrequest-backend.vercel.app',
      serviceName: 'orders-api',
      environment: 'production',
      flushInterval: 60_000,
      fetchImpl,
    });

    await ghost.trace('process-order', async (span) => {
      ghost.log(
        'error',
        `Failed with ${VALID_KEY} and mongodb+srv://u:superpass@cluster.net/db`,
        {
          requestId: 'req_123',
          metadata: {
            token: 'secret-tok',
            orderId: 'ord_7',
          },
        },
      );
      expect(span.traceId).toMatch(/^tr_/);
    });

    await ghost.shutdown();

    expect(logBatches).toHaveLength(1);
    expect(logBatches[0].url).toBe('https://ghostrequest-backend.vercel.app/api/v1/ingest/logs');
    const entry = logBatches[0].logs[0];
    expect(entry.level).toBe('error');
    expect(entry.traceId).toMatch(/^tr_/);
    expect(entry.spanId).toMatch(/^sp_/);
    expect(entry.requestId).toBe('req_123');
    expect(entry.message).not.toContain(VALID_KEY);
    expect(entry.message).not.toContain('superpass');
    expect(entry.message).toContain('[REDACTED]');
    expect(entry.metadata?.token).toBe('[REDACTED]');
    expect(entry.metadata?.orderId).toBe('ord_7');
  });

  it('emits scrubbed db.query spans via ghost.traceDbQuery()', async () => {
    const { eventBatches, fetchImpl } = createDualCapturingFetch();
    const ghost = new GhostRequest({
      apiKey: VALID_KEY,
      serviceName: 'users-api',
      flushInterval: 60_000,
      fetchImpl,
    });

    const result = await ghost.traceDbQuery(
      `SELECT * FROM users WHERE email = 'alice@example.com' AND id = 987654`,
      async () => [{ id: 1 }],
      { dbSystem: 'postgres', collection: 'users', operation: 'SELECT' },
    );

    expect(result).toEqual([{ id: 1 }]);
    await ghost.shutdown();

    const span = eventBatches[0].events[0];
    expect(span.schemaVersion).toBe('1.0');
    expect(span.eventType).toBe('db.query');
    expect(span.operationName).not.toContain('alice@example.com');
    expect(span.operationName).not.toContain('987654');
    expect(span.metadata?.dbSystem).toBe('postgres');
    expect(span.metadata?.collection).toBe('users');
  });

  it('emits correlated http.client spans and detects HTTP errors, timeouts, and connection failures', async () => {
    const { eventBatches, fetchImpl } = createDualCapturingFetch();
    const ghost = new GhostRequest({
      apiKey: VALID_KEY,
      serviceName: 'checkout-api',
      flushInterval: 60_000,
      fetchImpl,
    });

    await ghost.trace('checkout', async (parent) => {
      await ghost.traceHttpCall(
        'post',
        'https://user:secret@api.stripe.com/v1/charges?apiKey=sk_test_123',
        async () => ({ status: 502 }),
      );

      await expect(
        ghost.traceHttpCall('get', 'https://slow.partner.io/status', async () => {
          const err = new Error('Request timed out');
          err.name = 'AbortError';
          throw err;
        }),
      ).rejects.toThrow('Request timed out');

      await expect(
        ghost.traceHttpCall('get', 'https://down.partner.io/ping', async () => {
          const err = Object.assign(new Error('connect ECONNREFUSED'), {
            code: 'ECONNREFUSED',
          });
          throw err;
        }),
      ).rejects.toThrow('ECONNREFUSED');

      expect(parent.traceId).toMatch(/^tr_/);
    });

    await ghost.shutdown();

    const allEvents = eventBatches.flatMap((b) => b.events);
    const parent = allEvents.find((e) => e.operationName === 'checkout')!;
    const stripe = allEvents.find((e) => e.operationName === 'POST api.stripe.com')!;
    const slow = allEvents.find((e) => e.operationName === 'GET slow.partner.io')!;
    const down = allEvents.find((e) => e.operationName === 'GET down.partner.io')!;

    expect(stripe.eventType).toBe('http.client');
    expect(stripe.traceId).toBe(parent.traceId);
    expect(stripe.parentSpanId).toBe(parent.spanId);
    expect(stripe.status).toBe('error');
    expect(stripe.response?.statusCode).toBe(502);
    expect(stripe.request?.url).not.toContain('secret');
    expect(stripe.request?.url).not.toContain('sk_test_123');

    expect(slow.metadata?.timeout).toBe(true);
    expect(slow.response?.outcome).toBe('cancelled');
    expect(down.metadata?.connectionFailure).toBe(true);
    expect(down.metadata?.errorCode).toBe('ECONNREFUSED');
  });
});
