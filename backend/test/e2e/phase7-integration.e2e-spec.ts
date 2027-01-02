import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Connection } from 'mongoose';
import { Types } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import {
  EmailProviderService,
  type EmailSendRequest,
} from '../../src/modules/notifications/email-provider.service.js';
import { SyntheticsService } from '../../src/modules/synthetics/synthetics.service.js';
import { createTestMongoServer, stopTestMongoServer } from '../helpers/mongo-memory.js';

describe('Phase 7 Full Integration (Real NestJS + Real MongoDB)', () => {
  let mongod: MongoMemoryServer | undefined;
  let app: INestApplication | undefined;
  let baseUrl: string;
  let db: Connection;
  let syntheticsService: SyntheticsService;
  const sentEmails: EmailSendRequest[] = [];
  const cronSecret = 'phase7_e2e_cron_secret_min_32_chars_0001';

  async function registerAndLogin(email: string, name: string) {
    const password = 'StrongPassword!123';
    await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ email, name, password })
      .expect(201);

    const verifyEmail = [...sentEmails]
      .reverse()
      .find((m) => m.to.toLowerCase() === email.toLowerCase() && /verification/i.test(m.subject));
    const codeMatch = verifyEmail?.text.match(/\b(\d{6})\b/);
    expect(codeMatch).toBeTruthy();

    await request(baseUrl)
      .post('/api/v1/auth/verify-email')
      .send({ email, code: codeMatch![1] })
      .expect(200);

    const loginRes = await request(baseUrl)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);

    return {
      token: loginRes.body.data.accessToken as string,
      userId: loginRes.body.data.user.id as string,
      email,
    };
  }

  beforeAll(async () => {
    mongod = await createTestMongoServer();
    process.env.MONGODB_URI = mongod.getUri('ghost_request_phase7_e2e');
    process.env.JWT_ACCESS_SECRET = 'phase7_e2e_access_secret_min_32_chars_0001';
    process.env.JWT_REFRESH_SECRET = 'phase7_e2e_refresh_secret_min_32_chars_0002';
    process.env.WEBHOOK_ENCRYPTION_KEY = 'phase7_e2e_webhook_enc_key_min_32_chars_0003';
    process.env.CRON_SECRET = cronSecret;
    process.env.SYNTHETICS_ENABLED = 'false';
    process.env.THROTTLE_LIMIT = '500';
    process.env.AUTH_THROTTLE_LIMIT = '200';
    process.env.INGEST_THROTTLE_LIMIT = '500';
    process.env.SWAGGER_ENABLED = 'false';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailProviderService)
      .useValue({
        isConfigured: () => true,
        sendEmail: async (req: EmailSendRequest) => {
          sentEmails.push(req);
          return {
            configured: true,
            sent: true,
            skipped: false,
            messageId: `p7-${sentEmails.length}`,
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
    db = moduleRef.get<Connection>(getConnectionToken());
    syntheticsService = moduleRef.get<SyntheticsService>(SyntheticsService);

    // Deterministic public DNS & safe HTTP response for synthetic probe execution
    syntheticsService.setTransportForTesting(
      async (hostname) => {
        if (hostname === 'rebind.bad.example') {
          return [{ address: '127.0.0.1', family: 4 }];
        }
        return [{ address: '93.184.216.34', family: 4 }];
      },
      async () => ({ status: 200, location: null }),
    );
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongod) await stopTestMongoServer(mongod);
  });

  it('verifies all Phase 7 features end-to-end against real MongoDB with strict isolation', async () => {
    const owner = await registerAndLogin('owner@phase7.test', 'Owner User');
    const admin = await registerAndLogin('admin@phase7.test', 'Admin User');
    const dev = await registerAndLogin('dev@phase7.test', 'Dev User');
    const outsider = await registerAndLogin('outsider@phase7.test', 'Outsider User');

    // --- Feature 7: Team Management & Secure Email Invites ---
    const orgRes = await request(baseUrl)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Platform SRE', description: 'Production team' })
      .expect(201);
    const orgId = orgRes.body.data.id as string;

    // Invite ADMIN -> emailed securely, raw token MUST NOT be returned in API response
    const adminInviteRes = await request(baseUrl)
      .post(`/api/v1/organizations/${orgId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ email: admin.email, role: 'ADMIN' })
      .expect(201);
    expect(adminInviteRes.body.data.emailSent).toBe(true);
    expect(adminInviteRes.body.data.inviteToken).toBeUndefined();

    const adminInviteEmail = [...sentEmails]
      .reverse()
      .find((m) => m.to === admin.email && /invitation/i.test(m.subject));
    const adminTokenMatch = adminInviteEmail?.text.match(/grinv_[A-Za-z0-9_-]+/);
    expect(adminTokenMatch).toBeTruthy();

    // Outsider cannot accept Admin's invite (email mismatch -> 403)
    await request(baseUrl)
      .post('/api/v1/organizations/invites/accept')
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ token: adminTokenMatch![0] })
      .expect(403);

    // Admin accepts once -> 200; replay -> 400
    await request(baseUrl)
      .post('/api/v1/organizations/invites/accept')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ token: adminTokenMatch![0] })
      .expect(200);
    await request(baseUrl)
      .post('/api/v1/organizations/invites/accept')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ token: adminTokenMatch![0] })
      .expect(400);

    // Invite DEVELOPER
    await request(baseUrl)
      .post(`/api/v1/organizations/${orgId}/invites`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ email: dev.email, role: 'DEVELOPER' })
      .expect(201);
    const devInviteEmail = [...sentEmails]
      .reverse()
      .find((m) => m.to === dev.email && /invitation/i.test(m.subject));
    const devToken = devInviteEmail!.text.match(/grinv_[A-Za-z0-9_-]+/)![0];
    await request(baseUrl)
      .post('/api/v1/organizations/invites/accept')
      .set('Authorization', `Bearer ${dev.token}`)
      .send({ token: devToken })
      .expect(200);

    // ADMIN cannot invite another ADMIN
    await request(baseUrl)
      .post(`/api/v1/organizations/${orgId}/invites`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ email: 'extra@phase7.test', role: 'ADMIN' })
      .expect(403);

    // Audit log recorded
    const auditRes = await request(baseUrl)
      .get(`/api/v1/organizations/${orgId}/audit-logs`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(auditRes.body.data.items.length).toBeGreaterThanOrEqual(4);

    // --- Feature 8: Multi-Project, Health Summary & Org API Key RBAC ---
    const projRes = await request(baseUrl)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Checkout Service',
        organizationId: orgId,
        environments: ['production', 'staging'],
      })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    // Non-owner cannot unlink project from org
    await request(baseUrl)
      .patch(`/api/v1/projects/${projectId}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ organizationId: null })
      .expect(403);

    // DEVELOPER cannot list or generate API keys (ADMIN+ required)
    await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/api-keys`)
      .set('Authorization', `Bearer ${dev.token}`)
      .expect(403);
    await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({ name: 'Dev forbidden key' })
      .expect(403);

    // ADMIN CAN generate, list, and rotate API keys on shared org project
    const keyRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ name: 'OTel Key' })
      .expect(201);
    const firstKeyId = keyRes.body.data.apiKey.id as string;
    const firstRawKey = keyRes.body.data.secretKey as string;

    const rotateRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys/${firstKeyId}/rotate`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    const activeRawKey = rotateRes.body.data.newKey.secretKey as string;

    // Old rotated key is immediately rejected (401)
    await request(baseUrl)
      .post('/api/v1/otel/v1/logs')
      .set('x-api-key', firstRawKey)
      .send({ resourceLogs: [] })
      .expect(401);

    // --- Feature 1: OpenTelemetry OTLP/HTTP JSON Ingestion ---
    const nowNs = String(BigInt(Date.now()) * 1_000_000n);
    const endNs = String((BigInt(Date.now()) + 120n) * 1_000_000n);

    await request(baseUrl)
      .post('/api/v1/otel/v1/traces')
      .set('x-api-key', activeRawKey)
      .send({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'checkout-api' } },
                { key: 'deployment.environment', value: { stringValue: 'production' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
                    spanId: '00f067aa0ba902b7',
                    name: 'POST /checkout',
                    startTimeUnixNano: nowNs,
                    endTimeUnixNano: endNs,
                    status: { code: 1 },
                    attributes: [
                      { key: 'http.method', value: { stringValue: 'POST' } },
                      { key: 'http.route', value: { stringValue: '/checkout' } },
                      { key: 'http.status_code', value: { intValue: '200' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(202);

    await request(baseUrl)
      .post('/api/v1/otel/v1/metrics')
      .set('x-api-key', activeRawKey)
      .send({
        resourceMetrics: [
          {
            resource: {
              attributes: [{ key: 'service.name', value: { stringValue: 'checkout-api' } }],
            },
            scopeMetrics: [
              {
                metrics: [
                  {
                    name: 'http.server.request_count',
                    sum: {
                      dataPoints: [{ timeUnixNano: nowNs, asInt: '42' }],
                    },
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(202);

    await request(baseUrl)
      .post('/api/v1/otel/v1/logs')
      .set('x-api-key', activeRawKey)
      .send({
        resourceLogs: [
          {
            resource: {
              attributes: [{ key: 'service.name', value: { stringValue: 'checkout-api' } }],
            },
            scopeLogs: [
              {
                logRecords: [
                  {
                    timeUnixNano: nowNs,
                    severityNumber: 17,
                    body: { stringValue: 'Gateway failed with key sk-1234567890abcdefghijklmnop' },
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(202);

    const metricsRes = await request(baseUrl)
      .get(`/api/v1/otel/metrics?projectId=${projectId}`)
      .set('Authorization', `Bearer ${dev.token}`)
      .expect(200);
    expect(metricsRes.body.data.items.length).toBeGreaterThanOrEqual(1);

    // --- Feature 2: Python SDK Wire Envelope Compatibility ---
    await request(baseUrl)
      .post('/api/v1/ingest/events')
      .set('x-api-key', activeRawKey)
      .send({
        events: [
          {
            schemaVersion: '1.0',
            eventId: 'evt_python_compat_01',
            traceId: 'a'.repeat(32),
            spanId: 'b'.repeat(16),
            parentSpanId: null,
            timestamp: new Date().toISOString(),
            eventType: 'http.request',
            serviceName: 'python-billing',
            environment: 'production',
            operationName: 'GET /health',
            duration: 28,
            status: 'ok',
            request: { method: 'GET', route: '/health', url: '/health' },
            response: { statusCode: 200, duration: 28, outcome: 'success' },
          },
        ],
      })
      .expect(202);

    // Project health summary reflects real ingested traces & active keys
    const summaryRes = await request(baseUrl)
      .get('/api/v1/projects/summary')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    const projSummary = (summaryRes.body.data as Array<Record<string, unknown>>).find(
      (p) => p.id === projectId,
    );
    expect(projSummary).toBeDefined();
    expect(Number(projSummary!.traces24h)).toBeGreaterThanOrEqual(2);
    expect(projSummary!.activeApiKeys).toBe(1);
    expect(projSummary!.role).toBe('ADMIN');

    // --- Features 3 & 4: Synthetic Monitoring, Uptime & External Cron ---
    // SSRF & DNS rebinding rejected
    await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/synthetics`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({ name: 'Local probe', url: 'http://127.0.0.1:4000/health' })
      .expect(400);
    await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/synthetics`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({ name: 'Rebind probe', url: 'https://rebind.bad.example/health' })
      .expect(400);

    const checkRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/synthetics`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({
        name: 'Public Status Probe',
        url: 'https://status.example.com/health',
        expectedStatus: 200,
        headers: { 'X-Probe-Secret': 'super-secret-header-value' },
      })
      .expect(201);
    const checkId = checkRes.body.data.id as string;
    expect(checkRes.body.data.headerNames).toEqual(['X-Probe-Secret']);
    expect(JSON.stringify(checkRes.body.data)).not.toContain('super-secret-header-value');

    // Protected external cron endpoint
    await request(baseUrl).post('/api/v1/internal/cron/synthetics').expect(401);
    const cronRes = await request(baseUrl)
      .post('/api/v1/internal/cron/synthetics')
      .set('Authorization', `Bearer ${cronSecret}`)
      .expect(200);
    expect(cronRes.body.data.executed).toBe(1);

    const uptimeRes = await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/synthetics/uptime`)
      .set('Authorization', `Bearer ${dev.token}`)
      .expect(200);
    expect(uptimeRes.body.data.overallStatus).toBe('up');
    expect(uptimeRes.body.data.overallUptime24h).toBe(100);

    // --- Feature 5: SLO / SLA Monitoring ---
    const sloAvailRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/slos`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({
        name: 'Checkout Availability',
        type: 'availability',
        source: 'traces',
        window: '24h',
        serviceName: 'checkout-api',
        targetPercent: 99.9,
      })
      .expect(201);
    expect(sloAvailRes.body.data.evaluation.status).toBe('compliant');
    expect(sloAvailRes.body.data.evaluation.totalSamples).toBeGreaterThanOrEqual(1);

    const sloEmptyRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/slos`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({
        name: 'Missing Service SLO',
        type: 'latency',
        source: 'traces',
        window: '24h',
        serviceName: 'non-existent-service',
        targetLatencyMs: 200,
      })
      .expect(201);
    expect(sloEmptyRes.body.data.evaluation.status).toBe('insufficient_data');

    // --- Feature 6: Cost Intelligence ---
    await request(baseUrl)
      .put(`/api/v1/projects/${projectId}/costs/pricing`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        inputUsdPerMillion: 0.5,
        outputUsdPerMillion: 1.5,
        sourceLabel: 'Integration rate card',
      })
      .expect(200);
    await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/costs/usage`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        serviceName: 'checkout-api',
        inputTokens: 1_000_000,
        outputTokens: 500_000,
      })
      .expect(201);
    await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/costs/usage`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({
        provider: 'custom',
        model: 'unpriced',
        inputTokens: 1000,
        outputTokens: 500,
      })
      .expect(201);

    const costRes = await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/costs?days=30`)
      .set('Authorization', `Bearer ${dev.token}`)
      .expect(200);
    expect(costRes.body.data.actualCostUsd).toBeNull();
    expect(costRes.body.data.estimatedCostUsd).toBeCloseTo(1.25, 5);
    expect(costRes.body.data.unpricedTokens).toBe(1500);

    // --- Feature 9: Custom Dashboards ---
    const dashRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/dashboards`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({
        name: 'Executive SRE Board',
        timeRange: '24h',
        widgets: [
          { id: 'w1', type: 'traces', title: 'Traces', order: 0, width: 'half' },
          { id: 'w2', type: 'uptime', title: 'Uptime', order: 1, width: 'half' },
          { id: 'w3', type: 'ai_cost', title: 'AI Cost', order: 2, width: 'full' },
        ],
      })
      .expect(201);
    const dashId = dashRes.body.data.id as string;

    const dashDataRes = await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/dashboards/${dashId}/data`)
      .set('Authorization', `Bearer ${dev.token}`)
      .expect(200);
    expect(dashDataRes.body.data.widgetData.w1).toBeDefined();
    expect(dashDataRes.body.data.widgetData.w2).toBeDefined();
    expect(dashDataRes.body.data.widgetData.w3).toBeDefined();

    // --- Feature 10: Security Intelligence ---
    const now = new Date();
    await db.db!.collection('traces').insertMany(
      Array.from({ length: 12 }, (_, idx) => ({
        projectId: new Types.ObjectId(projectId),
        traceId: `sec${String(idx).padStart(29, '0')}`,
        serviceName: 'auth-api',
        operationName: 'POST /auth/login',
        statusCode: 401,
        status: 'error',
        durationMs: 15,
        startedAt: now,
        endedAt: now,
      })),
    );
    await db.db!.collection('logs').insertOne({
      projectId: new Types.ObjectId(projectId),
      serviceName: 'billing-api',
      level: 'error',
      message: 'Failed auth with leaked token sk-998877665544332211aabbcc',
      timestamp: now,
    });

    const analyzeRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/security/analyze?windowHours=24`)
      .set('Authorization', `Bearer ${dev.token}`)
      .expect(200);
    expect(analyzeRes.body.data.findingsCreatedOrUpdated).toBe(2);

    const findingsRes = await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/security/findings`)
      .set('Authorization', `Bearer ${dev.token}`)
      .expect(200);
    const findingsText = JSON.stringify(findingsRes.body.data.items);
    expect(findingsText).not.toContain('sk-998877665544332211aabbcc');

    const findingId = findingsRes.body.data.items[0].id as string;
    await request(baseUrl)
      .patch(`/api/v1/projects/${projectId}/security/findings/${findingId}/status`)
      .set('Authorization', `Bearer ${dev.token}`)
      .send({ status: 'investigating' })
      .expect(200);

    // --- Cross-Org / Cross-Project Isolation ---
    await request(baseUrl)
      .get(`/api/v1/organizations/${orgId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/synthetics`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/slos`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/costs`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/dashboards`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/projects/${projectId}/security/findings`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(404);

    expect(checkId).toBeTruthy();
  });
});
