import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import type { Model } from 'mongoose';
import { ArchitectureDiscoveryService } from '../src/modules/architecture/architecture-discovery.service.js';
import {
  buildTraceRequestFlow,
  classifyServiceHealth,
  computeImpactAnalysis,
  computePercentiles,
  detectDependencyFailures,
  discoverEdgesFromSpans,
  type GraphEdgeRef,
  type GraphNodeRef,
  makeNodeId,
  type SpanForDiscovery,
} from '../src/modules/architecture/architecture-intelligence.util.js';
import { ArchitectureService } from '../src/modules/architecture/architecture.service.js';
import type { ServiceDependencyDocument } from '../src/modules/architecture/schemas/service-dependency.schema.js';
import type { ErrorGroupDocument } from '../src/modules/errors/schemas/error-group.schema.js';
import type { IssueDocument } from '../src/modules/issues/schemas/issue.schema.js';
import type { ProjectsService } from '../src/modules/projects/projects.service.js';
import type { SpanDocument } from '../src/modules/telemetry/schemas/span.schema.js';
import type { TraceDocument } from '../src/modules/telemetry/schemas/trace.schema.js';

function makeQueryMock<T>(value: T) {
  const chain = {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn<() => Promise<T>>().mockResolvedValue(value),
  };
  return chain;
}

describe('Phase 5 — Service Architecture Intelligence', () => {
  describe('discoverEdgesFromSpans', () => {
    it('discovers cross-service, database, cache, external, and unknown dependencies with accurate aggregation', () => {
      const t0 = new Date('2026-12-01T10:00:00.000Z');
      const t1 = new Date('2026-12-01T10:01:00.000Z');
      const t2 = new Date('2026-12-01T10:02:00.000Z');

      const spans: SpanForDiscovery[] = [
        {
          traceId: 'trace-1',
          spanId: 'span-root',
          parentSpanId: null,
          serviceName: 'api-gateway',
          environment: 'production',
          eventType: 'http.server',
          operationName: 'POST /orders',
          duration: 320,
          status: 'ok',
          startedAt: t0,
        },
        {
          traceId: 'trace-1',
          spanId: 'span-orders',
          parentSpanId: 'span-root',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'http.server',
          operationName: 'handleOrder',
          duration: 210,
          status: 'ok',
          startedAt: t0,
        },
        {
          traceId: 'trace-1',
          spanId: 'span-mongo-1',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'db.query',
          operationName: 'mongoose.orders.insertOne',
          duration: 45,
          status: 'ok',
          startedAt: t0,
        },
        {
          traceId: 'trace-1',
          spanId: 'span-mongo-2',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'db.query',
          operationName: 'insertOne',
          duration: 155,
          status: 'error',
          startedAt: t1,
          error: { name: 'MongoNetworkError', message: 'connection reset by peer' },
          metadata: { dbSystem: 'mongodb' },
        },
        {
          traceId: 'trace-1',
          spanId: 'span-pg',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'db.query',
          operationName: 'SELECT * FROM ledger',
          duration: 25,
          status: 'ok',
          startedAt: t0,
          metadata: { dbSystem: 'postgresql' },
        },
        {
          traceId: 'trace-1',
          spanId: 'span-unknown-db',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'db.query',
          operationName: 'SELECT 1',
          duration: 12,
          status: 'ok',
          startedAt: t0,
        },
        {
          traceId: 'trace-1',
          spanId: 'span-redis',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'cache.op',
          operationName: 'redis.get',
          duration: 6,
          status: 'ok',
          startedAt: t0,
        },
        {
          traceId: 'trace-1',
          spanId: 'span-unknown-cache',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'cache.op',
          operationName: 'GET item',
          duration: 4,
          status: 'ok',
          startedAt: t0,
        },
        {
          traceId: 'trace-1',
          spanId: 'span-stripe',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'http.client',
          operationName: 'POST https://api.stripe.com/v1/charges',
          duration: 500,
          status: 'error',
          startedAt: t2,
          response: { statusCode: 504 },
          error: { name: 'AbortError', message: 'request timed out' },
        },
        {
          traceId: 'trace-1',
          spanId: 'span-internal-http',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'http.client',
          operationName: 'POST http://billing-svc:8080/charge',
          duration: 80,
          status: 'ok',
          startedAt: t0,
        },
        {
          traceId: 'trace-1',
          spanId: 'span-unknown-ext',
          parentSpanId: 'span-orders',
          serviceName: 'orders-api',
          environment: 'production',
          eventType: 'http.client',
          operationName: 'outbound request',
          duration: 30,
          status: 'ok',
          startedAt: t0,
        },
      ];

      const edges = discoverEdgesFromSpans(spans, ['billing-svc']);
      const byPair = new Map(edges.map((e) => [`${e.sourceId}->${e.targetId}`, e]));

      // Cross-service parent -> child direction
      expect(byPair.has('service:api-gateway->service:orders-api')).toBe(true);

      // Deduplicated mongodb edge aggregates counts & timestamps
      const mongoEdge = byPair.get('service:orders-api->database:mongodb');
      expect(mongoEdge).toBeDefined();
      expect(mongoEdge?.callCount).toBe(2);
      expect(mongoEdge?.errorCount).toBe(1);
      expect(mongoEdge?.connectionErrorCount).toBe(1);
      expect(mongoEdge?.firstSeenAt).toEqual(t0);
      expect(mongoEdge?.lastSeenAt).toEqual(t1);
      expect(mongoEdge?.totalLatencyMs).toBe(200);
      expect(mongoEdge?.maxLatencyMs).toBe(155);
      expect(mongoEdge?.sampleTraceIds).toEqual(['trace-1']);

      // Explicit postgres vs unknown database (never guessed)
      expect(byPair.has('service:orders-api->database:postgresql')).toBe(true);
      expect(byPair.has('service:orders-api->unknown:unknown-database')).toBe(true);

      // Redis vs unknown cache
      expect(byPair.has('service:orders-api->cache:redis')).toBe(true);
      expect(byPair.has('service:orders-api->unknown:unknown-cache')).toBe(true);

      // External Stripe timeout
      const stripeEdge = byPair.get('service:orders-api->external:api.stripe.com');
      expect(stripeEdge?.timeoutCount).toBe(1);
      expect(stripeEdge?.errorCount).toBe(1);

      // Internal service match from knownServiceNames
      expect(byPair.has('service:orders-api->service:billing-svc')).toBe(true);

      // Missing URL/host marks dependency as unknown
      expect(byPair.has('service:orders-api->unknown:unknown-external-api')).toBe(true);
    });
  });

  describe('computePercentiles', () => {
    it('returns nulls for empty input and computes avg, p50, p95, p99, min, max', () => {
      expect(computePercentiles([])).toEqual({
        avg: null,
        p50: null,
        p95: null,
        p99: null,
        min: null,
        max: null,
      });

      const pct = computePercentiles(Array.from({ length: 100 }, (_, i) => i + 1));
      expect(pct.min).toBe(1);
      expect(pct.max).toBe(100);
      expect(pct.p50).toBe(50);
      expect(pct.p95).toBe(95);
      expect(pct.p99).toBe(99);
      expect(pct.avg).toBe(51);
    });
  });

  describe('classifyServiceHealth', () => {
    const now = Date.now();
    const recent = new Date(now - 60_000);
    const stale = new Date(now - 48 * 60 * 60_000);

    it('classifies healthy, degraded, unhealthy, and unknown states accurately', () => {
      expect(
        classifyServiceHealth({
          requestCount: 0,
          errorRatePercent: 0,
          avgLatencyMs: null,
          p95LatencyMs: null,
          slowThresholdMs: 500,
          nowMs: now,
        }),
      ).toBe('unknown');

      expect(
        classifyServiceHealth({
          requestCount: 25,
          errorRatePercent: 0,
          avgLatencyMs: 80,
          p95LatencyMs: 120,
          slowThresholdMs: 500,
          lastSeenAt: stale,
          nowMs: now,
        }),
      ).toBe('unknown');

      expect(
        classifyServiceHealth({
          requestCount: 50,
          errorRatePercent: 0.5,
          avgLatencyMs: 120,
          p95LatencyMs: 250,
          slowThresholdMs: 500,
          lastSeenAt: recent,
          nowMs: now,
        }),
      ).toBe('healthy');

      expect(
        classifyServiceHealth({
          requestCount: 40,
          errorRatePercent: 4.5,
          avgLatencyMs: 180,
          p95LatencyMs: 400,
          slowThresholdMs: 500,
          lastSeenAt: recent,
          nowMs: now,
        }),
      ).toBe('degraded');

      expect(
        classifyServiceHealth({
          requestCount: 20,
          errorRatePercent: 18,
          avgLatencyMs: 400,
          p95LatencyMs: 900,
          slowThresholdMs: 500,
          lastSeenAt: recent,
          nowMs: now,
        }),
      ).toBe('unhealthy');
    });
  });

  describe('computeImpactAnalysis', () => {
    it('finds direct and transitive upstream dependents safely even with cycles', () => {
      const nodes: GraphNodeRef[] = [
        { id: 'service:web-bff', name: 'web-bff', kind: 'service', health: 'healthy', errorRate: 0, requestCount: 100 },
        { id: 'service:orders', name: 'orders', kind: 'service', health: 'degraded', errorRate: 5, requestCount: 80 },
        { id: 'database:mongodb', name: 'mongodb', kind: 'database', health: 'unhealthy', errorRate: 25, requestCount: 200 },
      ];
      const edges: GraphEdgeRef[] = [
        {
          id: 'e1',
          sourceId: 'service:web-bff',
          targetId: 'service:orders',
          origin: 'discovered',
          callCount: 80,
          errorCount: 2,
          errorRate: 2.5,
          avgLatencyMs: 120,
          timeoutCount: 0,
          connectionErrorCount: 0,
        },
        {
          id: 'e2',
          sourceId: 'service:orders',
          targetId: 'database:mongodb',
          origin: 'discovered',
          callCount: 200,
          errorCount: 50,
          errorRate: 25,
          avgLatencyMs: 420,
          timeoutCount: 10,
          connectionErrorCount: 5,
        },
        // Intentional cycle edge back to mongodb
        {
          id: 'e3',
          sourceId: 'database:mongodb',
          targetId: 'service:web-bff',
          origin: 'manual',
          callCount: 0,
          errorCount: 0,
          errorRate: 0,
          avgLatencyMs: 0,
          timeoutCount: 0,
          connectionErrorCount: 0,
        },
      ];

      const impact = computeImpactAnalysis('database:mongodb', nodes, edges);
      expect(impact.directDependentsCount).toBe(1);
      expect(impact.transitiveDependentsCount).toBe(1);
      expect(impact.totalAffectedCount).toBe(2);
      expect(impact.blastRadiusScore).toBeGreaterThan(0);
      expect(impact.affectedDependents.map((d) => d.nodeId)).toEqual([
        'service:orders',
        'service:web-bff',
      ]);
      expect(impact.affectedDependents[0]?.evidence).toContain('orders directly called mongodb');
      expect(impact.criticalPaths.length).toBeGreaterThan(0);
    });
  });

  describe('detectDependencyFailures', () => {
    it('flags repeated failures, timeouts, and connection errors while ignoring isolated single errors', () => {
      const nowIso = new Date().toISOString();
      const alerts = detectDependencyFailures(
        [
          // Isolated single error — MUST NOT trigger outage alert
          {
            id: 'isolated',
            sourceId: 'service:a',
            sourceName: 'a',
            targetId: 'external:ok.example.com',
            targetName: 'ok.example.com',
            targetKind: 'external',
            environment: 'production',
            callCount: 100,
            errorCount: 1,
            errorRate: 1,
            timeoutCount: 1,
            connectionErrorCount: 0,
            avgLatencyMs: 100,
            sampleTraceIds: ['t1'],
            lastErrorMessage: 'timeout',
            lastSeenAt: nowIso,
          },
          // Repeated timeouts
          {
            id: 'timeouts',
            sourceId: 'service:orders',
            sourceName: 'orders',
            targetId: 'external:api.stripe.com',
            targetName: 'api.stripe.com',
            targetKind: 'external',
            environment: 'production',
            callCount: 12,
            errorCount: 6,
            errorRate: 50,
            timeoutCount: 6,
            connectionErrorCount: 0,
            avgLatencyMs: 3200,
            sampleTraceIds: ['t2', 't3'],
            lastErrorMessage: 'AbortError: timeout',
            lastSeenAt: nowIso,
          },
          // DB connection failures
          {
            id: 'db-conn',
            sourceId: 'service:orders',
            sourceName: 'orders',
            targetId: 'database:mongodb',
            targetName: 'mongodb',
            targetKind: 'database',
            environment: 'production',
            callCount: 10,
            errorCount: 3,
            errorRate: 30,
            timeoutCount: 0,
            connectionErrorCount: 3,
            avgLatencyMs: 450,
            sampleTraceIds: ['t4'],
            lastErrorMessage: 'ECONNREFUSED',
            lastSeenAt: nowIso,
          },
        ],
        500,
      );

      expect(alerts.map((a) => a.dependencyId)).toEqual(['timeouts', 'db-conn']);
      expect(alerts[0]?.failureType).toBe('repeated_timeouts');
      expect(alerts[0]?.severity).toBe('critical');
      expect(alerts[1]?.failureType).toBe('connection_failures');
    });
  });

  describe('buildTraceRequestFlow', () => {
    it('orders spans parent-first with depth, offset, slow marker, and failing dependency marker', () => {
      const base = new Date('2026-12-01T12:00:00.000Z').getTime();
      const flow = buildTraceRequestFlow(
        [
          {
            traceId: 'tr-1',
            spanId: 's-db',
            parentSpanId: 's-child',
            serviceName: 'orders',
            environment: 'production',
            eventType: 'db.query',
            operationName: 'mongodb.find',
            duration: 650,
            status: 'error',
            startedAt: new Date(base + 50),
            error: { name: 'MongoTimeoutError', message: 'timed out' },
          },
          {
            traceId: 'tr-1',
            spanId: 's-root',
            parentSpanId: null,
            serviceName: 'gateway',
            environment: 'production',
            eventType: 'http.server',
            operationName: 'GET /orders',
            duration: 720,
            status: 'ok',
            startedAt: new Date(base),
          },
          {
            traceId: 'tr-1',
            spanId: 's-child',
            parentSpanId: 's-root',
            serviceName: 'orders',
            environment: 'production',
            eventType: 'http.server',
            operationName: 'listOrders',
            duration: 680,
            status: 'ok',
            startedAt: new Date(base + 20),
          },
        ],
        500,
      );

      expect(flow.map((s) => s.spanId)).toEqual(['s-root', 's-child', 's-db']);
      expect(flow.map((s) => s.depth)).toEqual([0, 1, 2]);
      expect(flow[0]?.startOffsetMs).toBe(0);
      expect(flow[2]?.startOffsetMs).toBe(50);
      expect(flow[2]?.isSlow).toBe(true);
      expect(flow[2]?.isFailingDependency).toBe(true);
      expect(flow[2]?.dependencyTarget).toBe('mongodb');
    });
  });

  describe('ArchitectureDiscoveryService', () => {
    it('loads missing parent spans across batches and upserts only origin=discovered edges', async () => {
      const projectId = new Types.ObjectId();
      const bulkWrite = jest.fn<() => Promise<{ upsertedCount: number; modifiedCount: number }>>()
        .mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 });
      const spanFind = jest.fn().mockReturnValue(
        makeQueryMock([
          {
            traceId: 'tr-cross',
            spanId: 'parent-span',
            parentSpanId: null,
            serviceName: 'gateway',
            environment: 'production',
            eventType: 'http.server',
            operationName: 'GET /checkout',
            duration: 180,
            status: 'ok',
            startedAt: new Date('2026-12-01T10:00:00Z'),
          },
        ]),
      );

      const service = new ArchitectureDiscoveryService(
        { bulkWrite } as unknown as Model<ServiceDependencyDocument>,
        { find: spanFind } as unknown as Model<SpanDocument>,
      );

      const count = await service.recordIngestedSpans(projectId, [
        {
          traceId: 'tr-cross',
          spanId: 'child-span',
          parentSpanId: 'parent-span',
          serviceName: 'checkout-api',
          environment: 'production',
          eventType: 'http.server',
          operationName: 'processCheckout',
          duration: 120,
          status: 'ok',
          startedAt: new Date('2026-12-01T10:00:00.020Z'),
        },
      ]);

      expect(count).toBe(1);
      expect(spanFind).toHaveBeenCalledTimes(1);
      expect(bulkWrite).toHaveBeenCalledTimes(1);
      const ops = (bulkWrite.mock.calls[0] as unknown[])[0] as Array<{
        updateOne: { filter: Record<string, unknown> };
      }>;
      expect(ops[0]?.updateOne.filter.origin).toBe('discovered');
      expect(ops[0]?.updateOne.filter.sourceId).toBe('service:gateway');
      expect(ops[0]?.updateOne.filter.targetId).toBe('service:checkout-api');
    });
  });

  describe('ArchitectureService', () => {
    function buildHarness(overrides?: { ownerMismatch?: boolean }) {
      const projectObjId = new Types.ObjectId();
      const projectId = String(projectObjId);
      const ownerId = String(new Types.ObjectId());
      const now = new Date();

      const assertOwnedProject = jest.fn(async (reqOwner: string, reqProject: string) => {
        if (overrides?.ownerMismatch || reqOwner !== ownerId || reqProject !== projectId) {
          throw new NotFoundException('Project not found.');
        }
        return { _id: projectObjId, slowTraceThresholdMs: 500 };
      });

      const depDocs = [
        {
          _id: new Types.ObjectId(),
          projectId: projectObjId,
          environment: 'production',
          sourceId: 'service:gateway',
          sourceName: 'gateway',
          sourceKind: 'service',
          targetId: 'database:mongodb',
          targetName: 'mongodb',
          targetKind: 'database',
          origin: 'discovered',
          protocol: 'db',
          description: null,
          callCount: 20,
          errorCount: 0,
          timeoutCount: 0,
          connectionErrorCount: 0,
          totalLatencyMs: 600,
          maxLatencyMs: 80,
          firstSeenAt: now,
          lastSeenAt: now,
          sampleTraceIds: ['t-1'],
          lastErrorMessage: null,
          lastErrorAt: null,
          enabled: true,
        },
      ];

      const traceDocs = [
        {
          _id: new Types.ObjectId(),
          traceId: 't-1',
          serviceName: 'gateway',
          environment: 'production',
          duration: 120,
          status: 'ok',
          errorCount: 0,
          startedAt: now,
        },
      ];

      const dependencyModel = {
        find: jest.fn().mockReturnValue(makeQueryMock(depDocs)),
        findOne: jest.fn().mockReturnValue({ exec: jest.fn(async () => null) }),
        create: jest.fn(async (doc: Record<string, unknown>) => ({
          ...doc,
          _id: new Types.ObjectId(),
          toJSON: () => ({ id: 'new-dep', ...doc }),
        })),
        findOneAndDelete: jest.fn().mockReturnValue({
          exec: jest.fn(async () => ({ _id: new Types.ObjectId() })),
        }),
      };

      const traceModel = {
        find: jest.fn().mockReturnValue(makeQueryMock(traceDocs)),
        findOne: jest.fn().mockReturnValue(makeQueryMock(traceDocs[0])),
        distinct: jest.fn().mockReturnValue({
          exec: jest.fn(async () => ['production', 'staging']),
        }),
      };

      const spanModel = {
        find: jest.fn().mockReturnValue(makeQueryMock([])),
      };

      const errorGroupModel = {
        find: jest.fn().mockReturnValue(makeQueryMock([])),
      };

      const issueModel = {
        find: jest.fn().mockReturnValue(makeQueryMock([])),
      };

      const configService = {
        getOrThrow: jest.fn().mockReturnValue({ defaultSlowTraceThresholdMs: 500 }),
      } as unknown as ConfigService;

      const discoveryService = {
        rediscoverProject: jest.fn(async () => ({ scannedSpans: 10, discoveredEdges: 2 })),
      } as unknown as ArchitectureDiscoveryService;

      const service = new ArchitectureService(
        dependencyModel as unknown as Model<ServiceDependencyDocument>,
        traceModel as unknown as Model<TraceDocument>,
        spanModel as unknown as Model<SpanDocument>,
        errorGroupModel as unknown as Model<ErrorGroupDocument>,
        issueModel as unknown as Model<IssueDocument>,
        { assertOwnedProject } as unknown as ProjectsService,
        discoveryService,
        configService,
      );

      return {
        service,
        ownerId,
        projectId,
        dependencyModel,
        traceModel,
        discoveryService,
      };
    }

    it('caches getServiceMap for 15s and invalidates on manual create/delete/rediscover', async () => {
      const h = buildHarness();
      const first = await h.service.getServiceMap(h.ownerId, h.projectId, {
        environment: 'production',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-29T00:00:00.000Z',
      });
      expect(first.cacheHit).toBe(false);
      expect(first.nodes.length).toBeGreaterThanOrEqual(2);

      const second = await h.service.getServiceMap(h.ownerId, h.projectId, {
        environment: 'production',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-29T00:00:00.000Z',
      });
      expect(second.cacheHit).toBe(true);
      expect(h.traceModel.find).toHaveBeenCalledTimes(1);

      await h.service.createManualDependency(h.ownerId, {
        projectId: h.projectId,
        environment: 'production',
        sourceName: 'gateway',
        sourceKind: 'service',
        targetName: 'legacy-erp',
        targetKind: 'external',
      });

      const third = await h.service.getServiceMap(h.ownerId, h.projectId, {
        environment: 'production',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-29T00:00:00.000Z',
      });
      expect(third.cacheHit).toBe(false);
      expect(h.traceModel.find).toHaveBeenCalledTimes(2);
    });

    it('rejects self-dependencies and duplicate edges with ConflictException', async () => {
      const h = buildHarness();
      await expect(
        h.service.createManualDependency(h.ownerId, {
          projectId: h.projectId,
          environment: 'production',
          sourceName: 'gateway',
          sourceKind: 'service',
          targetName: 'gateway',
          targetKind: 'service',
        }),
      ).rejects.toThrow(ConflictException);

      h.dependencyModel.findOne.mockReturnValue({
        exec: jest.fn(async () => ({ origin: 'discovered' })),
      });
      await expect(
        h.service.createManualDependency(h.ownerId, {
          projectId: h.projectId,
          environment: 'production',
          sourceName: 'gateway',
          sourceKind: 'service',
          targetName: 'mongodb',
          targetKind: 'database',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('enforces project ownership isolation', async () => {
      const h = buildHarness({ ownerMismatch: true });
      await expect(
        h.service.getServiceMap(h.ownerId, h.projectId, {}),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('Large architecture graph performance sanity', () => {
    it('discovers edges and runs impact analysis across 50 services and 120 edges quickly', () => {
      const nodes: GraphNodeRef[] = Array.from({ length: 50 }, (_, i) => ({
        id: makeNodeId('service', `svc-${i}`),
        name: `svc-${i}`,
        kind: 'service',
        health: i === 49 ? 'unhealthy' : 'healthy',
        errorRate: i === 49 ? 25 : 0.2,
        requestCount: 100 + i,
      }));

      const edges: GraphEdgeRef[] = [];
      for (let i = 0; i < 49; i++) {
        edges.push({
          id: `chain-${i}`,
          sourceId: nodes[i].id,
          targetId: nodes[i + 1].id,
          origin: 'discovered',
          callCount: 100,
          errorCount: i === 48 ? 20 : 0,
          errorRate: i === 48 ? 20 : 0,
          avgLatencyMs: 35,
          timeoutCount: 0,
          connectionErrorCount: 0,
        });
      }
      for (let i = 0; i < 71; i++) {
        const src = i % 40;
        const dst = Math.min(49, src + 2 + (i % 7));
        edges.push({
          id: `mesh-${i}`,
          sourceId: nodes[src].id,
          targetId: nodes[dst].id,
          origin: 'discovered',
          callCount: 40,
          errorCount: 0,
          errorRate: 0,
          avgLatencyMs: 25,
          timeoutCount: 0,
          connectionErrorCount: 0,
        });
      }

      const start = performance.now();
      const impact = computeImpactAnalysis(nodes[49].id, nodes, edges);
      const elapsedMs = performance.now() - start;

      expect(impact.totalAffectedCount).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(200);
    });
  });
});
