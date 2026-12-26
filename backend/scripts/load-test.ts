/**
 * Real load & index-explain benchmark for Ghost Request (single-instance NestJS + MongoDB 7).
 * Uses mongodb-memory-server so no external database is mutated or required.
 *
 * Run via:
 *   npm --prefix backend exec -- ts-node --transpile-only scripts/load-test.ts
 */
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import express from 'express';
import type { Connection } from 'mongoose';
import { Types } from 'mongoose';
import { AppModule } from '../src/app.module.js';
import {
  createTestMongoServer,
  stopTestMongoServer,
} from '../test/helpers/mongo-memory.js';

interface ExplainStage {
  stage?: string;
  indexName?: string;
  inputStage?: ExplainStage;
}

interface ExplainResult {
  queryPlanner?: { winningPlan?: ExplainStage };
  executionStats?: { totalDocsExamined?: number; totalKeysExamined?: number };
}

interface LatencyStats {
  count: number;
  errors: number;
  throughputRps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

function summarize(latencies: number[], errors: number, elapsedMs: number): LatencyStats {
  const sorted = [...latencies].sort((a, b) => a - b);
  const pick = (p: number) =>
    sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  return {
    count: sorted.length,
    errors,
    throughputRps: Number(((sorted.length / Math.max(elapsedMs, 1)) * 1000).toFixed(1)),
    p50Ms: Number(pick(0.5).toFixed(2)),
    p95Ms: Number(pick(0.95).toFixed(2)),
    p99Ms: Number(pick(0.99).toFixed(2)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
  };
}

function buildEventBatch(batchIndex: number, size: number) {
  const baseTs = Date.now() - 60_000 + batchIndex * 100;
  return Array.from({ length: size }, (_, i) => {
    const seq = batchIndex * size + i;
    const isError = seq % 10 === 0;
    return {
      schemaVersion: '1.0',
      eventId: `evt_lt_${seq}`,
      traceId: `tr_lt_${seq}`,
      spanId: `sp_lt_${seq}`,
      parentSpanId: null,
      timestamp: new Date(baseTs + i).toISOString(),
      eventType: 'http.request',
      serviceName: seq % 2 === 0 ? 'orders-api' : 'billing-api',
      environment: 'production',
      operationName: isError ? 'POST /v1/checkout' : 'GET /v1/orders',
      request: {
        method: isError ? 'POST' : 'GET',
        route: isError ? '/v1/checkout' : '/v1/orders',
        url: isError ? '/v1/checkout' : '/v1/orders',
      },
      response: {
        statusCode: isError ? 500 : 200,
        duration: 20 + (seq % 400),
        outcome: isError ? 'server_error' : 'success',
      },
      duration: 20 + (seq % 400),
      status: isError ? 'error' : 'ok',
      ...(isError
        ? {
            error: {
              name: 'LoadTestTimeoutError',
              message: `Upstream timeout for order ord_${seq}`,
              stackTrace: 'LoadTestTimeoutError: timeout\n  at charge (/app/src/charge.ts:12:4)',
            },
          }
        : {}),
    };
  });
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        await worker(items[idx]);
      }
    }),
  );
}

async function main() {
  const mongod = await createTestMongoServer();
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = mongod.getUri('ghost_request_loadtest');
  process.env.JWT_ACCESS_SECRET = 'loadtest_access_secret_min_32_chars_0001';
  process.env.JWT_REFRESH_SECRET = 'loadtest_refresh_secret_min_32_chars_0002';
  process.env.INGEST_THROTTLE_LIMIT = '10000';
  process.env.INGEST_EVENTS_PER_WINDOW = '500000';
  process.env.THROTTLE_LIMIT = '10000';
  process.env.AUTH_THROTTLE_LIMIT = '1000';
  process.env.SWAGGER_ENABLED = 'false';
  process.env.ALERT_EVALUATOR_ENABLED = 'false';
  process.env.RETENTION_CLEANUP_ENABLED = 'false';

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication({ bodyParser: false });
  app.use(express.json({ limit: 512 * 1024 }));
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1', {
    exclude: ['health', 'health/live', 'health/ready'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  await app.init();
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const conn = moduleRef.get<Connection>(getConnectionToken());

  try {
    // Seed user, project, and API key
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Load Tester',
        email: 'loadtest@example.com',
        password: 'StrongPassword123!',
      }),
    });
    const regBody = (await regRes.json()) as { data: { accessToken: string } };
    const token = regBody.data.accessToken;

    const projRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name: 'Load Test Project' }),
    });
    const projBody = (await projRes.json()) as { data: { id: string } };
    const projectId = projBody.data.id;

    const keyRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/api-keys`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name: 'Load Test Key' }),
    });
    const keyBody = (await keyRes.json()) as { data: { secretKey: string } };
    const apiKey = keyBody.data.secretKey;

    // 1. Batch ingestion load (25 batches x 20 events = 500 events, concurrency 5)
    const batches = Array.from({ length: 25 }, (_, i) => buildEventBatch(i, 20));
    const ingestLatencies: number[] = [];
    let ingestErrors = 0;
    const tIngestStart = performance.now();

    await runPool(batches, 5, async (events) => {
      const t0 = performance.now();
      const res = await fetch(`${baseUrl}/api/v1/ingest/events`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({ events }),
      });
      ingestLatencies.push(performance.now() - t0);
      if (res.status !== 202) ingestErrors += 1;
    });
    const ingestElapsed = performance.now() - tIngestStart;

    // 2. Trace query load (40 requests, concurrency 5)
    const traceLatencies: number[] = [];
    let traceErrors = 0;
    const tTraceStart = performance.now();
    await runPool(Array.from({ length: 40 }, (_, i) => i), 5, async () => {
      const t0 = performance.now();
      const res = await fetch(
        `${baseUrl}/api/v1/traces?projectId=${projectId}&limit=20&sortBy=startedAt&sortOrder=desc`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      traceLatencies.push(performance.now() - t0);
      if (!res.ok) traceErrors += 1;
    });
    const traceElapsed = performance.now() - tTraceStart;

    // 3. Error group query load (30 requests, concurrency 5)
    const errorLatencies: number[] = [];
    let errorQueryErrors = 0;
    const tErrorStart = performance.now();
    await runPool(Array.from({ length: 30 }, (_, i) => i), 5, async () => {
      const t0 = performance.now();
      const res = await fetch(`${baseUrl}/api/v1/errors?projectId=${projectId}&status=open`, {
        headers: { authorization: `Bearer ${token}` },
      });
      errorLatencies.push(performance.now() - t0);
      if (!res.ok) errorQueryErrors += 1;
    });
    const errorElapsed = performance.now() - tErrorStart;

    // 4. Analytics $percentile query load (20 requests, concurrency 4)
    const analyticsLatencies: number[] = [];
    let analyticsErrors = 0;
    const tAnalyticsStart = performance.now();
    await runPool(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
      const t0 = performance.now();
      const res = await fetch(`${baseUrl}/api/v1/analytics/overview?projectId=${projectId}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      analyticsLatencies.push(performance.now() - t0);
      if (!res.ok) analyticsErrors += 1;
    });
    const analyticsElapsed = performance.now() - tAnalyticsStart;

    // 5. Inspect MongoDB query execution plans
    const pid = new Types.ObjectId(projectId);
    const traceExplain = (await conn.db!
      .collection('traces')
      .find({ projectId: pid, status: 'error' })
      .sort({ startedAt: -1 })
      .limit(20)
      .explain('executionStats')) as ExplainResult;

    const spanExplain = (await conn.db!
      .collection('spans')
      .find({ projectId: pid, traceId: 'tr_lt_0' })
      .sort({ startedAt: 1 })
      .explain('executionStats')) as ExplainResult;

    const extractStage = (plan?: ExplainStage): string => {
      if (!plan) return 'UNKNOWN';
      if (plan.indexName) return `${plan.stage}(${plan.indexName})`;
      if (plan.inputStage) return `${plan.stage} -> ${extractStage(plan.inputStage)}`;
      return String(plan.stage ?? 'UNKNOWN');
    };

    const mem = process.memoryUsage();
    const report = {
      environment: {
        node: process.version,
        mongo: 'mongodb-memory-server (MongoDB 7)',
        totalIngestedEvents: 500,
      },
      results: {
        ingestBatches20Events: summarize(ingestLatencies, ingestErrors, ingestElapsed),
        traceListQueries: summarize(traceLatencies, traceErrors, traceElapsed),
        errorListQueries: summarize(errorLatencies, errorQueryErrors, errorElapsed),
        analyticsOverviewQueries: summarize(
          analyticsLatencies,
          analyticsErrors,
          analyticsElapsed,
        ),
      },
      explainPlans: {
        tracesByProjectStatusStartedAt: {
          stage: extractStage(traceExplain?.queryPlanner?.winningPlan),
          totalDocsExamined: traceExplain?.executionStats?.totalDocsExamined,
          totalKeysExamined: traceExplain?.executionStats?.totalKeysExamined,
        },
        spansByProjectTraceId: {
          stage: extractStage(spanExplain?.queryPlanner?.winningPlan),
          totalDocsExamined: spanExplain?.executionStats?.totalDocsExamined,
          totalKeysExamined: spanExplain?.executionStats?.totalKeysExamined,
        },
      },
      memoryMb: {
        rss: Number((mem.rss / 1024 / 1024).toFixed(1)),
        heapUsed: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
      },
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await app.close();
    await stopTestMongoServer(mongod);
  }
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
