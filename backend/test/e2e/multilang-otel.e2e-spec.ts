import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import {
  EmailProviderService,
  type EmailSendRequest,
} from '../../src/modules/notifications/email-provider.service.js';
import { createTestMongoServer, stopTestMongoServer } from '../helpers/mongo-memory.js';

describe('Multi-Language OpenTelemetry Platform E2E (Real NestJS + Real MongoDB)', () => {
  let mongod: MongoMemoryServer | undefined;
  let app: INestApplication | undefined;
  let baseUrl: string;
  const sentEmails: EmailSendRequest[] = [];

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
    };
  }

  beforeAll(async () => {
    mongod = await createTestMongoServer();
    process.env.MONGODB_URI = mongod.getUri('ghost_request_multilang_otel_e2e');
    process.env.JWT_ACCESS_SECRET = 'multilang_e2e_access_secret_min_32_chars_01';
    process.env.JWT_REFRESH_SECRET = 'multilang_e2e_refresh_secret_min_32_chars_02';
    process.env.WEBHOOK_ENCRYPTION_KEY = 'multilang_e2e_webhook_key_min_32_chars_03';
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
            messageId: `ml-${sentEmails.length}`,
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
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongod) await stopTestMongoServer(mongod);
  });

  it('reports honest OTLP capabilities and rejects Protobuf/gRPC with 415', async () => {
    const owner = await registerAndLogin('caps@multilang.test', 'Caps Owner');
    const projRes = await request(baseUrl)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'MultiLang Caps', environments: ['production'] })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    const keyRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'OTLP Caps Key' })
      .expect(201);
    const apiKey = keyRes.body.data.secretKey as string;

    const capsRes = await request(baseUrl)
      .get('/api/v1/otel/capabilities')
      .expect(200);
    const caps = capsRes.body.data ?? capsRes.body;
    expect(caps.protocols['otlp-http-json'].supported).toBe(true);
    expect(caps.protocols['otlp-http-protobuf'].supported).toBe(false);
    expect(caps.protocols['otlp-grpc'].supported).toBe(false);
    expect(caps.w3cTraceContext).toBe(true);
    expect(caps.collectorIntegration.supported).toBe(true);
    expect(caps.nativeSdks.map((s: { language: string }) => s.language)).toEqual(
      expect.arrayContaining(['nodejs', 'python', 'browser-webjs', 'go', 'java', 'dotnet', 'php']),
    );
    const goSdk = caps.nativeSdks.find((s: { language: string }) => s.language === 'go');
    expect(goSdk.status).toBe('source_implemented_ci_pending');
    expect(caps.externalOtelOnly).toEqual(
      expect.arrayContaining(['ruby', 'rust', 'kotlin', 'scala', 'elixir']),
    );

    // Reject unsupported direct Protobuf & gRPC payloads with 415
    for (const signalPath of ['traces', 'metrics', 'logs']) {
      await request(baseUrl)
        .post(`/api/v1/otel/v1/${signalPath}`)
        .set('x-api-key', apiKey)
        .set('Content-Type', 'application/x-protobuf')
        .send(Buffer.from([0x08, 0x01]))
        .expect(415);
    }
    await request(baseUrl)
      .post('/api/v1/otel/v1/traces')
      .set('x-api-key', apiKey)
      .set('Content-Type', 'application/grpc')
      .send(Buffer.from([0x00, 0x00]))
      .expect(415);

    // Invalid API key must return 401
    await request(baseUrl)
      .post('/api/v1/otel/v1/traces')
      .set('x-api-key', 'gr_invalid_not_a_real_key')
      .send({ resourceSpans: [] })
      .expect(401);
  });

  it('links a 6-language distributed trace, prioritizes deployment.environment.name, redacts secrets, and isolates tenants', async () => {
    const owner = await registerAndLogin('owner@multilang.test', 'Owner User');
    const outsider = await registerAndLogin('outsider@multilang.test', 'Outsider User');

    const projRes = await request(baseUrl)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Polyglot Platform', environments: ['production', 'staging'] })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    const keyRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Polyglot Key' })
      .expect(201);
    const apiKey = keyRes.body.data.secretKey as string;

    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const baseMs = BigInt(Date.now() - 30_000);
    const ns = (offsetMs: number) => String((baseMs + BigInt(offsetMs)) * 1_000_000n);
    const iso = (offsetMs: number) =>
      new Date(Number(baseMs) + offsetMs).toISOString();
    const leakedSecret = 'sk_live_PolyglotSecretValue777';

    // 1. Node.js (Express/NestJS native SDK) -> Python (native SDK)
    await request(baseUrl)
      .post('/api/v1/ingest/events')
      .set('x-api-key', apiKey)
      .send({
        events: [
          {
            schemaVersion: '1.0',
            eventId: 'evt_node_edge_01',
            traceId,
            spanId: '1000000000000001',
            parentSpanId: null,
            timestamp: iso(0),
            eventType: 'http.request',
            spanKind: 2,
            serviceName: 'node-gateway',
            serviceNamespace: 'edge',
            serviceVersion: '1.0.0',
            serviceInstanceId: 'node-pod-1',
            environment: 'production',
            operationName: 'POST /checkout',
            duration: 240,
            status: 'ok',
            request: { method: 'POST', route: '/checkout', url: '/checkout' },
            response: { statusCode: 200, duration: 240, outcome: 'success' },
            metadata: { sdkLanguage: 'nodejs', framework: 'fastify' },
          },
          {
            schemaVersion: '1.0',
            eventId: 'evt_py_commerce_01',
            traceId,
            spanId: '1000000000000002',
            parentSpanId: '1000000000000001',
            timestamp: iso(15),
            eventType: 'http.request',
            spanKind: 2,
            serviceName: 'python-pricing',
            serviceNamespace: 'commerce',
            serviceVersion: '1.2.0',
            serviceInstanceId: 'py-pod-1',
            environment: 'production',
            operationName: 'POST /price',
            duration: 200,
            status: 'ok',
            request: { method: 'POST', route: '/price', url: '/price' },
            response: { statusCode: 200, duration: 200, outcome: 'success' },
            metadata: { sdkLanguage: 'python', framework: 'fastapi' },
          },
        ],
      })
      .expect(202);

    // 2. Go -> Java (+ Kafka PRODUCER) -> .NET (Kafka CONSUMER + Redis) -> PHP (+ Stripe)
    await request(baseUrl)
      .post('/api/v1/otel/v1/traces')
      .set('x-api-key', apiKey)
      .send({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'go-inventory' } },
                { key: 'service.namespace', value: { stringValue: 'warehouse' } },
                { key: 'service.version', value: { stringValue: '0.9.0' } },
                { key: 'telemetry.sdk.language', value: { stringValue: 'go' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
                { key: 'deployment.environment', value: { stringValue: 'legacy-ignored' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId,
                    spanId: '1000000000000003',
                    parentSpanId: '1000000000000002',
                    name: 'POST /reserve',
                    kind: 2,
                    startTimeUnixNano: ns(30),
                    endTimeUnixNano: ns(190),
                    attributes: [{ key: 'http.response.status_code', value: { intValue: 200 } }],
                  },
                  {
                    traceId,
                    spanId: '1000000000000031',
                    parentSpanId: '1000000000000003',
                    name: 'SELECT stock',
                    kind: 3,
                    startTimeUnixNano: ns(35),
                    endTimeUnixNano: ns(60),
                    attributes: [{ key: 'db.system', value: { stringValue: 'postgresql' } }],
                  },
                ],
              },
            ],
          },
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'java-orders' } },
                { key: 'service.namespace', value: { stringValue: 'commerce' } },
                { key: 'telemetry.sdk.language', value: { stringValue: 'java' } },
                { key: 'framework', value: { stringValue: 'spring-boot' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId,
                    spanId: '1000000000000004',
                    parentSpanId: '1000000000000003',
                    name: 'publish order.confirmed',
                    kind: 4,
                    startTimeUnixNano: ns(70),
                    endTimeUnixNano: ns(100),
                    attributes: [
                      { key: 'messaging.system', value: { stringValue: 'kafka' } },
                      { key: 'messaging.destination.name', value: { stringValue: 'order.confirmed' } },
                    ],
                  },
                ],
              },
            ],
          },
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'dotnet-fulfillment' } },
                { key: 'telemetry.sdk.language', value: { stringValue: 'dotnet' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId,
                    spanId: '1000000000000005',
                    parentSpanId: '1000000000000004',
                    name: 'consume order.confirmed',
                    kind: 5,
                    startTimeUnixNano: ns(105),
                    endTimeUnixNano: ns(170),
                    attributes: [
                      { key: 'messaging.system', value: { stringValue: 'kafka' } },
                      { key: 'messaging.destination.name', value: { stringValue: 'order.confirmed' } },
                    ],
                  },
                  {
                    traceId,
                    spanId: '1000000000000051',
                    parentSpanId: '1000000000000005',
                    name: 'GET fulfillment:cache',
                    kind: 3,
                    startTimeUnixNano: ns(110),
                    endTimeUnixNano: ns(118),
                    attributes: [{ key: 'db.system', value: { stringValue: 'redis' } }],
                  },
                ],
              },
            ],
          },
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'php-billing' } },
                { key: 'telemetry.sdk.language', value: { stringValue: 'php' } },
                { key: 'framework', value: { stringValue: 'laravel' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId,
                    spanId: '1000000000000006',
                    parentSpanId: '1000000000000005',
                    name: 'POST /charge',
                    kind: 2,
                    startTimeUnixNano: ns(120),
                    endTimeUnixNano: ns(165),
                    attributes: [{ key: 'http.response.status_code', value: { intValue: 200 } }],
                  },
                  {
                    traceId,
                    spanId: '1000000000000061',
                    parentSpanId: '1000000000000006',
                    name: 'POST stripe',
                    kind: 3,
                    startTimeUnixNano: ns(125),
                    endTimeUnixNano: ns(160),
                    attributes: [
                      {
                        key: 'url.full',
                        value: {
                          stringValue: `https://api.stripe.com/v1/charges?api_key=${leakedSecret}`,
                        },
                      },
                      { key: 'http.response.status_code', value: { intValue: 200 } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(202);

    // 3. OTLP Metrics & Logs verifying deployment.environment.name precedence + dot-free otelContext + secret redaction
    await request(baseUrl)
      .post('/api/v1/otel/v1/metrics')
      .set('x-api-key', apiKey)
      .send({
        resourceMetrics: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'go-inventory' } },
                { key: 'service.namespace', value: { stringValue: 'warehouse' } },
                { key: 'service.version', value: { stringValue: '0.9.0' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
                { key: 'deployment.environment', value: { stringValue: 'legacy-ignored' } },
              ],
            },
            scopeMetrics: [
              {
                metrics: [
                  {
                    name: 'http.server.request.duration',
                    unit: 'ms',
                    gauge: {
                      dataPoints: [
                        {
                          timeUnixNano: ns(100),
                          asDouble: 42.5,
                          attributes: [{ key: 'http.route', value: { stringValue: '/reserve' } }],
                        },
                      ],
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
      .set('x-api-key', apiKey)
      .send({
        resourceLogs: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'php-billing' } },
                { key: 'service.namespace', value: { stringValue: 'finance' } },
                { key: 'service.version', value: { stringValue: '3.1.0' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
                { key: 'deployment.environment', value: { stringValue: 'legacy-ignored' } },
              ],
            },
            scopeLogs: [
              {
                logRecords: [
                  {
                    timeUnixNano: ns(130),
                    severityText: 'INFO',
                    body: { stringValue: `Stripe call completed key=${leakedSecret}` },
                    traceId,
                    spanId: '1000000000000006',
                    attributes: [
                      { key: 'http.response.status_code', value: { intValue: 200 } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(202);

    // Verify Service Map includes all 6 services + DB/cache/broker/external dependencies with zero duplicates
    const mapRes = await request(baseUrl)
      .get('/api/v1/architecture/map')
      .set('Authorization', `Bearer ${owner.token}`)
      .query({ projectId, environment: 'production', includeInfrastructure: 'false' })
      .expect(200);
    const map = mapRes.body.data;
    const nodeIds = new Set<string>(map.nodes.map((n: { id: string }) => n.id));
    expect(nodeIds.size).toBe(map.nodes.length);
    expect(nodeIds.has('service:edge/node-gateway')).toBe(true);
    expect(nodeIds.has('service:commerce/python-pricing')).toBe(true);
    expect(nodeIds.has('service:warehouse/go-inventory')).toBe(true);
    expect(nodeIds.has('service:commerce/java-orders')).toBe(true);
    expect(nodeIds.has('service:dotnet-fulfillment')).toBe(true);
    expect(nodeIds.has('service:php-billing')).toBe(true);
    expect(nodeIds.has('database:postgresql')).toBe(true);
    expect(nodeIds.has('broker:kafka')).toBe(true);
    expect(nodeIds.has('cache:redis')).toBe(true);
    expect(nodeIds.has('external:api.stripe.com')).toBe(true);
    expect(JSON.stringify(map)).not.toContain(leakedSecret);

    // Verify metrics used deployment.environment.name ('production', NOT 'legacy-ignored')
    const metricsRes = await request(baseUrl)
      .get('/api/v1/otel/metrics')
      .set('Authorization', `Bearer ${owner.token}`)
      .query({ projectId, environment: 'production' })
      .expect(200);
    const metricsBody = metricsRes.body.data ?? metricsRes.body;
    const metricItems = Array.isArray(metricsBody) ? metricsBody : (metricsBody.items ?? []);
    expect(metricItems.length).toBeGreaterThanOrEqual(1);
    expect(metricItems[0].environment).toBe('production');
    expect(JSON.stringify(metricItems)).not.toContain('legacy-ignored');

    // Verify cross-tenant isolation
    await request(baseUrl)
      .get('/api/v1/architecture/map')
      .set('Authorization', `Bearer ${outsider.token}`)
      .query({ projectId })
      .expect(404);
    await request(baseUrl)
      .get('/api/v1/otel/metrics')
      .set('Authorization', `Bearer ${outsider.token}`)
      .query({ projectId })
      .expect(404);
    await request(baseUrl)
      .get(`/api/v1/traces/${traceId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .query({ projectId })
      .expect(404);
  });

  it('preserves span events, links, and statusMessage with redaction, and chunks >100-span OTLP batches under concurrent load', async () => {
    const owner = await registerAndLogin('load@multilang.test', 'Load Owner');
    const projRes = await request(baseUrl)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'OTLP Fidelity & Load', environments: ['production'] })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    const keyRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Load Test Key' })
      .expect(201);
    const apiKey = keyRes.body.data.secretKey as string;

    const baseMs = BigInt(Date.now() - 10_000);
    const ns = (offsetMs: number) => String((baseMs + BigInt(offsetMs)) * 1_000_000n);
    const fidelityTraceId = 'deadbeef00112233445566778899aabb';
    const leakedSecret = 'sk_live_EventSecretLeak999';

    // 1. Verify span events, links, and statusMessage persistence + redaction
    await request(baseUrl)
      .post('/api/v1/otel/v1/traces')
      .set('x-api-key', apiKey)
      .send({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'kafka-consumer' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
              ],
            },
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: fidelityTraceId,
                    spanId: 'aa00000000000001',
                    name: 'process batch',
                    kind: 5,
                    startTimeUnixNano: ns(0),
                    endTimeUnixNano: ns(80),
                    status: { code: 2, message: `Upstream error token=${leakedSecret}` },
                    events: [
                      {
                        name: 'retry.scheduled',
                        timeUnixNano: ns(40),
                        attributes: [
                          { key: 'retry.attempt', value: { intValue: 2 } },
                          { key: 'api_key', value: { stringValue: leakedSecret } },
                        ],
                      },
                    ],
                    links: [
                      {
                        traceId: '11111111222222223333333344444444',
                        spanId: '5555666677778888',
                        traceState: 'congo=t61rcWkgMzE',
                        attributes: [
                          { key: 'messaging.batch', value: { boolValue: true } },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      .expect(202);

    const traceRes = await request(baseUrl)
      .get(`/api/v1/traces/${fidelityTraceId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .query({ projectId })
      .expect(200);
    const tracePayload = traceRes.body.data ?? traceRes.body;
    const spans = tracePayload.spans ?? [];
    expect(spans.length).toBeGreaterThanOrEqual(1);
    const consumerSpan = spans.find((s: { spanId: string }) => s.spanId === 'aa00000000000001');
    expect(consumerSpan.spanEvents).toHaveLength(1);
    expect(consumerSpan.spanEvents[0].name).toBe('retry.scheduled');
    expect(consumerSpan.spanLinks).toHaveLength(1);
    expect(consumerSpan.spanLinks[0].traceId).toBe('11111111222222223333333344444444');
    expect(consumerSpan.statusMessage).toBeTruthy();
    expect(JSON.stringify(consumerSpan)).not.toContain(leakedSecret);

    // 2. Verify >100-span single OTLP batch is chunked automatically (no 413 error)
    const largeBatchSpans = Array.from({ length: 160 }, (_, idx) => ({
      traceId: `loadtrace${String(idx).padStart(23, '0')}`,
      spanId: `sp${String(idx).padStart(14, '0')}`,
      name: `GET /load/${idx}`,
      kind: 2,
      startTimeUnixNano: ns(idx),
      endTimeUnixNano: ns(idx + 5),
      attributes: [{ key: 'http.response.status_code', value: { intValue: 200 } }],
    }));

    const chunkedRes = await request(baseUrl)
      .post('/api/v1/otel/v1/traces')
      .set('x-api-key', apiKey)
      .send({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'load-api' } },
                { key: 'deployment.environment.name', value: { stringValue: 'production' } },
              ],
            },
            scopeSpans: [{ spans: largeBatchSpans }],
          },
        ],
      })
      .expect(202);
    expect(chunkedRes.body.accepted).toBe(160);
    expect(chunkedRes.body.total).toBe(160);

    // 3. Concurrent ingestion load burst (5 parallel batches x 20 spans = 100 spans)
    const burstResults = await Promise.all(
      Array.from({ length: 5 }, (_, b) =>
        request(baseUrl)
          .post('/api/v1/otel/v1/traces')
          .set('x-api-key', apiKey)
          .send({
            resourceSpans: [
              {
                resource: {
                  attributes: [
                    { key: 'service.name', value: { stringValue: 'burst-api' } },
                    { key: 'deployment.environment.name', value: { stringValue: 'production' } },
                  ],
                },
                scopeSpans: [
                  {
                    spans: Array.from({ length: 20 }, (_, i) => ({
                      traceId: `burst${b}t${String(i).padStart(25, '0')}`,
                      spanId: `bs${b}${String(i).padStart(13, '0')}`,
                      name: 'GET /burst',
                      kind: 2,
                      startTimeUnixNano: ns(i),
                      endTimeUnixNano: ns(i + 2),
                    })),
                  },
                ],
              },
            ],
          }),
      ),
    );
    expect(burstResults.every((r) => r.status === 202)).toBe(true);
    const burstAccepted = burstResults.reduce((sum, r) => sum + (r.body.accepted ?? 0), 0);
    expect(burstAccepted).toBe(100);
  });

  it('correlates a 10-framework Ruby/Rust/Kotlin/Scala/Elixir OTLP trace, records errors, redacts secrets, and isolates tenants', async () => {
    const owner = await registerAndLogin('external5@multilang.test', 'External5 Owner');
    const outsider = await registerAndLogin('external5-out@multilang.test', 'External5 Outsider');

    const projRes = await request(baseUrl)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Five Languages OTel', environments: ['production'] })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    const keyRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Five Languages Key' })
      .expect(201);
    const apiKey = keyRes.body.data.secretKey as string;

    const traceId = '99887766554433221100ffeeddccbbaa';
    const baseMs = BigInt(Date.now() - 15_000);
    const ns = (offsetMs: number) => String((baseMs + BigInt(offsetMs)) * 1_000_000n);
    const leakedSecret = 'sk_live_FiveLangSecret999';

    const services = [
      { name: 'rails-api', ns: 'ruby', lang: 'ruby', fw: 'rails', isError: false },
      { name: 'sinatra-api', ns: 'ruby', lang: 'ruby', fw: 'sinatra', isError: false },
      { name: 'actix-api', ns: 'rust', lang: 'rust', fw: 'actix-web', isError: false },
      { name: 'axum-api', ns: 'rust', lang: 'rust', fw: 'axum', isError: false },
      { name: 'ktor-api', ns: 'kotlin', lang: 'kotlin', fw: 'ktor', isError: false },
      { name: 'spring-kotlin-api', ns: 'kotlin', lang: 'kotlin', fw: 'spring-boot', isError: false },
      { name: 'play-api', ns: 'scala', lang: 'scala', fw: 'play', isError: false },
      { name: 'pekko-http-api', ns: 'scala', lang: 'scala', fw: 'pekko-http', isError: false },
      { name: 'phoenix-api', ns: 'elixir', lang: 'elixir', fw: 'phoenix', isError: false },
      { name: 'plug-api', ns: 'elixir', lang: 'elixir', fw: 'plug', isError: true },
    ];

    const resourceSpans = services.map((svc, idx) => {
      const serverSpanId = `20000000000000${String(idx * 2 + 1).padStart(2, '0')}`;
      const parentSpanId = idx === 0 ? undefined : `20000000000000${String((idx - 1) * 2 + 1).padStart(2, '0')}`;
      const childSpanId = `20000000000000${String(idx * 2 + 2).padStart(2, '0')}`;
      return {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: svc.name } },
            { key: 'service.namespace', value: { stringValue: svc.ns } },
            { key: 'service.version', value: { stringValue: '1.0.0' } },
            { key: 'service.instance.id', value: { stringValue: `${svc.name}-pod-1` } },
            { key: 'deployment.environment.name', value: { stringValue: 'production' } },
            { key: 'telemetry.sdk.language', value: { stringValue: svc.lang } },
            { key: 'framework', value: { stringValue: svc.fw } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: `${svc.fw}-otel` },
            spans: [
              {
                traceId,
                spanId: serverSpanId,
                ...(parentSpanId ? { parentSpanId } : {}),
                name: svc.isError ? 'GET /boom' : 'GET /orders/:id',
                kind: 2,
                startTimeUnixNano: ns(idx * 10),
                endTimeUnixNano: ns(idx * 10 + 9),
                status: svc.isError
                  ? { code: 2, message: `Payment timeout api_key=${leakedSecret}` }
                  : { code: 1 },
                attributes: [
                  { key: 'http.request.method', value: { stringValue: 'GET' } },
                  { key: 'http.response.status_code', value: { intValue: svc.isError ? 502 : 200 } },
                  {
                    key: 'url.full',
                    value: { stringValue: `https://internal.local/orders/42?token=${leakedSecret}&page=2` },
                  },
                  { key: 'http.request.header.authorization', value: { stringValue: `Bearer ${leakedSecret}` } },
                ],
                ...(svc.isError
                  ? {
                      events: [
                        {
                          name: 'exception',
                          timeUnixNano: ns(idx * 10 + 8),
                          attributes: [
                            { key: 'exception.type', value: { stringValue: 'RuntimeError' } },
                            { key: 'exception.message', value: { stringValue: `Gateway failed key=${leakedSecret}` } },
                          ],
                        },
                      ],
                    }
                  : {}),
              },
              {
                traceId,
                spanId: childSpanId,
                parentSpanId: serverSpanId,
                name: 'orders.load',
                kind: 1,
                startTimeUnixNano: ns(idx * 10 + 2),
                endTimeUnixNano: ns(idx * 10 + 6),
                status: { code: svc.isError ? 2 : 1 },
                attributes: [{ key: 'order.id', value: { stringValue: '42' } }],
              },
            ],
          },
        ],
      };
    });

    const ingestRes = await request(baseUrl)
      .post('/api/v1/otel/v1/traces')
      .set('x-api-key', apiKey)
      .send({ resourceSpans })
      .expect(202);
    expect(ingestRes.body.accepted).toBe(20);

    // Verify trace correlation, error event, statusMessage, and secret redaction
    const traceRes = await request(baseUrl)
      .get(`/api/v1/traces/${traceId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .query({ projectId })
      .expect(200);
    const traceBody = traceRes.body.data ?? traceRes.body;
    const spans = traceBody.spans ?? [];
    expect(spans).toHaveLength(20);
    expect(JSON.stringify(spans)).not.toContain(leakedSecret);

    const errSpan = spans.find((s: { serviceName: string; operationName: string }) => s.serviceName === 'plug-api' && s.operationName === 'GET /boom');
    expect(errSpan).toBeTruthy();
    expect(errSpan.status).toBe('error');
    expect(errSpan.statusMessage).toBeTruthy();

    // Verify all 10 framework services appear on the Service Map
    const mapRes = await request(baseUrl)
      .get('/api/v1/architecture/map')
      .set('Authorization', `Bearer ${owner.token}`)
      .query({ projectId, environment: 'production', includeInfrastructure: 'false' })
      .expect(200);
    const nodeIds = new Set<string>(mapRes.body.data.nodes.map((n: { id: string }) => n.id));
    for (const svc of services) {
      expect(nodeIds.has(`service:${svc.ns}/${svc.name}`)).toBe(true);
    }
    expect(JSON.stringify(mapRes.body.data)).not.toContain(leakedSecret);

    // Verify strict tenant isolation
    await request(baseUrl)
      .get(`/api/v1/traces/${traceId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .query({ projectId })
      .expect(404);
    await request(baseUrl)
      .get('/api/v1/architecture/map')
      .set('Authorization', `Bearer ${outsider.token}`)
      .query({ projectId })
      .expect(404);
  });
});

