import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Connection, Model } from 'mongoose';
import { Types } from 'mongoose';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { Span, SpanDocument } from '../../src/modules/telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../../src/modules/telemetry/schemas/trace.schema.js';
import { ErrorGroup, ErrorGroupDocument } from '../../src/modules/errors/schemas/error-group.schema.js';
import { ErrorOccurrence, ErrorOccurrenceDocument } from '../../src/modules/errors/schemas/error-occurrence.schema.js';
import { Notification, NotificationDocument } from '../../src/modules/notifications/schemas/notification.schema.js';
import { EmailProviderService, type EmailSendRequest } from '../../src/modules/notifications/email-provider.service.js';
import { RetentionService } from '../../src/modules/retention/retention.service.js';
import { createTestMongoServer, stopTestMongoServer } from '../helpers/mongo-memory.js';

type SdkModule = typeof import('../../../packages/sdk-node/src/index.js');

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const sdkEntryPath = path.resolve(CURRENT_DIR, '../../../packages/sdk-node/dist/index.js');

let GhostRequest: SdkModule['GhostRequest'];
let ghostExpressMiddleware: SdkModule['ghostExpressMiddleware'];
let ghostExpressErrorMiddleware: SdkModule['ghostExpressErrorMiddleware'];

describe('Ghost Request End-to-End (SDK -> Ingestion API -> MongoDB -> Trace Query API)', () => {
  let mongod: MongoMemoryServer | undefined;
  let app: INestApplication | undefined;
  let baseUrl: string;
  let traceModel: Model<TraceDocument>;
  let spanModel: Model<SpanDocument>;
  let errorGroupModel: Model<ErrorGroupDocument>;
  let errorOccurrenceModel: Model<ErrorOccurrenceDocument>;
  let notificationModel: Model<NotificationDocument>;
  const sentEmails: EmailSendRequest[] = [];
  let retentionService: RetentionService;
  let dbConnection: Connection;
  const e2eCronSecret = 'e2e_cron_secret_value_for_tests_12345';

  beforeAll(async () => {
    const sdk = (await import(pathToFileURL(sdkEntryPath).href)) as SdkModule;
    GhostRequest = sdk.GhostRequest;
    ghostExpressMiddleware = sdk.ghostExpressMiddleware;
    ghostExpressErrorMiddleware = sdk.ghostExpressErrorMiddleware;

    mongod = await createTestMongoServer();
    process.env.MONGODB_URI = mongod.getUri('ghost_request_e2e');
    process.env.JWT_ACCESS_SECRET = 'e2e_access_secret_key_min_32_chars_0001';
    process.env.JWT_REFRESH_SECRET = 'e2e_refresh_secret_key_min_32_chars_0002';
    process.env.INGEST_THROTTLE_LIMIT = '500';
    process.env.THROTTLE_LIMIT = '500';
    process.env.AUTH_THROTTLE_LIMIT = '100';
    process.env.SWAGGER_ENABLED = 'false';
    process.env.CRON_SECRET = e2eCronSecret;
    process.env.BETA_ADMIN_EMAILS = 'platform.admin@example.com';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailProviderService)
      .useValue({
        isConfigured: () => false,
        sendEmail: async (req: EmailSendRequest) => {
          sentEmails.push(req);
          if (/verification code|password|deletion/i.test(req.subject)) {
            return { configured: true, sent: true, skipped: false, messageId: `test-${sentEmails.length}` };
          }
          return {
            configured: false,
            sent: false,
            skipped: true,
            error: 'SMTP is not configured on this server.',
          };
        },
      })
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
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
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    traceModel = moduleRef.get<Model<TraceDocument>>(getModelToken(Trace.name));
    spanModel = moduleRef.get<Model<SpanDocument>>(getModelToken(Span.name));
    errorGroupModel = moduleRef.get<Model<ErrorGroupDocument>>(getModelToken(ErrorGroup.name));
    errorOccurrenceModel = moduleRef.get<Model<ErrorOccurrenceDocument>>(getModelToken(ErrorOccurrence.name));
    notificationModel = moduleRef.get<Model<NotificationDocument>>(getModelToken(Notification.name));
    retentionService = moduleRef.get<RetentionService>(RetentionService);
    dbConnection = moduleRef.get<Connection>(getConnectionToken());
    await Promise.all([
      traceModel.syncIndexes(),
      spanModel.syncIndexes(),
      errorGroupModel.syncIndexes(),
      errorOccurrenceModel.syncIndexes(),
      notificationModel.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    if (app) await app.close();
    await stopTestMongoServer(mongod);
  });

  it('ingests real SDK traces from Express into MongoDB, enforces isolation, handles duplicates & out-of-order spans', async () => {
    if (!app) {
      throw new Error('Test application failed to initialize.');
    }
    const http = request(app.getHttpServer());

    // 1. Register User A & User B (creates unverified account + emails 6-digit code)
    const extractLatestCode = (email: string): string => {
      const msg = [...sentEmails].reverse().find((m) => m.to === email);
      const match = msg?.text.match(/\b(\d{6})\b/);
      if (!match) {
        throw new Error(`No 6-digit verification code captured for ${email}`);
      }
      return match[1];
    };

    const regA = await http
      .post('/api/v1/auth/register')
      .send({
        name: 'Alice Dev',
        email: 'alice.e2e@example.com',
        password: 'StrongPassword123!',
        organization: 'Acme Corp',
      })
      .expect(201);
    expect(regA.body.data.verificationRequired).toBe(true);
    expect(regA.body.data.accessToken).toBeUndefined();

    // Unverified login must be blocked
    await http
      .post('/api/v1/auth/login')
      .send({ email: 'alice.e2e@example.com', password: 'StrongPassword123!' })
      .expect(403);

    const codeA = extractLatestCode('alice.e2e@example.com');
    const verifyA = await http
      .post('/api/v1/auth/verify-email')
      .send({ email: 'alice.e2e@example.com', code: codeA })
      .expect(200);
    const tokenA = verifyA.body.data.accessToken as string;
    expect(tokenA).toBeTruthy();

    // Reusing the same verification code must fail
    await http
      .post('/api/v1/auth/verify-email')
      .send({ email: 'alice.e2e@example.com', code: codeA })
      .expect(400);

    const regB = await http
      .post('/api/v1/auth/register')
      .send({
        name: 'Bob Dev',
        email: 'bob.e2e@example.com',
        password: 'StrongPassword123!',
        organization: 'Other Org',
      })
      .expect(201);
    expect(regB.body.data.verificationRequired).toBe(true);

    const codeB = extractLatestCode('bob.e2e@example.com');
    const verifyB = await http
      .post('/api/v1/auth/verify-email')
      .send({ email: 'bob.e2e@example.com', code: codeB })
      .expect(200);
    const oldTokenB = verifyB.body.data.accessToken as string;
    expect(oldTokenB).toBeTruthy();

    // Password reset flow end-to-end check on User B's session invalidation
    await http
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'bob.e2e@example.com' })
      .expect(200);
    const resetMsg = [...sentEmails]
      .reverse()
      .find((m) => m.to === 'bob.e2e@example.com' && m.text.includes('reset-password'));
    const tokenMatch = resetMsg?.text.match(/token=([^\s&]+)/);
    expect(tokenMatch).toBeTruthy();
    const rawResetToken = decodeURIComponent(tokenMatch![1]);

    const validateOk = await http
      .get(`/api/v1/auth/reset-password/validate?token=${encodeURIComponent(rawResetToken)}`)
      .expect(200);
    expect(validateOk.body.data.valid).toBe(true);

    await http
      .post('/api/v1/auth/reset-password')
      .send({ token: rawResetToken, password: 'NewStrongPassword456!' })
      .expect(200);

    // Old access token must be rejected immediately after reset (tokenVersion incremented)
    await http
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldTokenB}`)
      .expect(401);

    // Reusing reset token must fail
    await http
      .post('/api/v1/auth/reset-password')
      .send({ token: rawResetToken, password: 'AnotherPassword789!' })
      .expect(400);

    // Log back in with new password
    const loginB = await http
      .post('/api/v1/auth/login')
      .send({ email: 'bob.e2e@example.com', password: 'NewStrongPassword456!' })
      .expect(200);
    const tokenB = loginB.body.data.accessToken as string;
    expect(tokenB).toBeTruthy();

    // 2. Create Project A (User A) and Project B (User B)
    const projA = await http
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Orders Service', description: 'E2E primary API' })
      .expect(201);
    const projectAId = projA.body.data.id as string;

    const projB = await http
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ name: 'Isolated Service', description: 'Should stay empty' })
      .expect(201);
    const projectBId = projB.body.data.id as string;

    // 3. Generate API key for Project A
    const keyRes = await http
      .post(`/api/v1/projects/${projectAId}/api-keys`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Orders Production Key' })
      .expect(201);
    const secretApiKey = keyRes.body.data.secretKey as string;
    expect(secretApiKey).toMatch(/^gr_/);

    // 4. Empty project state check before ingestion
    const emptyStats = await http
      .get(`/api/v1/traces/stats?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(emptyStats.body.data.total).toBe(0);
    expect(emptyStats.body.data.hasTelemetry).toBe(false);

    // 5. Security: dashboard rejects missing JWT and rejects API keys
    await http.get(`/api/v1/traces?projectId=${projectAId}`).expect(401);
    await http
      .get(`/api/v1/traces?projectId=${projectAId}`)
      .set('x-api-key', secretApiKey)
      .expect(401);

    // 6. Security: ingestion rejects invalid API key
    await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', 'gr_00000000_invalidsecret')
      .send({ events: [] })
      .expect(401);

    // 7. Start a REAL Express-like app instrumented with the built @ghost-request/node SDK
    const ghost = new GhostRequest({
      apiKey: secretApiKey,
      endpoint: baseUrl,
      serviceName: 'orders-api',
      environment: 'canary', // Verify custom non-hardcoded environment works end-to-end
      flushInterval: 60_000,
    });

    const devApp = express();
    devApp.use(ghostExpressMiddleware(ghost));

    devApp.get('/v1/orders/:id', async (req, res) => {
      await ghost.trace(
        'db.select.order',
        async (span) => {
          span.setMetadata('orderId', req.params.id);
          await new Promise((r) => setTimeout(r, 15));
        },
        { eventType: 'db.query' },
      );
      res.status(200).json({ id: req.params.id });
    });

    devApp.post('/v1/orders/fail', async (_req, _res, next) => {
      try {
        await ghost.trace('payments.charge', async () => {
          throw new Error(`Gateway rejected key ${secretApiKey}`);
        });
      } catch (err) {
        next(err);
      }
    });

    devApp.use(ghostExpressErrorMiddleware(ghost));
    devApp.use(
      (
        _err: unknown,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        res.status(500).json({ error: 'Payment failed' });
      },
    );

    const devServer = await new Promise<import('node:http').Server>((resolve, reject) => {
      const server = devApp.listen(0, '127.0.0.1', () => resolve(server));
      server.on('error', reject);
    });
    const devPort = (devServer.address() as { port: number }).port;
    const devClient = request(`http://127.0.0.1:${devPort}`);

    let successTraceId: string;
    let failedTraceId: string;

    try {
      // 8. Send REAL successful + failed + concurrent HTTP requests
      const okResp = await devClient.get('/v1/orders/42?token=should-strip').expect(200);
      successTraceId = okResp.headers['x-ghost-trace-id'];
      expect(successTraceId).toMatch(/^tr_/);

      const failResp = await devClient.post('/v1/orders/fail').expect(500);
      failedTraceId = failResp.headers['x-ghost-trace-id'];
      expect(failedTraceId).toMatch(/^tr_/);

      // Concurrent requests must stay isolated
      const [c1, c2] = await Promise.all([
        devClient.get('/v1/orders/101').expect(200),
        devClient.get('/v1/orders/102').expect(200),
      ]);
      expect(c1.headers['x-ghost-trace-id']).not.toBe(c2.headers['x-ghost-trace-id']);

      await ghost.flush();
    } finally {
      await ghost.shutdown();
      await new Promise<void>((resolve) => devServer.close(() => resolve()));
    }

    expect(ghost.getStats().sent).toBeGreaterThanOrEqual(8);
    expect(ghost.getStats().failed).toBe(0);

    // 9. Verify real documents inside MongoDB
    const storedSpans = await spanModel.find({}).lean();
    const storedTraces = await traceModel.find({}).lean();
    expect(storedSpans.length).toBeGreaterThanOrEqual(8);
    expect(storedTraces.length).toBe(4);
    expect(storedTraces.every((t) => t.projectId.toString() === projectAId)).toBe(true);

    // 10. Query Trace Explorer list API as User A
    const listAll = await http
      .get(`/api/v1/traces?projectId=${projectAId}&environment=canary&sortBy=startedAt&sortOrder=desc`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(listAll.body.data.meta.total).toBe(4);

    // Filter by status=error
    const listErrors = await http
      .get(`/api/v1/traces?projectId=${projectAId}&status=error`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(listErrors.body.data.meta.total).toBe(1);
    expect(listErrors.body.data.items[0].traceId).toBe(failedTraceId);
    expect(listErrors.body.data.items[0].httpMethod).toBe('POST');
    expect(listErrors.body.data.items[0].statusCode).toBe(500);

    // Search by traceId
    const searchRes = await http
      .get(`/api/v1/traces?projectId=${projectAId}&search=${successTraceId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(searchRes.body.data.items).toHaveLength(1);
    expect(searchRes.body.data.items[0].httpMethod).toBe('GET');
    expect(searchRes.body.data.items[0].statusCode).toBe(200);

    // 11. Fetch Trace Details & verify nested parent-child spans + redaction
    const okDetail = await http
      .get(`/api/v1/traces/${successTraceId}?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(okDetail.body.data.spans).toHaveLength(2);
    const rootSpan = okDetail.body.data.spans.find((s: { parentSpanId: string | null }) => s.parentSpanId === null);
    const dbSpan = okDetail.body.data.spans.find((s: { eventType: string }) => s.eventType === 'db.query');
    expect(rootSpan.request.url).toBe('/v1/orders/42');
    expect(dbSpan.parentSpanId).toBe(rootSpan.spanId);

    const errDetail = await http
      .get(`/api/v1/traces/${failedTraceId}?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const serializedErrDetail = JSON.stringify(errDetail.body.data);
    expect(serializedErrDetail).not.toContain(secretApiKey);
    expect(serializedErrDetail).toContain('[REDACTED]');

    // 12. Overview aggregated stats API
    const statsRes = await http
      .get(`/api/v1/traces/stats?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(statsRes.body.data.total).toBe(4);
    expect(statsRes.body.data.successful).toBe(3);
    expect(statsRes.body.data.failed).toBe(1);
    expect(statsRes.body.data.errorRate).toBe(25);
    expect(statsRes.body.data.hasTelemetry).toBe(true);
    expect(statsRes.body.data.services).toContain('orders-api');
    expect(statsRes.body.data.environments).toContain('canary');
    expect(statsRes.body.data.recentErrors).toHaveLength(1);

    // 13. Project isolation: User B cannot access User A's project or trace; Project B stays empty
    await http
      .get(`/api/v1/traces?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await http
      .get(`/api/v1/traces/${successTraceId}?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await http
      .get(`/api/v1/traces/${successTraceId}?projectId=${projectBId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // 14. Duplicate event idempotency + partial batch rejection (207)
    const now = Date.now() - 5000;
    const dupEvent = {
      schemaVersion: '1.0',
      eventId: 'evt_e2e_idempotent_01',
      traceId: 'tr_e2e_ooo_01',
      spanId: 'sp_ooo_child',
      parentSpanId: 'sp_ooo_root',
      timestamp: new Date(now + 40).toISOString(),
      eventType: 'db.query',
      serviceName: 'orders-api',
      environment: 'production',
      operationName: 'db.write',
      duration: 60,
      status: 'ok',
    };

    // Out-of-order: child arrives FIRST
    const ooo1 = await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({ events: [dupEvent] })
      .expect(202);
    expect(ooo1.body.data.accepted).toBe(1);

    // Re-send same eventId + one invalid event -> 207 partial (1 duplicate, 1 rejected)
    const dupRes = await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({
        events: [
          dupEvent,
          { schemaVersion: '9.9', eventId: 'evt_bad', duration: -1 },
        ],
      })
      .expect(207);
    expect(dupRes.body.data.duplicates).toBe(1);
    expect(dupRes.body.data.rejected).toBe(1);

    // Out-of-order: root HTTP span arrives SECOND -> trace summary recomputes accurately!
    const rootEvent = {
      schemaVersion: '1.0',
      eventId: 'evt_e2e_ooo_root_01',
      traceId: 'tr_e2e_ooo_01',
      spanId: 'sp_ooo_root',
      parentSpanId: null,
      timestamp: new Date(now).toISOString(),
      eventType: 'http.request',
      serviceName: 'orders-api',
      environment: 'production',
      operationName: 'PUT /v1/orders/sync',
      request: { method: 'PUT', route: '/v1/orders/sync', url: '/v1/orders/sync' },
      response: { statusCode: 202, duration: 200, outcome: 'success' },
      duration: 200,
      status: 'ok',
    };
    await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({ events: [rootEvent] })
      .expect(202);

    const oooDetail = await http
      .get(`/api/v1/traces/tr_e2e_ooo_01?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(oooDetail.body.data.trace.operationName).toBe('PUT /v1/orders/sync');
    expect(oooDetail.body.data.trace.httpMethod).toBe('PUT');
    expect(oooDetail.body.data.trace.statusCode).toBe(202);
    expect(oooDetail.body.data.trace.duration).toBe(200);
    expect(oooDetail.body.data.trace.eventCount).toBe(2);
    expect(oooDetail.body.data.spans).toHaveLength(2);

    // 15. Phase 6: Error Grouping auto-created from SDK error & duplicate non-inflation
    const errListInitial = await http
      .get(`/api/v1/errors?projectId=${projectAId}&status=open`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(errListInitial.body.data.items.length).toBeGreaterThanOrEqual(1);

    // Cross-project isolation on /errors
    await http
      .get(`/api/v1/errors?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    // Send 2 dynamic occurrences + 1 duplicate eventId for the same error fingerprint
    const dynEvent1 = {
      schemaVersion: '1.0',
      eventId: 'evt_p6_err_1',
      traceId: 'tr_p6_err_1',
      spanId: 'sp_p6_err_1',
      parentSpanId: null,
      timestamp: new Date(Date.now() - 2000).toISOString(),
      eventType: 'http.request',
      serviceName: 'orders-api',
      environment: 'production',
      operationName: 'POST /v1/checkout/1001',
      request: { method: 'POST', route: '/v1/checkout/:id', url: '/v1/checkout/1001' },
      response: { statusCode: 502, duration: 750, outcome: 'server_error' },
      duration: 750,
      status: 'error',
      error: {
        name: 'GatewayTimeoutError',
        message: 'Upstream failed for order ord_1001 at 2026-12-22T01:00:00Z',
        stackTrace: 'GatewayTimeoutError: timeout\n  at checkout (/app/src/checkout.ts:42:10)',
      },
    };
    const dynEvent2 = {
      ...dynEvent1,
      eventId: 'evt_p6_err_2',
      traceId: 'tr_p6_err_2',
      spanId: 'sp_p6_err_2',
      timestamp: new Date(Date.now() - 1000).toISOString(),
      operationName: 'POST /v1/checkout/2002',
      response: { statusCode: 502, duration: 820, outcome: 'server_error' },
      duration: 820,
      error: {
        name: 'GatewayTimeoutError',
        message: 'Upstream failed for order ord_2002 at 2026-12-22T02:00:00Z',
        stackTrace: 'GatewayTimeoutError: timeout\n  at checkout (/app/src/checkout.ts:45:10)',
      },
    };

    await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({ events: [dynEvent1, dynEvent2] })
      .expect(202);

    // Replay duplicate eventId -> returns 202 with duplicates: 1 and must NOT inflate occurrenceCount
    const dupReplayRes = await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({ events: [dynEvent1] })
      .expect(202);
    expect(dupReplayRes.body.data.accepted).toBe(0);
    expect(dupReplayRes.body.data.duplicates).toBe(1);

    const groupedRes = await http
      .get(`/api/v1/errors?projectId=${projectAId}&search=GatewayTimeoutError`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(groupedRes.body.data.items).toHaveLength(1);
    const gatewayGroup = groupedRes.body.data.items[0];
    expect(gatewayGroup.occurrenceCount).toBe(2);
    expect(gatewayGroup.affectedTraceCount).toBe(2);

    // Error detail & affected traces + cross-project 404
    const errDetailRes = await http
      .get(`/api/v1/errors/${gatewayGroup.id}?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(errDetailRes.body.data.occurrenceHistory.length).toBeGreaterThanOrEqual(1);

    await http
      .get(`/api/v1/errors/${gatewayGroup.id}?projectId=${projectBId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    const affectedTraces = await http
      .get(`/api/v1/errors/${gatewayGroup.id}/traces?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(affectedTraces.body.data.items).toHaveLength(2);

    // Resolve group -> new occurrence reopens it
    await http
      .patch(`/api/v1/errors/${gatewayGroup.id}/status`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ projectId: projectAId, status: 'resolved' })
      .expect(200);

    await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({
        events: [
          {
            ...dynEvent2,
            eventId: 'evt_p6_err_3_reopen',
            traceId: 'tr_p6_err_3',
            spanId: 'sp_p6_err_3',
            timestamp: new Date().toISOString(),
          },
        ],
      })
      .expect(202);

    const reopenedCheck = await http
      .get(`/api/v1/errors/${gatewayGroup.id}?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(reopenedCheck.body.data.error.status).toBe('open');
    expect(reopenedCheck.body.data.error.reopenedAt).toBeTruthy();
    expect(reopenedCheck.body.data.error.occurrenceCount).toBe(3);

    // Ignore group -> new occurrence keeps it ignored
    await http
      .patch(`/api/v1/errors/${gatewayGroup.id}/status`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ projectId: projectAId, status: 'ignored' })
      .expect(200);

    await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({
        events: [
          {
            ...dynEvent2,
            eventId: 'evt_p6_err_4_ignored',
            traceId: 'tr_p6_err_4',
            spanId: 'sp_p6_err_4',
            timestamp: new Date().toISOString(),
          },
        ],
      })
      .expect(202);

    const ignoredCheck = await http
      .get(`/api/v1/errors/${gatewayGroup.id}?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(ignoredCheck.body.data.error.status).toBe('ignored');
    expect(ignoredCheck.body.data.error.occurrenceCount).toBe(4);

    // 16. Phase 6: Analytics with real MongoDB $percentile & project slow trace threshold override
    await http
      .patch(`/api/v1/projects/${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ slowTraceThresholdMs: 700 })
      .expect(200);

    const analyticsRes = await http
      .get(`/api/v1/analytics/overview?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(analyticsRes.body.data.percentileMethod).toBe('mongodb-tdigest-approximate');
    expect(analyticsRes.body.data.percentiles.p50).toBeGreaterThan(0);
    expect(analyticsRes.body.data.percentiles.p95).toBeGreaterThanOrEqual(analyticsRes.body.data.percentiles.p50);
    expect(analyticsRes.body.data.slowThresholdMs).toBe(700);
    expect(analyticsRes.body.data.thresholdSource).toBe('project');
    expect(analyticsRes.body.data.slowTraceCount).toBe(4);

    const slowRes = await http
      .get(`/api/v1/analytics/slow?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(slowRes.body.data.slowTraces.length).toBe(4);

    // 17. Phase 6: Alert rules, race-safe cooldown deduplication, in-app + skipped SMTP notification
    await http
      .patch('/api/v1/notifications/preferences')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        inAppEnabled: true,
        emailEnabled: true,
        minSeverity: 'info',
      })
      .expect(200);

    const ruleRes = await http
      .post('/api/v1/alerts')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        projectId: projectAId,
        name: 'Checkout Error Rate Alert',
        conditionType: 'error_rate',
        threshold: 10,
        evaluationWindowMinutes: 60,
        cooldownMinutes: 30,
        severity: 'critical',
        enabled: true,
      })
      .expect(201);
    expect(ruleRes.body.data.id).toBeTruthy();

    // Trigger concurrently twice -> atomic cooldown lock ensures only 1 event fires
    const [eval1, eval2] = await Promise.all([
      http
        .post('/api/v1/alerts/evaluate')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ projectId: projectAId })
        .expect(201),
      http
        .post('/api/v1/alerts/evaluate')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ projectId: projectAId })
        .expect(201),
    ]);
    expect(eval1.body.data.triggeredCount + eval2.body.data.triggeredCount).toBe(1);
    expect(eval1.body.data.skippedCooldownCount + eval2.body.data.skippedCooldownCount).toBe(1);

    const eventsRes = await http
      .get(`/api/v1/alerts/events?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(eventsRes.body.data.items).toHaveLength(1);

    const notifRes = await http
      .get(`/api/v1/notifications?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const inApp = notifRes.body.data.items.find((n: { channel: string }) => n.channel === 'in_app');
    const email = notifRes.body.data.items.find((n: { channel: string }) => n.channel === 'email');
    expect(inApp?.status).toBe('sent');
    expect(email?.status).toBe('skipped');
    expect(notifRes.body.data.unreadCount).toBe(1);

    await http
      .patch(`/api/v1/notifications/${inApp.id}/read`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    const notifAfterRead = await http
      .get(`/api/v1/notifications?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(notifAfterRead.body.data.unreadCount).toBe(0);

    // 18. Phase 7: Health endpoints, request-id correlation, rate-limit headers, protected ops metrics, retention setting
    const liveRes = await http.get('/health/live').expect(200);
    expect(liveRes.body.data.status).toBe('ok');
    expect(liveRes.headers['x-request-id']).toBeTruthy();

    const readyRes = await http.get('/health/ready').expect(200);
    expect(readyRes.body.data.checks.mongodb).toBe('up');

    const healthRes = await http.get('/health').expect(200);
    expect(healthRes.body.data.status).toBe('ok');
    expect(healthRes.body.data.checks.mongodb).toBe('up');

    // Echo valid custom x-request-id header
    const customReqId = 'req_e2e_trace_12345';
    const echoRes = await http
      .get('/health/live')
      .set('x-request-id', customReqId)
      .expect(200);
    expect(echoRes.headers['x-request-id']).toBe(customReqId);

    // Protected ops metrics endpoint requires JWT AND platform administrator privileges
    await http.get('/api/v1/ops/metrics').expect(401);
    await http
      .get('/api/v1/ops/metrics')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(403);
    await http
      .get('/api/v1/ops/metrics')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(403);

    await http
      .post('/api/v1/auth/register')
      .send({
        name: 'Platform Admin',
        email: 'platform.admin@example.com',
        password: 'AdminStrongPassword789!',
        organization: 'GhostRequest Ops',
      })
      .expect(201);
    const adminCode = extractLatestCode('platform.admin@example.com');
    const verifyAdmin = await http
      .post('/api/v1/auth/verify-email')
      .send({ email: 'platform.admin@example.com', code: adminCode })
      .expect(200);
    const adminToken = verifyAdmin.body.data.accessToken as string;
    const metricsRes = await http
      .get('/api/v1/ops/metrics')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(metricsRes.body.data.scope).toBe('per-api-instance-in-memory');
    expect(metricsRes.body.data.isMultiInstanceAggregated).toBe(false);
    expect(metricsRes.body.data.http.requestsTotal).toBeGreaterThan(0);
    expect(metricsRes.body.data.ingestion.batchesTotal).toBeGreaterThan(0);

    // Ingestion responses expose rate-limit headers
    const rlCheck = await http
      .post('/api/v1/ingest/events')
      .set('x-api-key', secretApiKey)
      .send({ events: [dupEvent] })
      .expect(202);
    expect(rlCheck.headers['x-ratelimit-limit']).toBeDefined();
    expect(rlCheck.headers['x-ratelimit-remaining']).toBeDefined();

    // Per-project traceRetentionDays override persists and retention cleanup runs cleanly
    const updatedRetention = await http
      .patch(`/api/v1/projects/${projectAId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ traceRetentionDays: 14 })
      .expect(200);
    expect(updatedRetention.body.data.traceRetentionDays).toBe(14);

    const cleanupRes = await retentionService.runCleanup(new Date());
    expect(cleanupRes.tracesDeleted).toBe(0);

    // 19. Phase 8: Real configured usage limits, beta feedback isolation + 403 admin, and permanent cascading deletion
    await http.get('/api/v1/ops/limits').expect(401);
    const limitsRes = await http
      .get('/api/v1/ops/limits')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(limitsRes.body.data.ingestion.maxBatchSize).toBe(100);
    expect(limitsRes.body.data.currentUsage.activeProjects).toBe(1);
    expect(limitsRes.body.data.currentUsage.maxProjectsLimit).toBeNull();

    const fbCreated = await http
      .post('/api/v1/feedback')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        category: 'bug',
        title: 'E2E beta feedback item',
        description: `Testing feedback redaction with ${secretApiKey}`,
        projectId: projectAId,
      })
      .expect(201);
    expect(fbCreated.body.data.description).not.toContain(secretApiKey);
    expect(fbCreated.body.data.description).toContain('[REDACTED_API_KEY]');

    const capsA = await http
      .get('/api/v1/feedback/capabilities')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(capsA.body.data.isAdmin).toBe(false);

    // User B cannot view User A feedback or hit admin queue
    const fbListB = await http
      .get('/api/v1/feedback/mine')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(fbListB.body.data.items).toHaveLength(0);

    await http
      .get('/api/v1/feedback/admin')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(403);

    // Permanent cascading project deletion removes Project A and all dependent rows
    const permDelRes = await http
      .delete(`/api/v1/projects/${projectAId}/permanent`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(permDelRes.body.data.deleted.project).toBe(1);
    expect(permDelRes.body.data.deleted.traces).toBeGreaterThanOrEqual(4);
    expect(permDelRes.body.data.deleted.spans).toBeGreaterThanOrEqual(8);
    expect(permDelRes.body.data.deleted.apiKeys).toBe(1);

    // Immediate DELETE /auth/account bypass is blocked in favor of the 30-day grace period
    const blockedImmediate = await http
      .delete('/api/v1/auth/account')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(400);
    expect(blockedImmediate.body.data ?? blockedImmediate.body).toEqual(
      expect.objectContaining({
        code: 'GRACE_PERIOD_REQUIRED',
      }),
    );

    // Schedule User B account deletion with password confirmation + typed DELETE
    const reqDelRes = await http
      .post('/api/v1/auth/account/request-deletion')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ confirmation: 'DELETE', password: 'NewStrongPassword456!' })
      .expect(200);
    expect(reqDelRes.body.data.status).toBe('pending_deletion');
    expect(reqDelRes.body.data.gracePeriodDays).toBe(30);

    // Existing JWT is immediately invalidated
    await http
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(401);

    // Login while pending deletion returns 403 ACCOUNT_PENDING_DELETION
    const blockedLogin = await http
      .post('/api/v1/auth/login')
      .send({ email: 'bob.e2e@example.com', password: 'NewStrongPassword456!' })
      .expect(403);
    expect(blockedLogin.body.code).toBe('ACCOUNT_PENDING_DELETION');

    // Internal cron endpoint rejects unauthorized callers
    await http.get('/api/v1/internal/cron/account-deletion').expect(401);
    await http
      .post('/api/v1/internal/cron/account-deletion')
      .set('Authorization', 'Bearer wrong_secret')
      .expect(401);

    // Fast-forward User B's deadline past 30 days and trigger cron worker
    const db = dbConnection.db!;
    const bobDoc = await db.collection('users').findOne({ email: 'bob.e2e@example.com' });
    expect(bobDoc).toBeTruthy();
    await db
      .collection('users')
      .updateOne(
        { _id: bobDoc!._id as Types.ObjectId },
        { $set: { scheduledDeletionAt: new Date(Date.now() - 60_000) } },
      );

    const cronRes = await http
      .post('/api/v1/internal/cron/account-deletion')
      .set('Authorization', `Bearer ${e2eCronSecret}`)
      .expect(200);
    expect(cronRes.body.data.accountsDeleted).toBe(1);

    const bobAfter = await db.collection('users').findOne({ _id: bobDoc!._id as Types.ObjectId });
    expect(bobAfter).toBeNull();
    const bobProjectsAfter = await db
      .collection('projects')
      .countDocuments({ ownerId: bobDoc!._id as Types.ObjectId });
    expect(bobProjectsAfter).toBe(0);
  });
});
