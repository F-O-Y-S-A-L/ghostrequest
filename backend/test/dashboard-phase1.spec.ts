import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants.js';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { firstValueFrom, take, toArray } from 'rxjs';
import { Types } from 'mongoose';
import { AlertEvent } from '../src/modules/alerts/schemas/alert-event.schema.js';
import { ErrorGroup } from '../src/modules/errors/schemas/error-group.schema.js';
import {
  LiveEventsService,
  type LiveActivityEvent,
} from '../src/modules/observability/live-events.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { Span } from '../src/modules/telemetry/schemas/span.schema.js';
import { Trace } from '../src/modules/telemetry/schemas/trace.schema.js';
import { TracesController } from '../src/modules/traces/traces.controller.js';
import { TracesService } from '../src/modules/traces/traces.service.js';

describe('Dashboard Phase 1 (Stats, Service Health, Activity Feed, Search, SSE)', () => {
  const ownerA = new Types.ObjectId().toString();
  const ownerB = new Types.ObjectId().toString();
  const projectAId = new Types.ObjectId();

  const makeChain = <T>(result: T) => ({
    sort: () => ({
      limit: () => ({
        exec: async () => result,
      }),
    }),
  });

  const traceModel = {
    aggregate: jest.fn<() => { exec: () => Promise<unknown[]> }>(),
    distinct: jest.fn<() => { exec: () => Promise<string[]> }>(),
    find: jest.fn<() => ReturnType<typeof makeChain>>(),
    countDocuments: jest.fn<() => { exec: () => Promise<number> }>(),
  };
  const spanModel = {
    find: jest.fn<() => ReturnType<typeof makeChain>>(),
  };
  const errorGroupModel = {
    find: jest.fn<() => ReturnType<typeof makeChain>>(),
  };
  const alertEventModel = {
    find: jest.fn<() => ReturnType<typeof makeChain>>(),
  };
  const projectsService = {
    assertOwnedProject: jest.fn<
      (owner: string, projId: string) => Promise<{
        _id: Types.ObjectId;
        ownerId: Types.ObjectId;
        status: string;
        slowTraceThresholdMs: number;
      }>
    >(),
  };

  let tracesService: TracesService;
  let liveEvents: LiveEventsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    projectsService.assertOwnedProject.mockImplementation(async (owner, projId) => {
      if (owner === ownerA && projId === projectAId.toString()) {
        return {
          _id: projectAId,
          ownerId: new Types.ObjectId(ownerA),
          status: 'active',
          slowTraceThresholdMs: 500,
        };
      }
      throw new NotFoundException('Project not found.');
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        TracesService,
        LiveEventsService,
        { provide: getModelToken(Trace.name), useValue: traceModel },
        { provide: getModelToken(Span.name), useValue: spanModel },
        { provide: getModelToken(ErrorGroup.name), useValue: errorGroupModel },
        { provide: getModelToken(AlertEvent.name), useValue: alertEventModel },
        { provide: ProjectsService, useValue: projectsService },
      ],
    }).compile();

    tracesService = moduleRef.get(TracesService);
    liveEvents = moduleRef.get(LiveEventsService);
  });

  it('uses minute granularity for 5m/15m/1h ranges and computes real serviceHealth statuses', async () => {
    const aggResult = [
      {
        summary: [{ total: 120, failed: 7, avgDuration: 240 }],
        buckets: [
          {
            _id: '2026-12-29T10:12:00.000Z',
            requests: 10,
            errors: 1,
            avgDurationMs: 210,
          },
        ],
        serviceHealth: [
          {
            _id: 'auth-api',
            total: 50,
            failed: 0,
            avgDuration: 85,
            maxDuration: 180,
            lastSeenAt: new Date('2026-12-29T10:12:00.000Z'),
            environments: ['production'],
          },
          {
            _id: 'payments-api',
            total: 50,
            failed: 6,
            avgDuration: 320,
            maxDuration: 1200,
            lastSeenAt: new Date('2026-12-29T10:11:00.000Z'),
            environments: ['production', 'staging'],
          },
          {
            _id: 'reports-worker',
            total: 20,
            failed: 0,
            avgDuration: 750,
            maxDuration: 1400,
            lastSeenAt: new Date('2026-12-29T10:10:00.000Z'),
            environments: ['production'],
          },
        ],
      },
    ];
    traceModel.aggregate.mockReturnValue({ exec: async () => aggResult });
    traceModel.distinct.mockReturnValue({ exec: async () => ['production'] });
    traceModel.find.mockReturnValue(makeChain([]));
    traceModel.countDocuments.mockReturnValue({ exec: async () => 120 });

    const stats = await tracesService.getProjectStats(ownerA, {
      projectId: projectAId.toString(),
      from: '2026-12-29T10:00:00.000Z',
      to: '2026-12-29T10:15:00.000Z',
    });

    const pipeline = (traceModel.aggregate.mock.calls[0] as unknown[])[0] as Array<Record<string, unknown>>;
    expect(JSON.stringify(pipeline)).toContain('%Y-%m-%dT%H:%M:00.000Z');
    expect(stats.buckets[0].label).toBe('10:12');
    expect(stats.serviceHealth.map((s) => [s.serviceName, s.status])).toEqual([
      ['payments-api', 'down'],
      ['reports-worker', 'degraded'],
      ['auth-api', 'healthy'],
    ]);
    expect(stats.serviceHealth[0].errorRate).toBe(12);
    expect(stats.serviceHealth[2].avgDuration).toBe(85);
  });

  it('deduplicates activity events, sorts newest-first in UTC, and enforces project ownership', async () => {
    await expect(
      tracesService.getActivityFeed(ownerB, {
        projectId: projectAId.toString(),
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const traceId = 'tr_live_1';
    traceModel.find.mockReturnValue(
      makeChain([
        {
          _id: new Types.ObjectId(),
          traceId,
          serviceName: 'api',
          environment: 'production',
          operationName: 'GET /health',
          httpMethod: 'GET',
          statusCode: 200,
          duration: 18,
          status: 'ok',
          errorCount: 0,
          startedAt: new Date('2026-12-29T10:00:00.000Z'),
        },
        {
          _id: new Types.ObjectId(),
          traceId,
          serviceName: 'api',
          environment: 'production',
          operationName: 'GET /health',
          httpMethod: 'GET',
          statusCode: 200,
          duration: 18,
          status: 'ok',
          errorCount: 0,
          startedAt: new Date('2026-12-29T10:05:00.000Z'),
        },
      ]),
    );
    spanModel.find.mockReturnValue(
      makeChain([
        {
          _id: new Types.ObjectId(),
          eventId: 'evt_custom_1',
          traceId,
          serviceName: 'api',
          environment: 'production',
          eventType: 'custom',
          operationName: 'cache.warm',
          status: 'ok',
          duration: 5,
          startedAt: new Date('2026-12-29T10:06:00.000Z'),
        },
      ]),
    );
    errorGroupModel.find.mockReturnValue(makeChain([]));
    alertEventModel.find.mockReturnValue(
      makeChain([
        {
          _id: new Types.ObjectId(),
          title: 'Error spike',
          message: 'Exceeded 5% error rate',
          severity: 'critical',
          environment: 'production',
          triggeredAt: new Date('2026-12-29T10:07:00.000Z'),
        },
      ]),
    );

    const feed = await tracesService.getActivityFeed(ownerA, {
      projectId: projectAId.toString(),
      limit: 10,
    });

    expect(feed).toHaveLength(3);
    expect(feed.map((e) => e.kind)).toEqual(['alert', 'log', 'trace']);
    expect(feed[2].timestamp).toBe('2026-12-29T10:05:00.000Z');
  });

  it('searches across traces, errors, logs, services, and alerts with escaped regex', async () => {
    traceModel.find.mockReturnValue(
      makeChain([
        {
          _id: new Types.ObjectId(),
          traceId: 'tr_pay_1',
          projectId: projectAId,
          serviceName: 'payments-api',
          environment: 'production',
          operationName: 'POST /charge (v1)',
          httpMethod: 'POST',
          statusCode: 500,
          startedAt: new Date('2026-12-29T10:00:00.000Z'),
          completedAt: new Date('2026-12-29T10:00:00.300Z'),
          duration: 300,
          status: 'error',
          eventCount: 2,
          errorCount: 1,
          createdAt: new Date('2026-12-29T10:00:01.000Z'),
        },
      ]),
    );
    spanModel.find.mockReturnValue(makeChain([]));
    traceModel.aggregate.mockReturnValue({ exec: async () => [] });
    errorGroupModel.find.mockReturnValue(makeChain([]));
    alertEventModel.find.mockReturnValue(makeChain([]));

    const res = await tracesService.globalSearch(ownerA, {
      projectId: projectAId.toString(),
      q: 'POST /charge (v1)',
      limit: 5,
    });

    expect(res.totalMatches).toBe(1);
    expect(res.traces[0].traceId).toBe('tr_pay_1');
  });

  it('filters live SSE events strictly by projectId and environment', async () => {
    const collectedPromise = firstValueFrom(
      liveEvents.subscribe('proj-a', 'production').pipe(take(1), toArray()),
    );

    const makeEvent = (overrides: Partial<LiveActivityEvent>): LiveActivityEvent => ({
      id: 'trace:1',
      kind: 'trace',
      projectId: 'proj-a',
      environment: 'production',
      serviceName: 'api',
      title: 'GET /ok',
      subtitle: null,
      status: 'ok',
      statusCode: 200,
      duration: 12,
      traceId: '1',
      errorGroupId: null,
      httpMethod: 'GET',
      timestamp: new Date().toISOString(),
      ...overrides,
    });

    liveEvents.emit(makeEvent({ id: 'wrong-proj', projectId: 'proj-b' }));
    liveEvents.emit(makeEvent({ id: 'wrong-env', environment: 'staging' }));
    liveEvents.emit(makeEvent({ id: 'match' }));

    const collected = await collectedPromise;
    expect(collected).toHaveLength(1);
    expect(collected[0].id).toBe('match');
  });

  it('registers stream, activity, and search routes before :traceId on TracesController', () => {
    const proto = TracesController.prototype;
    const methodNames = Object.getOwnPropertyNames(proto).filter(
      (name) => name !== 'constructor',
    );
    const routePaths = methodNames.map((name) =>
      Reflect.getMetadata(
        PATH_METADATA,
        (proto as unknown as Record<string, object>)[name],
      ),
    );
    const detailIndex = routePaths.indexOf(':traceId');
    expect(detailIndex).toBeGreaterThan(-1);
    expect(routePaths.indexOf('stream')).toBeGreaterThan(-1);
    expect(routePaths.indexOf('stream')).toBeLessThan(detailIndex);
    expect(routePaths.indexOf('activity')).toBeGreaterThan(-1);
    expect(routePaths.indexOf('activity')).toBeLessThan(detailIndex);
    expect(routePaths.indexOf('search')).toBeGreaterThan(-1);
    expect(routePaths.indexOf('search')).toBeLessThan(detailIndex);
  });
});
