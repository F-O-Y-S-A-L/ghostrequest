import { describe, expect, it, jest } from '@jest/globals';
import {
  classifyExternalHost,
  classifyServiceFromSpan,
  classifyServiceHealth,
  discoverEdgesFromSpans,
  extractInfraResources,
  healthToDisplayLabel,
  inferBrokerTarget,
  inferCacheTarget,
  inferDbTarget,
  makeLogicalServiceId,
  type SpanForDiscovery,
} from '../src/modules/architecture/architecture-intelligence.util.js';
import { OtelService } from '../src/modules/otel/otel.service.js';
import {
  extractAndSanitizeOtelContext,
  sanitizeMetadata,
} from '../src/modules/telemetry/telemetry-sanitizer.util.js';

function makeSpan(overrides: Partial<SpanForDiscovery> = {}): SpanForDiscovery {
  return {
    traceId: 'trace-1',
    spanId: 'span-1',
    parentSpanId: null,
    serviceName: 'orders-api',
    environment: 'production',
    eventType: 'http.request',
    operationName: 'GET /orders',
    duration: 45,
    status: 'ok',
    startedAt: new Date('2026-01-10T10:00:00.000Z'),
    ...overrides,
  };
}

describe('Application Service Map — OTel parsing, classification & discovery', () => {
  describe('extractAndSanitizeOtelContext', () => {
    it('preserves canonical dotted OTel attributes in dot-free MongoDB-safe form and redacts secrets', () => {
      const ctx = extractAndSanitizeOtelContext({
        resourceAttrs: {
          'service.namespace': 'checkout',
          'telemetry.sdk.language': 'nodejs',
          'process.runtime.name': 'node',
          framework: 'nestjs',
          'k8s.cluster.name': 'prod-eks',
          'k8s.namespace.name': 'checkout-ns',
          'k8s.deployment.name': 'orders-api',
          'cloud.provider': 'aws',
          'cloud.region': 'us-east-1',
          'http.server.name': 'nginx/1.25',
        },
        spanAttrs: {
          'db.system': 'postgresql',
          'db.name': 'orders',
          'messaging.system': 'kafka',
          'messaging.destination.name': 'orders.created',
          'server.address': 'api.openai.com',
          'server.port': 443,
          'url.full': 'https://api.openai.com/v1/chat?api_key=sk_live_secret123456&model=gpt',
          'rpc.system': 'grpc',
          'peer.service': 'inventory-api',
        },
      });

      expect(ctx).not.toBeNull();
      expect(ctx?.dbSystem).toBe('postgresql');
      expect(ctx?.dbName).toBe('orders');
      expect(ctx?.messagingSystem).toBe('kafka');
      expect(ctx?.messagingDestination).toBe('orders.created');
      expect(ctx?.serverAddress).toBe('api.openai.com');
      expect(ctx?.serverPort).toBe(443);
      expect(ctx?.rpcSystem).toBe('grpc');
      expect(ctx?.peerService).toBe('inventory-api');
      expect(ctx?.k8sCluster).toBe('prod-eks');
      expect(ctx?.k8sNamespace).toBe('checkout-ns');
      expect(ctx?.cloudProvider).toBe('aws');
      expect(ctx?.cloudRegion).toBe('us-east-1');
      expect(ctx?.webServer).toBe('nginx/1.25');
      expect(ctx?.httpUrl).toContain('https://api.openai.com/v1/chat');
      expect(ctx?.httpUrl).not.toContain('sk_live_secret123456');
      expect(ctx?.httpUrl).toContain('REDACTED');

      // Dot-free guarantee: survives sanitizeMetadata unchanged.
      const survived = sanitizeMetadata({ otelContext: ctx });
      expect((survived?.otelContext as Record<string, unknown>)?.dbSystem).toBe('postgresql');
      expect((survived?.otelContext as Record<string, unknown>)?.k8sCluster).toBe('prod-eks');
      expect((survived?.otelContext as Record<string, unknown>)?.messagingSystem).toBe('kafka');
    });

    it('returns null when no recognized OTel semantic attributes exist', () => {
      expect(extractAndSanitizeOtelContext({ metadata: { customKey: 'abc' } })).toBeNull();
    });

    it('sets missingServiceName flag when signaled', () => {
      const ctx = extractAndSanitizeOtelContext({ metadata: { missingServiceName: true } });
      expect(ctx?.missingServiceName).toBe(true);
    });
  });

  describe('Logical service identity & classification', () => {
    it('keeps backward-compatible IDs when namespace is omitted and isolates same-name services across namespaces', () => {
      expect(makeLogicalServiceId('service', 'orders-api')).toBe('service:orders-api');
      expect(makeLogicalServiceId('service', 'orders-api', 'checkout')).toBe(
        'service:checkout/orders-api',
      );
      expect(makeLogicalServiceId('service', 'orders-api', 'billing')).toBe(
        'service:billing/orders-api',
      );
      expect(makeLogicalServiceId('service', 'orders-api', 'checkout')).not.toBe(
        makeLogicalServiceId('service', 'orders-api', 'billing'),
      );
    });

    it('classifies frontend vs backend technologies from verified attributes only', () => {
      const frontend = classifyServiceFromSpan(
        makeSpan({
          serviceName: 'storefront',
          otel: { sdkLanguage: 'webjs', framework: 'react', sourceType: 'browser' },
        }),
      );
      expect(frontend.kind).toBe('frontend');
      expect(frontend.technology).toBe('react');

      const cases: Array<{ otel: SpanForDiscovery['otel']; tech: string }> = [
        { otel: { sdkLanguage: 'nodejs', framework: 'nestjs' }, tech: 'nestjs' },
        { otel: { sdkLanguage: 'nodejs', framework: 'express' }, tech: 'express' },
        { otel: { sdkLanguage: 'python', framework: 'fastapi' }, tech: 'fastapi' },
        { otel: { sdkLanguage: 'python', framework: 'django' }, tech: 'django' },
        { otel: { sdkLanguage: 'php', framework: 'laravel' }, tech: 'laravel' },
        { otel: { sdkLanguage: 'java', framework: 'spring-boot' }, tech: 'spring-boot' },
        { otel: { sdkLanguage: 'dotnet', framework: 'aspnet' }, tech: 'dotnet' },
        { otel: { sdkLanguage: 'go' }, tech: 'go' },
      ];
      for (const c of cases) {
        const res = classifyServiceFromSpan(makeSpan({ serviceName: 'svc', otel: c.otel }));
        expect(res.kind).toBe('service');
        expect(res.technology).toBe(c.tech);
      }

      // Never guess technology from service name alone!
      const unnamed = classifyServiceFromSpan(makeSpan({ serviceName: 'my-nextjs-mongodb-redis' }));
      expect(unnamed.kind).toBe('service');
      expect(unnamed.technology).toBeNull();
    });

    it('classifies databases, caches, brokers, external services, and never guesses unknown vendors', () => {
      const dbs = [
        ['mongodb', 'mongodb'],
        ['postgresql', 'postgresql'],
        ['mysql', 'mysql'],
        ['mariadb', 'mariadb'],
        ['mssql', 'mssql'],
        ['cassandra', 'cassandra'],
        ['elasticsearch', 'elasticsearch'],
      ] as const;
      for (const [sys, expected] of dbs) {
        const res = inferDbTarget(
          makeSpan({ eventType: 'db.query', operationName: 'query', otel: { dbSystem: sys } }),
        );
        expect(res.kind).toBe('database');
        expect(res.technology).toBe(expected);
      }
      expect(
        inferDbTarget(makeSpan({ eventType: 'db.query', operationName: 'SELECT 1' })).kind,
      ).toBe('unknown');

      expect(
        inferCacheTarget(
          makeSpan({ eventType: 'cache.op', operationName: 'GET', otel: { dbSystem: 'redis' } }),
        ),
      ).toMatchObject({ kind: 'cache', technology: 'redis', edgeKind: 'cache' });
      expect(
        inferCacheTarget(
          makeSpan({ eventType: 'cache.op', operationName: 'GET', otel: { dbSystem: 'memcached' } }),
        ),
      ).toMatchObject({ kind: 'cache', technology: 'memcached' });
      expect(
        inferCacheTarget(makeSpan({ eventType: 'cache.op', operationName: 'GET key' })).kind,
      ).toBe('unknown');

      const brokers = [
        ['kafka', 'kafka'],
        ['rabbitmq', 'rabbitmq'],
        ['aws_sqs', 'aws-sqs'],
        ['gcp_pubsub', 'google-pubsub'],
      ] as const;
      for (const [sys, expected] of brokers) {
        const res = inferBrokerTarget(
          makeSpan({
            eventType: 'messaging',
            otel: { messagingSystem: sys, messagingDestination: 'events' },
          }),
        );
        expect(res?.kind).toBe('broker');
        expect(res?.technology).toBe(expected);
        expect(res?.messagingDestination).toBe('events');
      }
      expect(
        inferBrokerTarget(makeSpan({ eventType: 'messaging', operationName: 'publish' }))?.kind,
      ).toBe('unknown');

      expect(classifyExternalHost('api.openai.com')).toMatchObject({ category: 'ai', technology: 'openai' });
      expect(classifyExternalHost('generativelanguage.googleapis.com')).toMatchObject({ category: 'ai', technology: 'gemini' });
      expect(classifyExternalHost('api.anthropic.com')).toMatchObject({ category: 'ai', technology: 'anthropic' });
      expect(classifyExternalHost('api.stripe.com')).toMatchObject({ category: 'payment', technology: 'stripe' });
      expect(classifyExternalHost('api.resend.com')).toMatchObject({ category: 'email', technology: 'resend' });
      expect(classifyExternalHost('tenant.auth0.com')).toMatchObject({ category: 'auth', technology: 'auth0' });
      expect(classifyExternalHost('partner.example.com', 'https://partner.example.com/graphql')).toMatchObject({ category: 'graphql', technology: 'graphql' });
      expect(classifyExternalHost('partner.example.com', 'https://partner.example.com/v1/items')).toMatchObject({ category: 'rest', technology: null });
    });

    it('extracts verified infrastructure only when resource attributes exist', () => {
      expect(extractInfraResources(makeSpan())).toEqual([]);
      const infra = extractInfraResources(
        makeSpan({
          otel: {
            k8sCluster: 'eks-prod',
            k8sNamespace: 'core',
            cloudProvider: 'aws',
            cloudRegion: 'eu-west-1',
            webServer: 'nginx/1.26',
          },
        }),
      );
      expect(infra.map((i) => i.category).sort()).toEqual(['cloud', 'kubernetes', 'nginx']);
    });
  });

  describe('Span-kind & discovery rules', () => {
    it('never emits outbound edges from INTERNAL (spanKind=1) spans', () => {
      const edges = discoverEdgesFromSpans([
        makeSpan({
          eventType: 'custom',
          spanKind: 1,
          operationName: 'parse-payload',
          otel: { httpUrl: 'https://fake-should-not-appear.example.com/x' },
        }),
      ]);
      expect(edges).toEqual([]);
    });

    it('routes PRODUCER -> broker -> CONSUMER without bypassing the broker', () => {
      const edges = discoverEdgesFromSpans([
        makeSpan({
          traceId: 't-async',
          spanId: 's-prod',
          serviceName: 'orders-api',
          spanKind: 4,
          eventType: 'messaging',
          operationName: 'orders.created publish',
          otel: { messagingSystem: 'kafka', messagingDestination: 'orders.created' },
        }),
        makeSpan({
          traceId: 't-async',
          spanId: 's-cons',
          parentSpanId: 's-prod',
          serviceName: 'billing-worker',
          spanKind: 5,
          eventType: 'messaging',
          operationName: 'orders.created process',
          otel: { messagingSystem: 'kafka', messagingDestination: 'orders.created' },
        }),
      ]);

      expect(edges.map((e) => `${e.sourceId}->${e.targetId}`)).toEqual(
        expect.arrayContaining([
          'service:orders-api->broker:kafka',
          'broker:kafka->service:billing-worker',
        ]),
      );
      expect(edges.find((e) => e.sourceId === 'service:orders-api' && e.targetId === 'service:billing-worker')).toBeUndefined();
    });

    it('correlates frontend -> backend edges only from shared trace context', () => {
      const edges = discoverEdgesFromSpans([
        makeSpan({
          traceId: 't-web',
          spanId: 's-fe',
          serviceName: 'web-app',
          otel: { sdkLanguage: 'webjs', framework: 'react', sourceType: 'browser' },
        }),
        makeSpan({
          traceId: 't-web',
          spanId: 's-be',
          parentSpanId: 's-fe',
          serviceName: 'orders-api',
          serviceNamespace: 'checkout',
          spanKind: 2,
          otel: { sdkLanguage: 'nodejs', framework: 'nestjs' },
        }),
      ]);
      expect(edges).toHaveLength(1);
      expect(edges[0].sourceId).toBe('frontend:web-app');
      expect(edges[0].targetId).toBe('service:checkout/orders-api');
      expect(edges[0].evidence).toContain('frontend -> backend');
    });

    it('collapses multiple instances onto one node and reports No Data when telemetry is absent', () => {
      const edges = discoverEdgesFromSpans([
        makeSpan({
          spanId: 's1',
          serviceName: 'orders-api',
          serviceInstanceId: 'pod-1',
          eventType: 'db.query',
          otel: { dbSystem: 'mongodb' },
        }),
        makeSpan({
          spanId: 's2',
          serviceName: 'orders-api',
          serviceInstanceId: 'pod-2',
          eventType: 'db.query',
          otel: { dbSystem: 'mongodb' },
        }),
      ]);
      expect(edges).toHaveLength(1);
      expect(edges[0].callCount).toBe(2);

      expect(
        classifyServiceHealth({
          requestCount: 0,
          errorRatePercent: 0,
          avgLatencyMs: null,
          p95LatencyMs: null,
          slowThresholdMs: 500,
        }),
      ).toBe('unknown');
      expect(healthToDisplayLabel('unknown')).toBe('No Data');
      expect(healthToDisplayLabel('healthy')).toBe('Healthy');
      expect(healthToDisplayLabel('degraded')).toBe('Degraded');
      expect(healthToDisplayLabel('unhealthy')).toBe('Critical');
    });
  });

  describe('OtelService.ingestTraces mapping', () => {
    it('maps redis->cache.op, kafka->messaging, preserves INTERNAL spanKind and dot-free otelContext, and flags missing service.name', async () => {
      const capturedBatches: Array<{ events: Array<Record<string, unknown>> }> = [];
      const mockIngestion = {
        ingest: jest.fn(async (_ctx: unknown, body: { events: Array<Record<string, unknown>> }) => {
          capturedBatches.push(body);
          return { statusCode: 202, body: { accepted: body.events.length, duplicates: 0 } };
        }),
      };
      const service = new OtelService(
        {} as never,
        mockIngestion as never,
        {} as never,
        {} as never,
      );

      const nowNs = String(BigInt(Date.now()) * 1_000_000n);
      const endNs = String((BigInt(Date.now()) + 25n) * 1_000_000n);
      const res = await service.ingestTraces(
        {
          projectId: '507f1f77bcf86cd799439011',
          apiKeyId: 'k1',
          ownerId: '507f1f77bcf86cd799439012',
        },
        {
          resourceSpans: [
            {
              resource: {
                attributes: [
                  { key: 'service.namespace', value: { stringValue: 'payments' } },
                  { key: 'service.version', value: { stringValue: '2.1.0' } },
                  { key: 'service.instance.id', value: { stringValue: 'pod-abc' } },
                  { key: 'deployment.environment', value: { stringValue: 'production' } },
                ],
              },
              scopeSpans: [
                {
                  scope: { name: 'test-tracer' },
                  spans: [
                    {
                      traceId: 'trace-otel-1',
                      spanId: 'span-redis',
                      name: 'redis GET',
                      kind: 3,
                      startTimeUnixNano: nowNs,
                      endTimeUnixNano: endNs,
                      attributes: [{ key: 'db.system', value: { stringValue: 'redis' } }],
                    },
                    {
                      traceId: 'trace-otel-1',
                      spanId: 'span-kafka',
                      name: 'publish order',
                      kind: 4,
                      startTimeUnixNano: nowNs,
                      endTimeUnixNano: endNs,
                      attributes: [
                        { key: 'messaging.system', value: { stringValue: 'kafka' } },
                        { key: 'messaging.destination.name', value: { stringValue: 'orders' } },
                      ],
                    },
                    {
                      traceId: 'trace-otel-1',
                      spanId: 'span-internal',
                      name: 'compute-hash',
                      kind: 1,
                      startTimeUnixNano: nowNs,
                      endTimeUnixNano: endNs,
                      attributes: [
                        { key: 'url.full', value: { stringValue: 'https://ignored.internal/x' } },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      );

      expect(res.body.protobufSupported).toBe(false);
      expect(res.body.grpcSupported).toBe(false);
      const events = capturedBatches[0].events;
      expect(events).toHaveLength(3);

      const redis = events.find((e) => e.spanId === 'span-redis')!;
      expect(redis.eventType).toBe('cache.op');
      expect(redis.serviceName).toBe('unknown-service');
      expect(redis.serviceNamespace).toBe('payments');
      expect(redis.serviceVersion).toBe('2.1.0');
      expect(redis.serviceInstanceId).toBe('pod-abc');
      expect((redis.metadata as Record<string, unknown>).missingServiceName).toBe(true);
      expect(
        ((redis.metadata as Record<string, unknown>).otelContext as Record<string, unknown>)
          .dbSystem,
      ).toBe('redis');

      const kafka = events.find((e) => e.spanId === 'span-kafka')!;
      expect(kafka.eventType).toBe('messaging');
      expect(kafka.spanKind).toBe(4);

      const internal = events.find((e) => e.spanId === 'span-internal')!;
      expect(internal.spanKind).toBe(1);
    });
  });
});
