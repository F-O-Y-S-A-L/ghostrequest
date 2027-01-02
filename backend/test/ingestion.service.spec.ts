import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  ExecutionContext,
  ForbiddenException,
  HttpException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { ApiKeysService } from '../src/modules/api-keys/api-keys.service.js';
import { ApiKeyAuthGuard } from '../src/modules/ingestion/guards/api-key-auth.guard.js';
import { IngestRateLimitGuard } from '../src/modules/ingestion/guards/ingest-rate-limit.guard.js';
import { IngestionService } from '../src/modules/ingestion/ingestion.service.js';
import { Span } from '../src/modules/telemetry/schemas/span.schema.js';
import { Trace } from '../src/modules/telemetry/schemas/trace.schema.js';

const makeValidEvent = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: '1.0',
  eventId: `evt_${Math.random().toString(36).slice(2, 10)}`,
  traceId: 'tr_billing_001',
  spanId: 'sp_root_001',
  parentSpanId: null,
  timestamp: new Date(Date.now() - 2000).toISOString(),
  eventType: 'http.request',
  serviceName: 'billing-api',
  environment: 'production',
  operationName: 'POST /v1/invoices/finalize',
  request: {
    method: 'POST',
    route: '/v1/invoices/finalize',
    url: '/v1/invoices/finalize?token=leakme',
  },
  response: {
    statusCode: 500,
    duration: 245,
    outcome: 'server_error',
  },
  duration: 245,
  status: 'error',
  error: {
    name: 'QueryTimeoutError',
    message: 'Connection pool exhausted',
    stackTrace: 'QueryTimeoutError: Connection pool exhausted\n    at repo.ts:42:9',
  },
  metadata: {
    authorization: 'Bearer should-be-redacted',
    rowsAffected: 1,
  },
  ...overrides,
});

describe('IngestionService & Guards', () => {
  const projectId = new Types.ObjectId().toString();
  const ownerId = new Types.ObjectId().toString();
  const apiKeyId = new Types.ObjectId().toString();

  const mockConfig = {
    ingestMaxBatchSize: 3,
    ingestMaxBodyBytes: 524288,
    ingestMaxMetadataBytes: 16384,
    ingestMaxStackTraceChars: 2048,
    ingestThrottleTtlMs: 60000,
    ingestThrottleLimit: 2,
  };

  interface MockBulkWriteOp {
    insertOne: { document: Record<string, unknown> };
  }

  let ingestionService: IngestionService;
  let apiKeysService: jest.Mocked<ApiKeysService>;
  const spanModel = {
    bulkWrite: jest.fn<(ops: MockBulkWriteOp[]) => Promise<Record<string, unknown>>>(),
    find: jest.fn<() => { sort: () => { exec: () => Promise<Array<Record<string, unknown>>> } }>(),
  };
  const traceModel = {
    findOneAndUpdate: jest.fn<
      (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
        exec: () => Promise<Record<string, unknown>>;
      }
    >(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    spanModel.bulkWrite.mockResolvedValue({});
    spanModel.find.mockImplementation(() => ({
      sort: () => ({
        exec: async () =>
          (spanModel.bulkWrite.mock.calls[0]?.[0] ?? []).map(
            (op) => op.insertOne.document,
          ),
      }),
    }));
    traceModel.findOneAndUpdate.mockReturnValue({ exec: async () => ({}) });

    const moduleRef = await Test.createTestingModule({
      providers: [
        IngestionService,
        { provide: getModelToken(Span.name), useValue: spanModel },
        { provide: getModelToken(Trace.name), useValue: traceModel },
        {
          provide: ConfigService,
          useValue: { getOrThrow: jest.fn(() => mockConfig) },
        },
        {
          provide: ApiKeysService,
          useValue: {
            verifyRawKey: jest.fn<ApiKeysService['verifyRawKey']>(),
            markUsed: jest.fn<ApiKeysService['markUsed']>().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    ingestionService = moduleRef.get(IngestionService);
    apiKeysService = moduleRef.get(ApiKeysService);
  });

  it('ingests a valid single event, binds projectId from API key context, and redacts sensitive fields', async () => {
    const spoofedProjectId = new Types.ObjectId().toString();
    const res = await ingestionService.ingest(
      { apiKeyId, projectId, ownerId },
      makeValidEvent({ projectId: spoofedProjectId, eventId: 'evt_single_01' }),
    );

    expect(res.statusCode).toBe(202);
    expect(res.body.accepted).toBe(1);
    expect(res.body.duplicates).toBe(0);
    expect(res.body.rejected).toBe(0);

    const insertedDoc = spanModel.bulkWrite.mock.calls[0][0][0].insertOne.document;
    expect(String(insertedDoc.projectId)).toBe(projectId);
    expect(String(insertedDoc.projectId)).not.toBe(spoofedProjectId);
    expect((insertedDoc.request as { url: string }).url).not.toContain('leakme');
    expect((insertedDoc.metadata as { authorization: string }).authorization).toBe('[REDACTED]');
    expect(traceModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('recomputes trace summaries consistently when spans arrive out of order and retries 11000 races', async () => {
    const base = Date.now() - 10_000;
    const childEarlier = makeValidEvent({
      eventId: 'evt_child',
      spanId: 'sp_child',
      parentSpanId: 'sp_root',
      eventType: 'db.query',
      operationName: 'db.select orders',
      timestamp: new Date(base + 20).toISOString(),
      duration: 80,
      status: 'ok',
      request: undefined,
      response: undefined,
      error: undefined,
    });
    const rootSpan = makeValidEvent({
      eventId: 'evt_root',
      spanId: 'sp_root',
      parentSpanId: null,
      eventType: 'http.request',
      operationName: 'GET /v1/orders',
      timestamp: new Date(base).toISOString(),
      duration: 150,
      status: 'ok',
      request: { method: 'GET', route: '/v1/orders', url: '/v1/orders' },
      response: { statusCode: 200, duration: 150, outcome: 'success' },
      error: undefined,
    });

    spanModel.find.mockReturnValue({
      sort: () => ({
        exec: async () => [
          {
            ...rootSpan,
            startedAt: new Date(base),
            completedAt: new Date(base + 150),
          },
          {
            ...childEarlier,
            startedAt: new Date(base + 20),
            completedAt: new Date(base + 100),
          },
        ],
      }),
    });

    traceModel.findOneAndUpdate
      .mockReturnValueOnce({
        exec: async () => {
          throw { code: 11000 };
        },
      })
      .mockReturnValueOnce({ exec: async () => ({}) });

    const res = await ingestionService.ingest(
      { apiKeyId, projectId, ownerId },
      { events: [childEarlier] },
    );

    expect(res.statusCode).toBe(202);
    expect(traceModel.findOneAndUpdate).toHaveBeenCalledTimes(2);
    const summaryUpdate = traceModel.findOneAndUpdate.mock.calls[1][1].$set;
    expect(summaryUpdate.operationName).toBe('GET /v1/orders');
    expect(summaryUpdate.httpMethod).toBe('GET');
    expect(summaryUpdate.statusCode).toBe(200);
    expect(summaryUpdate.duration).toBe(150);
    expect(summaryUpdate.eventCount).toBe(2);
    expect(summaryUpdate.errorCount).toBe(0);
    expect(summaryUpdate.status).toBe('ok');
  });

  it('handles duplicate events idempotently (in-batch and database 11000)', async () => {
    const eventA = makeValidEvent({ eventId: 'evt_dup_01' });
    const eventB = makeValidEvent({ eventId: 'evt_dup_01' });
    const eventC = makeValidEvent({ eventId: 'evt_existing_02' });

    spanModel.bulkWrite.mockRejectedValueOnce({
      writeErrors: [{ index: 1, code: 11000 }],
    });

    const res = await ingestionService.ingest(
      { apiKeyId, projectId, ownerId },
      { events: [eventA, eventB, eventC] },
    );

    expect(res.statusCode).toBe(202);
    expect(res.body.accepted).toBe(1);
    expect(res.body.duplicates).toBe(2);
    expect(res.body.rejected).toBe(0);
  });

  it('supports partial batch success (207) without letting one malformed event fail valid ones', async () => {
    const validEvent = makeValidEvent({ eventId: 'evt_good_01' });
    const malformedEvent = { schemaVersion: '2.0', eventId: 'evt_bad_01', duration: -10 };

    const res = await ingestionService.ingest(
      { apiKeyId, projectId, ownerId },
      { events: [validEvent, malformedEvent] },
    );

    expect(res.statusCode).toBe(207);
    expect(res.body.accepted).toBe(1);
    expect(res.body.rejected).toBe(1);
    expect(res.body.results[0].status).toBe('accepted');
    expect(res.body.results[1].status).toBe('rejected');
  });

  it('rejects batches exceeding configured maxBatchSize with 413', async () => {
    const events = [
      makeValidEvent({ eventId: 'evt_1' }),
      makeValidEvent({ eventId: 'evt_2' }),
      makeValidEvent({ eventId: 'evt_3' }),
      makeValidEvent({ eventId: 'evt_4' }),
    ];

    await expect(
      ingestionService.ingest({ apiKeyId, projectId, ownerId }, { events }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('rejects events with timestamps outside accepted UTC window', async () => {
    const tooOld = makeValidEvent({
      eventId: 'evt_old_01',
      timestamp: '2020-01-01T00:00:00.000Z',
    });
    const res = await ingestionService.ingest({ apiKeyId, projectId, ownerId }, tooOld);
    expect(res.statusCode).toBe(400);
    expect(res.body.rejected).toBe(1);
  });

  it('ApiKeyAuthGuard rejects missing, invalid, revoked, expired keys and archived projects', async () => {
    const guard = new ApiKeyAuthGuard(apiKeysService);

    const makeCtx = (headers: Record<string, string>) => {
      const req = { headers } as Record<string, unknown>;
      return {
        req,
        ctx: {
          switchToHttp: () => ({ getRequest: () => req }),
        } as unknown as ExecutionContext,
      };
    };

    await expect(guard.canActivate(makeCtx({}).ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    apiKeysService.verifyRawKey.mockResolvedValueOnce({ valid: false, reason: 'invalid' });
    await expect(
      guard.canActivate(makeCtx({ 'x-api-key': 'gr_bad' }).ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    apiKeysService.verifyRawKey.mockResolvedValueOnce({ valid: false, reason: 'revoked' });
    await expect(
      guard.canActivate(makeCtx({ 'x-api-key': 'gr_12345678_revokedkeyvalue123456' }).ctx),
    ).rejects.toThrow('API key has been revoked.');

    apiKeysService.verifyRawKey.mockResolvedValueOnce({ valid: false, reason: 'expired' });
    await expect(
      guard.canActivate(makeCtx({ 'x-api-key': 'gr_12345678_expiredkeyvalue123456' }).ctx),
    ).rejects.toThrow('API key has expired.');

    apiKeysService.verifyRawKey.mockResolvedValueOnce({
      valid: false,
      reason: 'project_unavailable',
    });
    await expect(
      guard.canActivate(makeCtx({ 'x-api-key': 'gr_12345678_archivedprojectkey123' }).ctx),
    ).rejects.toBeInstanceOf(ForbiddenException);

    apiKeysService.verifyRawKey.mockResolvedValueOnce({
      valid: true,
      apiKeyId,
      projectId,
      ownerId,
      environment: 'staging',
    });
    const valid = makeCtx({ 'x-api-key': 'gr_12345678_validkeyvalue123456789' });
    expect(await guard.canActivate(valid.ctx)).toBe(true);
    expect(valid.req.ingestContext).toEqual({
      apiKeyId,
      projectId,
      ownerId,
      environment: 'staging',
    });
    expect(apiKeysService.markUsed).toHaveBeenCalledWith(apiKeyId);
  });

  it('IngestRateLimitGuard enforces per-project/API-key limit and sets Retry-After', () => {
    const guard = new IngestRateLimitGuard({
      getOrThrow: () => mockConfig,
    } as unknown as ConfigService);
    const setHeader = jest.fn();
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ ingestContext: { apiKeyId, projectId, ownerId }, ip: '127.0.0.1' }),
        getResponse: () => ({ setHeader }),
      }),
    } as unknown as ExecutionContext;

    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow(HttpException);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
  });
});
