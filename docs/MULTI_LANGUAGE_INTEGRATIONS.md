# GhostRequest Multi-Language OpenTelemetry Integration Guide

GhostRequest is an **OpenTelemetry-first** observability platform supporting **OTLP/HTTP JSON** directly and **OTLP/HTTP Protobuf & gRPC** through the bundled OpenTelemetry Collector (`deploy/otel-collector/otel-collector-config.yaml`).

- **Direct ingestion**: `POST /api/v1/otel/v1/traces`, `/v1/metrics`, `/v1/logs` (`application/json`, `x-api-key` header). Batches up to 500 spans are automatically chunked internally to honor `ingestMaxBatchSize`.
- **Direct Protobuf / gRPC**: Unsupported directly (returns **`415 Unsupported Media Type`**). Use the bundled Collector (`docker compose -f docker-compose.otel.yml up`).
- **Span fidelity**: Preserves `service.name`, `service.namespace`, `service.version`, `service.instance.id`, `deployment.environment.name`, `spanKind`, `statusMessage`, `spanEvents`, `spanLinks`, and W3C `traceparent`.
- **Capabilities endpoint**: `GET /api/v1/otel/capabilities`.

## Compatibility Matrix (Strict Verification Labels)

| Language | Frameworks | Native SDK / Path | Verification Status |
| --- | --- | --- | --- |
| **JavaScript / TS** | Node.js, Express, NestJS, Fastify, Next.js App Router | `@ghost-request/node` | **Fully tested** (unit + OTLP E2E) |
| **Browser (Web JS)** | React, Vue, Angular | `@ghost-request/web` → OTel Collector | **Fully tested** (unit tests; `source.type=browser`, allowlist `traceparent`) |
| **Python** | Django, Flask, FastAPI, Starlette | `ghost-request` (WSGI/ASGI) | **Fully tested** (unit + OTLP E2E) |
| **Go** | `net/http`, Gin, Echo, Fiber | `packages/sdk-go` / OTel Go → Collector | **Collector compatible** (SDK source added; CI toolchain pending) |
| **Java** | Spring Boot, Quarkus, Micronaut | `packages/sdk-java` / `opentelemetry-javaagent` | **Collector compatible** (SDK source added; CI toolchain pending) |
| **C# / .NET** | ASP.NET Core, Web API, Worker Services | `packages/sdk-dotnet` / OTel .NET → Collector | **Collector compatible** (SDK source added; CI toolchain pending) |
| **PHP** | Laravel, Symfony, CodeIgniter | `packages/sdk-php` / PECL `opentelemetry` | **Collector compatible** (SDK source added; CI toolchain pending) |
| **Ruby** | Rails, Sinatra | Official OTel Ruby SDK → Collector (`examples/otel/ruby/`) | **Collector compatible** (app + CI job added; runtime CI pending; OTLP ingestion E2E passed) |
| **Rust** | Actix Web, Axum | Official `opentelemetry-otlp` → Collector (`examples/otel/rust/`) | **Collector compatible** (app + CI job added; runtime CI pending; OTLP ingestion E2E passed) |
| **Kotlin** | Ktor, Spring Boot | `opentelemetry-javaagent` / SDK (`examples/otel/kotlin/`) | **Collector compatible** (app + CI job added; runtime CI pending; OTLP ingestion E2E passed) |
| **Scala** | Play Framework, Apache Pekko | `opentelemetry-javaagent` / SDK (`examples/otel/scala/`) | **Collector compatible** (app + CI job added; runtime CI pending; OTLP ingestion E2E passed) |
| **Elixir** | Phoenix, Plug | `:opentelemetry_exporter` → Collector (`examples/otel/elixir/`) | **Collector compatible** (app + CI job added; runtime CI pending; OTLP ingestion E2E passed) |

> **Honest verification note**: In this AI Studio container only **Node.js 22**, **npm/bun**, and **Python 3.11** are installed. Go, Java, .NET, PHP, Ruby, Rust, Kotlin, Scala, Elixir, and Docker are configured in `.github/workflows/ci.yml` (`sdk-*`, `otel-ruby`, `otel-rust`, `otel-kotlin`, `otel-scala`, `otel-elixir`) and `docker-compose.integration.yml` to run with real toolchains, MongoDB, PostgreSQL, Redis, and Kafka in CI. None of those five ecosystems are marked **Fully tested** until their native CI jobs pass.

## Browser RUM (React, Vue, Angular)

Never embed a GhostRequest backend ingestion API key in public browser bundles. Use `@ghost-request/web` (`packages/sdk-web`) exporting to your own OpenTelemetry Collector:

```ts
import { GhostRequestWeb } from '@ghost-request/web';

export const ghostWeb = new GhostRequestWeb({
  collectorEndpoint: 'https://otel.your-domain.com/v1/traces',
  serviceName: 'storefront-web',
  serviceNamespace: 'web',
  framework: 'react', // 'react' | 'vue' | 'angular'
  propagateTraceHeaderOrigins: ['https://api.your-domain.com'],
});

// Backend CORS must allow header: traceparent
const res = await ghostWeb.tracedFetch('https://api.your-domain.com/v1/orders');
```

## Deployment & Integration Stack

- **OTel Collector config**: `deploy/otel-collector/otel-collector-config.yaml`
- **Local Collector sidecar**: `docker-compose.otel.yml`
- **Full Integration Compose (MongoDB, PostgreSQL, Redis, Kafka, Collector)**: `docker-compose.integration.yml`
- **Kubernetes manifest**: `deploy/k8s/ghost-request-otel-collector.yaml`
- **CI multi-language matrix**: `.github/workflows/ci.yml`
- **Ruby / Rust / Kotlin / Scala / Elixir examples**: `examples/otel/README.md`

## Canonical Environment Variables

```bash
OTEL_SERVICE_NAME=orders-api
OTEL_RESOURCE_ATTRIBUTES=service.namespace=commerce,service.version=1.4.2,deployment.environment.name=production,service.instance.id=pod-1
OTEL_EXPORTER_OTLP_ENDPOINT=https://ghostrequest-backend.vercel.app/api/v1/otel
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=YOUR_PROJECT_API_KEY
```

## Troubleshooting

- **`415 Unsupported Media Type`**: SDK sent `application/x-protobuf` or `application/grpc` directly. Switch to `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` or route through the Collector.
- **`401 Unauthorized`**: Invalid, revoked, or missing `x-api-key`.
- **Browser traces missing or CORS error**: Add `traceparent` to backend `Access-Control-Allow-Headers` and verify Collector CORS origins.
