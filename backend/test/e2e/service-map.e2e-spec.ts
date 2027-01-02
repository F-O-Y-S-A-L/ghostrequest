import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import cookieParser from "cookie-parser";
import express from "express";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { AppModule } from "../../src/app.module.js";
import {
  EmailProviderService,
  type EmailSendRequest,
} from "../../src/modules/notifications/email-provider.service.js";
import {
  createTestMongoServer,
  stopTestMongoServer,
} from "../helpers/mongo-memory.js";

describe("Application Service Map E2E (Real NestJS + Real MongoDB)", () => {
  let mongod: MongoMemoryServer | undefined;
  let app: INestApplication | undefined;
  let baseUrl: string;
  const sentEmails: EmailSendRequest[] = [];

  async function registerAndLogin(email: string, name: string) {
    const password = "StrongPassword!123";
    await request(baseUrl)
      .post("/api/v1/auth/register")
      .send({ email, name, password })
      .expect(201);

    const verifyEmail = [...sentEmails]
      .reverse()
      .find(
        (m) =>
          m.to.toLowerCase() === email.toLowerCase() &&
          /verification/i.test(m.subject),
      );
    const codeMatch = verifyEmail?.text.match(/\b(\d{6})\b/);
    expect(codeMatch).toBeTruthy();

    await request(baseUrl)
      .post("/api/v1/auth/verify-email")
      .send({ email, code: codeMatch![1] })
      .expect(200);

    const loginRes = await request(baseUrl)
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);

    return {
      token: loginRes.body.data.accessToken as string,
      userId: loginRes.body.data.user.id as string,
    };
  }

  beforeAll(async () => {
    mongod = await createTestMongoServer();
    process.env.MONGODB_URI = mongod.getUri("ghost_request_servicemap_e2e");
    process.env.JWT_ACCESS_SECRET =
      "svcmap_e2e_access_secret_min_32_chars_0001";
    process.env.JWT_REFRESH_SECRET =
      "svcmap_e2e_refresh_secret_min_32_chars_0002";
    process.env.WEBHOOK_ENCRYPTION_KEY =
      "svcmap_e2e_webhook_enc_key_min_32_chars_0003";
    process.env.SYNTHETICS_ENABLED = "false";
    process.env.THROTTLE_LIMIT = "500";
    process.env.AUTH_THROTTLE_LIMIT = "200";
    process.env.INGEST_THROTTLE_LIMIT = "500";
    process.env.SWAGGER_ENABLED = "false";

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
            messageId: `sm-${sentEmails.length}`,
          };
        },
      })
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    app.use(express.json({ limit: 512 * 1024 }));
    app.use(cookieParser());
    app.setGlobalPrefix("api/v1", {
      exclude: ["health", "health/live", "health/ready"],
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
    await app.listen(0, "127.0.0.1");
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (app) await app.close();
    if (mongod) await stopTestMongoServer(mongod);
  });

  it("discovers accurate OTel topology, prevents duplicates, redacts secrets, and enforces tenant isolation", async () => {
    const owner = await registerAndLogin("owner@svcmap.test", "Owner User");
    const outsider = await registerAndLogin(
      "outsider@svcmap.test",
      "Outsider User",
    );

    const projRes = await request(baseUrl)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ name: "OTel Map Project", environments: ["production"] })
      .expect(201);
    const projectId = projRes.body.data.id as string;

    const keyRes = await request(baseUrl)
      .post(`/api/v1/projects/${projectId}/api-keys`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ name: "OTLP Test Key" })
      .expect(201);
    const apiKey = keyRes.body.data.secretKey as string;

    const baseMs = BigInt(Date.now() - 60_000);
    const ns = (offsetMs: number) =>
      String((baseMs + BigInt(offsetMs)) * 1_000_000n);
    const traceId = "abcdef1234567890abcdef1234567890";
    const leakedSecret = "sk_" + "live_SuperSecretTokenValue999";

    const otlpPayload = {
      resourceSpans: [
        // 1. Frontend SPA (correlated parent)
        {
          resource: {
            attributes: [
              { key: "service.name", value: { stringValue: "web-storefront" } },
              {
                key: "telemetry.sdk.language",
                value: { stringValue: "webjs" },
              },
              { key: "framework", value: { stringValue: "react" } },
              {
                key: "deployment.environment",
                value: { stringValue: "production" },
              },
            ],
          },
          scopeSpans: [
            {
              spans: [
                {
                  traceId,
                  spanId: "fe01",
                  name: "checkout click",
                  kind: 3,
                  startTimeUnixNano: ns(0),
                  endTimeUnixNano: ns(180),
                },
              ],
            },
          ],
        },
        // 2. checkout/orders-api instance A (NestJS + K8s + Cloud)
        {
          resource: {
            attributes: [
              { key: "service.namespace", value: { stringValue: "checkout" } },
              { key: "service.name", value: { stringValue: "orders-api" } },
              { key: "service.version", value: { stringValue: "1.4.0" } },
              {
                key: "service.instance.id",
                value: { stringValue: "orders-pod-1" },
              },
              {
                key: "telemetry.sdk.language",
                value: { stringValue: "nodejs" },
              },
              { key: "framework", value: { stringValue: "nestjs" } },
              { key: "k8s.cluster.name", value: { stringValue: "prod-eks" } },
              {
                key: "k8s.namespace.name",
                value: { stringValue: "checkout-ns" },
              },
              { key: "cloud.provider", value: { stringValue: "aws" } },
              { key: "cloud.region", value: { stringValue: "us-east-1" } },
              {
                key: "deployment.environment",
                value: { stringValue: "production" },
              },
            ],
          },
          scopeSpans: [
            {
              spans: [
                {
                  traceId,
                  spanId: "ord01",
                  parentSpanId: "fe01",
                  name: "POST /orders",
                  kind: 2,
                  startTimeUnixNano: ns(10),
                  endTimeUnixNano: ns(160),
                  attributes: [
                    {
                      key: "http.request.method",
                      value: { stringValue: "POST" },
                    },
                    { key: "http.route", value: { stringValue: "/orders" } },
                    {
                      key: "http.response.status_code",
                      value: { intValue: 201 },
                    },
                  ],
                },
                {
                  traceId,
                  spanId: "ord-mongo",
                  parentSpanId: "ord01",
                  name: "orders.insertOne",
                  kind: 3,
                  startTimeUnixNano: ns(20),
                  endTimeUnixNano: ns(45),
                  attributes: [
                    { key: "db.system", value: { stringValue: "mongodb" } },
                  ],
                },
                {
                  traceId,
                  spanId: "ord-redis",
                  parentSpanId: "ord01",
                  name: "GET cart:42",
                  kind: 3,
                  startTimeUnixNano: ns(46),
                  endTimeUnixNano: ns(52),
                  attributes: [
                    { key: "db.system", value: { stringValue: "redis" } },
                  ],
                },
                {
                  traceId,
                  spanId: "ord-kafka",
                  parentSpanId: "ord01",
                  name: "orders.created send",
                  kind: 4, // PRODUCER
                  startTimeUnixNano: ns(55),
                  endTimeUnixNano: ns(70),
                  attributes: [
                    {
                      key: "messaging.system",
                      value: { stringValue: "kafka" },
                    },
                    {
                      key: "messaging.destination.name",
                      value: { stringValue: "orders.created" },
                    },
                  ],
                },
                // INTERNAL span with URL — MUST NOT create outbound edge
                {
                  traceId,
                  spanId: "ord-internal",
                  parentSpanId: "ord01",
                  name: "serialize-dto",
                  kind: 1, // INTERNAL
                  startTimeUnixNano: ns(71),
                  endTimeUnixNano: ns(75),
                  attributes: [
                    {
                      key: "url.full",
                      value: {
                        stringValue: "https://ghost-internal.invalid/never",
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
        // 3. checkout/orders-api instance B (must collapse into same logical node!)
        {
          resource: {
            attributes: [
              { key: "service.namespace", value: { stringValue: "checkout" } },
              { key: "service.name", value: { stringValue: "orders-api" } },
              { key: "service.version", value: { stringValue: "1.4.1" } },
              {
                key: "service.instance.id",
                value: { stringValue: "orders-pod-2" },
              },
              {
                key: "telemetry.sdk.language",
                value: { stringValue: "nodejs" },
              },
              { key: "framework", value: { stringValue: "nestjs" } },
              {
                key: "deployment.environment",
                value: { stringValue: "production" },
              },
            ],
          },
          scopeSpans: [
            {
              spans: [
                {
                  traceId: "trace-ord-instance-2",
                  spanId: "ord02",
                  name: "GET /orders/health",
                  kind: 2,
                  startTimeUnixNano: ns(200),
                  endTimeUnixNano: ns(240),
                  attributes: [
                    {
                      key: "http.request.method",
                      value: { stringValue: "GET" },
                    },
                    {
                      key: "http.route",
                      value: { stringValue: "/orders/health" },
                    },
                    {
                      key: "http.response.status_code",
                      value: { intValue: 200 },
                    },
                  ],
                },
              ],
            },
          ],
        },
        // 4. Same service.name in DIFFERENT namespace (billing/orders-api)
        {
          resource: {
            attributes: [
              { key: "service.namespace", value: { stringValue: "billing" } },
              { key: "service.name", value: { stringValue: "orders-api" } },
              {
                key: "telemetry.sdk.language",
                value: { stringValue: "python" },
              },
              { key: "framework", value: { stringValue: "fastapi" } },
              {
                key: "deployment.environment",
                value: { stringValue: "production" },
              },
            ],
          },
          scopeSpans: [
            {
              spans: [
                {
                  traceId,
                  spanId: "bil01",
                  parentSpanId: "ord-kafka",
                  name: "orders.created receive",
                  kind: 5, // CONSUMER
                  startTimeUnixNano: ns(75),
                  endTimeUnixNano: ns(150),
                  attributes: [
                    {
                      key: "messaging.system",
                      value: { stringValue: "kafka" },
                    },
                    {
                      key: "messaging.destination.name",
                      value: { stringValue: "orders.created" },
                    },
                  ],
                },
                {
                  traceId,
                  spanId: "bil-pg",
                  parentSpanId: "bil01",
                  name: "INSERT invoices",
                  kind: 3,
                  startTimeUnixNano: ns(80),
                  endTimeUnixNano: ns(105),
                  attributes: [
                    { key: "db.system", value: { stringValue: "postgresql" } },
                  ],
                },
                {
                  traceId,
                  spanId: "bil-openai",
                  parentSpanId: "bil01",
                  name: "POST openai",
                  kind: 3,
                  startTimeUnixNano: ns(106),
                  endTimeUnixNano: ns(130),
                  attributes: [
                    {
                      key: "url.full",
                      value: {
                        stringValue: `https://api.openai.com/v1/chat/completions?api_key=${leakedSecret}`,
                      },
                    },
                    {
                      key: "http.response.status_code",
                      value: { intValue: 200 },
                    },
                  ],
                },
                {
                  traceId,
                  spanId: "bil-stripe",
                  parentSpanId: "bil01",
                  name: "POST stripe",
                  kind: 3,
                  startTimeUnixNano: ns(131),
                  endTimeUnixNano: ns(148),
                  status: {
                    code: 2,
                    message: `Stripe auth failed api_key=${leakedSecret}`,
                  },
                  attributes: [
                    {
                      key: "url.full",
                      value: {
                        stringValue: "https://api.stripe.com/v1/charges",
                      },
                    },
                    {
                      key: "http.response.status_code",
                      value: { intValue: 500 },
                    },
                  ],
                  events: [
                    {
                      name: "exception",
                      attributes: [
                        {
                          key: "exception.type",
                          value: { stringValue: "StripeError" },
                        },
                        {
                          key: "exception.message",
                          value: { stringValue: `Invalid key ${leakedSecret}` },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        // 5. Missing service.name span -> must emit data quality warning, never fabricate name
        {
          resource: {
            attributes: [
              {
                key: "deployment.environment",
                value: { stringValue: "production" },
              },
            ],
          },
          scopeSpans: [
            {
              spans: [
                {
                  traceId: "trace-missing-svc",
                  spanId: "miss01",
                  name: "GET /mystery",
                  kind: 2,
                  startTimeUnixNano: ns(300),
                  endTimeUnixNano: ns(320),
                  attributes: [
                    {
                      key: "http.response.status_code",
                      value: { intValue: 200 },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const ingestRes = await request(baseUrl)
      .post("/api/v1/otel/v1/traces")
      .set("x-api-key", apiKey)
      .send(otlpPayload)
      .expect(202);
    expect(ingestRes.body.protobufSupported).toBe(false);
    expect(ingestRes.body.grpcSupported).toBe(false);
    expect(ingestRes.body.accepted).toBeGreaterThanOrEqual(11);

    // Default map hides infrastructure nodes
    const mapRes = await request(baseUrl)
      .get("/api/v1/architecture/map")
      .set("Authorization", `Bearer ${owner.token}`)
      .query({
        projectId,
        environment: "production",
        includeInfrastructure: "false",
      })
      .expect(200);

    const map = mapRes.body.data;
    const nodeIds = new Set<string>(map.nodes.map((n: { id: string }) => n.id));
    expect(nodeIds.size).toBe(map.nodes.length); // Zero duplicate nodes

    // Both namespaced services coexist independently
    expect(nodeIds.has("frontend:web-storefront")).toBe(true);
    expect(nodeIds.has("service:checkout/orders-api")).toBe(true);
    expect(nodeIds.has("service:billing/orders-api")).toBe(true);
    expect(nodeIds.has("database:mongodb")).toBe(true);
    expect(nodeIds.has("cache:redis")).toBe(true);
    expect(nodeIds.has("broker:kafka")).toBe(true);
    expect(nodeIds.has("database:postgresql")).toBe(true);
    expect(nodeIds.has("external:api.openai.com")).toBe(true);
    expect(nodeIds.has("external:api.stripe.com")).toBe(true);

    // INTERNAL span URL must NEVER appear
    expect(nodeIds.has("external:ghost-internal.invalid")).toBe(false);
    // Infrastructure nodes hidden when includeInfrastructure=false
    expect(
      map.nodes.some((n: { kind: string }) => n.kind === "infrastructure"),
    ).toBe(false);

    // Two instances collapsed onto one logical node
    const checkoutNode = map.nodes.find(
      (n: { id: string }) => n.id === "service:checkout/orders-api",
    );
    expect(checkoutNode.instanceCount).toBe(2);
    expect(checkoutNode.instances).toEqual(
      expect.arrayContaining(["orders-pod-1", "orders-pod-2"]),
    );
    expect(checkoutNode.versions).toEqual(
      expect.arrayContaining(["1.4.0", "1.4.1"]),
    );
    expect(checkoutNode.technology).toBe("nestjs");
    expect(checkoutNode.p50LatencyMs).not.toBeNull();
    expect(checkoutNode.p95LatencyMs).not.toBeNull();
    expect(checkoutNode.p99LatencyMs).not.toBeNull();

    // Missing service.name warning present
    const unknownNode = map.nodes.find(
      (n: { name: string }) => n.name === "unknown-service",
    );
    expect(unknownNode).toBeDefined();
    expect(unknownNode.dataQualityWarnings?.length).toBeGreaterThan(0);

    // Edge assertions: frontend -> checkout, producer -> kafka -> consumer (no bypass edge!)
    const edgeKeys = new Set<string>(
      map.edges.map(
        (e: { sourceId: string; targetId: string }) =>
          `${e.sourceId}->${e.targetId}`,
      ),
    );
    expect(edgeKeys.size).toBe(map.edges.length); // Zero duplicate edges
    expect(
      edgeKeys.has("frontend:web-storefront->service:checkout/orders-api"),
    ).toBe(true);
    expect(edgeKeys.has("service:checkout/orders-api->broker:kafka")).toBe(
      true,
    );
    expect(edgeKeys.has("broker:kafka->service:billing/orders-api")).toBe(true);
    expect(
      edgeKeys.has("service:checkout/orders-api->service:billing/orders-api"),
    ).toBe(false);

    // Secret must NEVER leak anywhere in map response
    expect(JSON.stringify(map)).not.toContain(leakedSecret);

    // includeInfrastructure=true reveals K8s and Cloud nodes
    const infraRes = await request(baseUrl)
      .get("/api/v1/architecture/map")
      .set("Authorization", `Bearer ${owner.token}`)
      .query({
        projectId,
        environment: "production",
        includeInfrastructure: "true",
      })
      .expect(200);
    expect(
      infraRes.body.data.nodes.some(
        (n: { kind: string }) => n.kind === "infrastructure",
      ),
    ).toBe(true);

    // Server-side filters: kind=broker, search=openai
    const brokerRes = await request(baseUrl)
      .get("/api/v1/architecture/map")
      .set("Authorization", `Bearer ${owner.token}`)
      .query({ projectId, kind: "broker" })
      .expect(200);
    expect(
      brokerRes.body.data.nodes.every(
        (n: { kind: string }) => n.kind === "broker",
      ),
    ).toBe(true);
    expect(brokerRes.body.data.nodes).toHaveLength(1);

    const searchRes = await request(baseUrl)
      .get("/api/v1/architecture/map")
      .set("Authorization", `Bearer ${owner.token}`)
      .query({ projectId, search: "openai" })
      .expect(200);
    expect(searchRes.body.data.nodes).toHaveLength(1);
    expect(searchRes.body.data.nodes[0].name).toBe("api.openai.com");

    // Service detail endpoint returns infrastructure, instances, versions, recentErrors
    const detailRes = await request(baseUrl)
      .get(
        `/api/v1/architecture/services/${encodeURIComponent("service:checkout/orders-api")}`,
      )
      .set("Authorization", `Bearer ${owner.token}`)
      .query({ projectId, environment: "production" })
      .expect(200);
    expect(
      detailRes.body.data.node.infrastructure.length,
    ).toBeGreaterThanOrEqual(2);
    expect(detailRes.body.data.relatedTraces.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(detailRes.body.data)).not.toContain(leakedSecret);

    const billingDetailRes = await request(baseUrl)
      .get(
        `/api/v1/architecture/services/${encodeURIComponent("service:billing/orders-api")}`,
      )
      .set("Authorization", `Bearer ${owner.token}`)
      .query({ projectId, environment: "production" })
      .expect(200);
    expect(
      billingDetailRes.body.data.recentErrors.length,
    ).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(billingDetailRes.body.data)).not.toContain(
      leakedSecret,
    );

    // Rediscovery idempotency: running twice does not duplicate edges
    const disc1 = await request(baseUrl)
      .post("/api/v1/architecture/discover")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ projectId, environment: "production" })
      .expect(200);
    const disc2 = await request(baseUrl)
      .post("/api/v1/architecture/discover")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ projectId, environment: "production" })
      .expect(200);
    expect(disc2.body.data.discoveredEdges).toBe(
      disc1.body.data.discoveredEdges,
    );

    // Strict cross-tenant isolation
    await request(baseUrl)
      .get("/api/v1/architecture/map")
      .set("Authorization", `Bearer ${outsider.token}`)
      .query({ projectId })
      .expect(404);
    await request(baseUrl)
      .get(
        `/api/v1/architecture/services/${encodeURIComponent("service:checkout/orders-api")}`,
      )
      .set("Authorization", `Bearer ${outsider.token}`)
      .query({ projectId })
      .expect(404);
    await request(baseUrl)
      .post("/api/v1/architecture/discover")
      .set("Authorization", `Bearer ${outsider.token}`)
      .send({ projectId })
      .expect(404);
  });
});
