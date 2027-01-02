import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { firstValueFrom, take, toArray } from 'rxjs';
import { AnalyticsService } from '../src/modules/analytics/analytics.service.js';
import {
  ErrorsService,
  classifyErrorCategory,
} from '../src/modules/errors/errors.service.js';
import { ErrorGroup } from '../src/modules/errors/schemas/error-group.schema.js';
import { ErrorOccurrence } from '../src/modules/errors/schemas/error-occurrence.schema.js';
import { LogsService } from '../src/modules/logs/logs.service.js';
import { LogEntry } from '../src/modules/logs/schemas/log-entry.schema.js';
import { LiveEventsService } from '../src/modules/observability/live-events.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { Span } from '../src/modules/telemetry/schemas/span.schema.js';
import { Trace } from '../src/modules/telemetry/schemas/trace.schema.js';
import {
  extractDestinationHost,
  redactStringSecrets,
  sanitizeDbOperation,
} from '../src/modules/telemetry/telemetry-sanitizer.util.js';

describe('Observability Phase 2 (Redaction, Errors, Logs, DB & External Monitoring)', () => {
  const ownerA = new Types.ObjectId().toString();
  const ownerB = new Types.ObjectId().toString();
  const projectAId = new Types.ObjectId();

  const makeConfigService = () =>
    ({
      getOrThrow: () => ({
        ingestMaxBatchSize: 100,
        ingestMaxMetadataBytes: 8192,
        defaultSlowTraceThresholdMs: 500,
      }),
    }) as unknown as ConfigService;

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

  beforeEach(() => {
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
  });

  describe('telemetry-sanitizer.util', () => {
    it('redacts DB URIs, AWS keys, authorization headers, and cookies', () => {
      const mongo = redactStringSecrets(
        'connect failed mongodb+srv://admin:SuperSecretPass@cluster0.mongodb.net/app',
        1024,
      );
      expect(mongo).not.toContain('SuperSecretPass');
      expect(mongo).toContain('[REDACTED]');

      const pg = redactStringSecrets(
        'postgres://dbuser:p4ssw0rd@db.internal:5432/prod',
        1024,
      );
      expect(pg).not.toContain('p4ssw0rd');
      expect(pg).toContain('[REDACTED]');

      const aws = redactStringSecrets('key=AKIAIOSFODNN7EXAMPLE leaked', 1024);
      expect(aws).not.toContain('AKIAIOSFODNN7EXAMPLE');
      expect(aws).toContain('[REDACTED_AWS_KEY]');

      const headers = redactStringSecrets(
        'authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def\ncookie: session=secretvalue123\nx-api-key: gr_12345678_secret',
        1024,
      );
      expect(headers).not.toContain('eyJhbGciOiJIUzI1NiJ9');
      expect(headers).not.toContain('secretvalue123');
      expect(headers).not.toContain('gr_12345678_secret');
      expect(headers).toContain('[REDACTED]');
    });

    it('scrubs quoted literals and large numeric IDs in DB operations', () => {
      const op = sanitizeDbOperation(
        `SELECT * FROM users WHERE email = 'alice@example.com' AND id = 987654`,
      );
      expect(op).not.toContain('alice@example.com');
      expect(op).not.toContain('987654');
      expect(op).toContain(`'?'`);
      expect(op).toContain('?');
    });

    it('extracts normalized destination host without credentials or query strings', () => {
      expect(
        extractDestinationHost('https://user:pass@API.Stripe.com/v1/charges?secret=1'),
      ).toBe('api.stripe.com');
      expect(extractDestinationHost('not-a-valid-url')).toBeNull();
    });
  });

  describe('Error classification & occurrences', () => {
    it('classifies 4xx as expected_http and 5xx/unhandled/missing status as unexpected_app', () => {
      expect(classifyErrorCategory({ statusCode: 404 })).toBe('expected_http');
      expect(classifyErrorCategory({ statusCode: 400 })).toBe('expected_http');
      expect(classifyErrorCategory({ statusCode: 500 })).toBe('unexpected_app');
      expect(classifyErrorCategory({ statusCode: 400, unhandled: true })).toBe(
        'unexpected_app',
      );
      expect(classifyErrorCategory({})).toBe('unexpected_app');
    });

    it('filters by category, returns redacted occurrence context, and enforces ownership', async () => {
      const groupId = new Types.ObjectId();
      const now = new Date('2026-12-29T10:00:00.000Z');
      const errorGroupModel = {
        find: jest.fn(() => ({
          sort: () => ({
            skip: () => ({
              limit: () => ({
                exec: async () => [
                  {
                    _id: groupId,
                    projectId: projectAId,
                    fingerprint: 'fp_1',
                    name: 'NotFoundError',
                    title: 'NotFoundError: Resource not found',
                    message: 'Resource not found',
                    normalizedMessage: 'Resource not found',
                    operationName: 'GET /items/:id',
                    sampleStackTrace: null,
                    affectedServices: ['api'],
                    affectedEnvironments: ['production'],
                    status: 'open',
                    errorCategory: 'expected_http',
                    statusCode: 404,
                    firstSeenAt: now,
                    lastSeenAt: now,
                    occurrenceCount: 3,
                    affectedTraceCount: 2,
                    latestTraceId: 'tr_1',
                    resolvedAt: null,
                    reopenedAt: null,
                    createdAt: now,
                    updatedAt: now,
                  },
                ],
              }),
            }),
          }),
        })),
        findOne: jest.fn(() => ({
          exec: async () => ({
            _id: groupId,
            projectId: projectAId,
          }),
        })),
        countDocuments: jest.fn(() => ({ exec: async () => 1 })),
        distinct: jest.fn(() => ({ exec: async () => ['api'] })),
      };
      const occurrenceModel = {
        find: jest.fn(() => ({
          sort: () => ({
            skip: () => ({
              limit: () => ({
                exec: async () => [
                  {
                    eventId: 'evt_1',
                    traceId: 'tr_1',
                    serviceName: 'api',
                    environment: 'production',
                    occurredAt: now,
                  },
                ],
              }),
            }),
          }),
        })),
        countDocuments: jest.fn(() => ({ exec: async () => 1 })),
      };
      const spanModel = {
        find: jest.fn(() => ({
          select: () => ({
            exec: async () => [
              {
                eventId: 'evt_1',
                spanId: 'sp_1',
                traceId: 'tr_1',
                eventType: 'http.request',
                operationName: 'GET /items/:id',
                duration: 42,
                status: 'error',
                request: { method: 'GET', route: '/items/:id', url: '/items/123' },
                response: { statusCode: 404, outcome: 'client_error' },
                error: { name: 'NotFoundError', message: 'Resource not found' },
                metadata: { authorization: '[REDACTED]' },
              },
            ],
          }),
        })),
      };
      const traceModel = {};

      const moduleRef = await Test.createTestingModule({
        providers: [
          ErrorsService,
          { provide: getModelToken(ErrorGroup.name), useValue: errorGroupModel },
          { provide: getModelToken(ErrorOccurrence.name), useValue: occurrenceModel },
          { provide: getModelToken(Trace.name), useValue: traceModel },
          { provide: getModelToken(Span.name), useValue: spanModel },
          { provide: ProjectsService, useValue: projectsService },
        ],
      }).compile();

      const service = moduleRef.get(ErrorsService);
      const listRes = await service.list(ownerA, {
        projectId: projectAId.toString(),
        category: 'expected_http',
        page: 1,
        limit: 20,
        sortBy: 'lastSeenAt',
        sortOrder: 'desc',
      });

      expect(errorGroupModel.find).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: projectAId,
          errorCategory: 'expected_http',
        }),
      );
      expect(listRes.items[0].errorCategory).toBe('expected_http');
      expect(listRes.items[0].statusCode).toBe(404);

      const occRes = await service.getOccurrences(ownerA, groupId.toString(), {
        projectId: projectAId.toString(),
        page: 1,
        limit: 20,
      });
      expect(occRes.items).toHaveLength(1);
      expect(occRes.items[0].spanId).toBe('sp_1');
      expect(occRes.items[0].metadata).toEqual({ authorization: '[REDACTED]' });

      await expect(
        service.getOccurrences(ownerB, groupId.toString(), {
          projectId: projectAId.toString(),
          page: 1,
          limit: 20,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('LogsService', () => {
    it('ingests valid logs bound to API key projectId, redacts secrets, deduplicates, rejects invalid entries, and emits SSE', async () => {
      const bulkWrite = jest.fn(async () => ({}));
      const logModel = {
        bulkWrite,
        find: jest.fn(),
        countDocuments: jest.fn(),
        distinct: jest.fn(),
        aggregate: jest.fn(),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          LogsService,
          LiveEventsService,
          { provide: getModelToken(LogEntry.name), useValue: logModel },
          { provide: ProjectsService, useValue: projectsService },
          { provide: ConfigService, useValue: makeConfigService() },
        ],
      }).compile();

      const logsService = moduleRef.get(LogsService);
      const liveEvents = moduleRef.get(LiveEventsService);
      const ssePromise = firstValueFrom(
        liveEvents.subscribe(projectAId.toString(), 'production').pipe(take(1), toArray()),
      );

      const nowIso = new Date().toISOString();
      const res = await logsService.ingest(
        {
          projectId: projectAId.toString(),
          apiKeyId: new Types.ObjectId().toString(),
          ownerId: ownerA,
        },
        {
          logs: [
            {
              eventId: 'log_1',
              level: 'error',
              message: 'DB failure mongodb://root:topsecret@mongo:27017/prod',
              serviceName: 'orders-api',
              environment: 'PRODUCTION',
              traceId: 'tr_99',
              spanId: 'sp_2',
              requestId: 'req_7',
              timestamp: nowIso,
              metadata: { apiKey: 'gr_secret_should_redact', orderId: 'ord_1' },
            },
            {
              eventId: 'log_1',
              level: 'error',
              message: 'Duplicate in same batch',
              serviceName: 'orders-api',
              environment: 'production',
              timestamp: nowIso,
            },
            {
              level: 'invalid-level',
              message: '',
              serviceName: 'orders-api',
              environment: 'production',
              timestamp: nowIso,
            },
          ],
        },
      );

      expect(res.statusCode).toBe(207);
      expect(res.body.accepted).toBe(1);
      expect(res.body.duplicates).toBe(1);
      expect(res.body.rejected).toBe(1);

      const inserted = (bulkWrite.mock.calls[0] as unknown as Array<
        Array<{ insertOne: { document: Record<string, unknown> } }>
      >)[0][0].insertOne.document;
      expect(inserted.projectId).toEqual(projectAId);
      expect(inserted.environment).toBe('production');
      expect(String(inserted.message)).not.toContain('topsecret');
      expect(String(inserted.message)).toContain('[REDACTED]');
      expect((inserted.metadata as Record<string, unknown>).apiKey).toBe('[REDACTED]');
      expect((inserted.metadata as Record<string, unknown>).orderId).toBe('ord_1');

      const sseEvents = await ssePromise;
      expect(sseEvents).toHaveLength(1);
      expect(sseEvents[0].kind).toBe('log');
      expect(sseEvents[0].traceId).toBe('tr_99');
    });

    it('filters logs with escaped regex search and enforces project ownership', async () => {
      const now = new Date('2026-12-29T10:00:00.000Z');
      const logModel = {
        find: jest.fn(() => ({
          sort: () => ({
            skip: () => ({
              limit: () => ({
                exec: async () => [
                  {
                    _id: new Types.ObjectId(),
                    projectId: projectAId,
                    eventId: 'log_2',
                    level: 'warn',
                    message: 'Timeout calling POST /pay (v2)',
                    serviceName: 'billing',
                    environment: 'staging',
                    traceId: 'tr_42',
                    spanId: 'sp_9',
                    requestId: 'req_3',
                    errorGroupId: null,
                    metadata: { attempt: 2 },
                    timestamp: now,
                    createdAt: now,
                  },
                ],
              }),
            }),
          }),
        })),
        countDocuments: jest.fn(() => ({ exec: async () => 1 })),
        distinct: jest.fn(() => ({ exec: async () => ['billing'] })),
        aggregate: jest.fn(() => ({
          exec: async () => [{ _id: 'warn', count: 1 }],
        })),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          LogsService,
          { provide: getModelToken(LogEntry.name), useValue: logModel },
          { provide: ProjectsService, useValue: projectsService },
          { provide: ConfigService, useValue: makeConfigService() },
        ],
      }).compile();

      const service = moduleRef.get(LogsService);
      await expect(
        service.list(ownerB, {
          projectId: projectAId.toString(),
          page: 1,
          limit: 20,
          sortOrder: 'desc',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      const res = await service.list(ownerA, {
        projectId: projectAId.toString(),
        level: 'warn',
        environment: 'staging',
        serviceName: 'billing',
        traceId: 'tr_42',
        requestId: 'req_3',
        search: 'POST /pay (v2)',
        page: 1,
        limit: 20,
        sortOrder: 'desc',
      });

      expect(res.items).toHaveLength(1);
      expect(res.summary.levelCounts.warn).toBe(1);
      const filterArg = (logModel.find.mock.calls[0] as unknown[])[0] as Record<
        string,
        unknown
      >;
      expect(filterArg.environment).toBe('staging');
      expect(filterArg.level).toBe('warn');
      expect(filterArg.traceId).toBe('tr_42');
      expect(filterArg.requestId).toBe('req_3');
      expect(Array.isArray(filterArg.$or)).toBe(true);
    });
  });

  describe('AnalyticsService (Performance, Database & External APIs)', () => {
    it('uses minute granularity & throughputRpm for <= 2h windows', async () => {
      const traceModel = {
        aggregate: jest.fn(() => ({
          exec: async () => [
            {
              summary: [
                {
                  total: 60,
                  failed: 3,
                  slowCount: 2,
                  avgDuration: 120,
                  percentiles: [80, 140, 220, 350, 900],
                },
              ],
              operations: [],
              services: [],
              trends: [
                {
                  _id: '2026-12-29T10:05:00.000Z',
                  requests: 12,
                  errors: 1,
                  avgDuration: 110,
                  p95: [290],
                },
              ],
              envComparison: [],
            },
          ],
        })),
        distinct: jest.fn(() => ({ exec: async () => ['production'] })),
      };
      const spanModel = {
        countDocuments: jest.fn(() => ({ exec: async () => 2 })),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          AnalyticsService,
          { provide: getModelToken(Trace.name), useValue: traceModel },
          { provide: getModelToken(Span.name), useValue: spanModel },
          { provide: ProjectsService, useValue: projectsService },
          { provide: ConfigService, useValue: makeConfigService() },
        ],
      }).compile();

      const analytics = moduleRef.get(AnalyticsService);
      const overview = await analytics.getOverview(ownerA, {
        projectId: projectAId.toString(),
        from: '2026-12-29T10:00:00.000Z',
        to: '2026-12-29T10:15:00.000Z',
      });

      expect(overview.bucketGranularity).toBe('minute');
      expect(overview.windowMinutes).toBe(15);
      expect(overview.throughputRpm).toBe(4);
      expect(overview.percentiles.p95).toBe(350);
    });

    it('aggregates db.query spans and reports restricted serverStatus honestly', async () => {
      const spanModel = {
        aggregate: jest.fn(() => ({
          exec: async () => [
            {
              summary: [
                { total: 4, failed: 1, slow: 1, avgDuration: 220, p95: [640] },
              ],
              operations: [
                {
                  _id: { operationName: 'users.find', serviceName: 'auth-api' },
                  count: 4,
                  errorCount: 1,
                  avgDuration: 220,
                  maxDuration: 640,
                  p95: [640],
                  sampleTraceId: 'tr_db_1',
                },
              ],
              trends: [],
            },
          ],
        })),
        find: jest.fn(() => ({
          sort: () => ({
            limit: () => ({
              select: () => ({
                exec: async () => [
                  {
                    _id: new Types.ObjectId(),
                    traceId: 'tr_db_1',
                    spanId: 'sp_db_1',
                    parentSpanId: 'sp_root',
                    serviceName: 'auth-api',
                    environment: 'production',
                    operationName: 'users.find',
                    duration: 640,
                    status: 'error',
                    error: { name: 'MongoTimeoutError', message: 'Timed out' },
                    startedAt: new Date('2026-12-29T10:00:00.000Z'),
                  },
                ],
              }),
            }),
          }),
        })),
        distinct: jest.fn(() => ({ exec: async () => ['auth-api'] })),
      };
      const fakeConnection = {
        readyState: 1,
        getClient: () => ({ options: { maxPoolSize: 20 } }),
        db: {
          admin: () => ({
            serverStatus: async () => {
              throw new Error('not authorized for mongodb+srv://user:secret@cluster');
            },
          }),
        },
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          AnalyticsService,
          { provide: getModelToken(Trace.name), useValue: {} },
          { provide: getModelToken(Span.name), useValue: spanModel },
          { provide: ProjectsService, useValue: projectsService },
          { provide: ConfigService, useValue: makeConfigService() },
          { provide: getConnectionToken(), useValue: fakeConnection },
        ],
      }).compile();

      const analytics = moduleRef.get(AnalyticsService);
      const dbStats = await analytics.getDatabaseMonitoring(ownerA, {
        projectId: projectAId.toString(),
        limit: 20,
      });

      expect(dbStats.summary.totalOperations).toBe(4);
      expect(dbStats.summary.failedOperations).toBe(1);
      expect(dbStats.slowestOperations[0].operationName).toBe('users.find');
      expect(dbStats.connectionPool.readyState).toBe(1);
      expect(dbStats.connectionPool.stateLabel).toBe('connected');
      expect(dbStats.connectionPool.poolStatsSupported).toBe(false);
      expect(dbStats.connectionPool.maxPoolSize).toBe(20);
      expect(dbStats.connectionPool.note).not.toContain('secret');
    });

    it('groups http.client spans by destination and classifies timeout & connection failures', async () => {
      const now = new Date('2026-12-29T10:00:00.000Z');
      const spanModel = {
        find: jest.fn(() => ({
          sort: () => ({
            limit: () => ({
              select: () => ({
                exec: async () => [
                  {
                    _id: new Types.ObjectId(),
                    traceId: 'tr_ext_1',
                    spanId: 'sp_ext_1',
                    parentSpanId: 'sp_root_1',
                    serviceName: 'checkout',
                    environment: 'production',
                    operationName: 'POST api.stripe.com',
                    duration: 1500,
                    status: 'error',
                    request: { method: 'POST', url: 'https://api.stripe.com/v1/charges' },
                    response: { statusCode: 0, outcome: 'cancelled' },
                    error: { name: 'AbortError', message: 'Request timed out' },
                    metadata: { destination: 'api.stripe.com', timeout: true },
                    startedAt: now,
                  },
                  {
                    _id: new Types.ObjectId(),
                    traceId: 'tr_ext_2',
                    spanId: 'sp_ext_2',
                    parentSpanId: 'sp_root_2',
                    serviceName: 'checkout',
                    environment: 'production',
                    operationName: 'GET api.stripe.com',
                    duration: 120,
                    status: 'error',
                    request: { method: 'GET', url: 'https://api.stripe.com/v1/balance' },
                    response: null,
                    error: { name: 'Error', message: 'connect ECONNREFUSED' },
                    metadata: { destination: 'api.stripe.com' },
                    startedAt: now,
                  },
                ],
              }),
            }),
          }),
        })),
        aggregate: jest.fn(() => ({ exec: async () => [] })),
        distinct: jest.fn(() => ({ exec: async () => ['checkout'] })),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          AnalyticsService,
          { provide: getModelToken(Trace.name), useValue: {} },
          { provide: getModelToken(Span.name), useValue: spanModel },
          { provide: ProjectsService, useValue: projectsService },
          { provide: ConfigService, useValue: makeConfigService() },
        ],
      }).compile();

      const analytics = moduleRef.get(AnalyticsService);
      const ext = await analytics.getExternalMonitoring(ownerA, {
        projectId: projectAId.toString(),
        limit: 20,
      });

      expect(ext.summary.totalCalls).toBe(2);
      expect(ext.summary.timeoutCalls).toBe(1);
      expect(ext.summary.connectionErrorCalls).toBe(1);
      expect(ext.destinations).toHaveLength(1);
      expect(ext.destinations[0].destination).toBe('api.stripe.com');
      expect(ext.recentFailures[0].parentSpanId).toBe('sp_root_1');
      expect(ext.recentFailures[0].failureKind).toBe('timeout');
      expect(ext.recentFailures[1].failureKind).toBe('connection');
    });
  });
});
