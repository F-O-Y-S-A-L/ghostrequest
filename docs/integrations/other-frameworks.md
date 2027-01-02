# Other Frameworks & Multi-Language OpenTelemetry

This page covers frameworks beyond the dedicated walkthrough pages, including ecosystems that integrate via **official OpenTelemetry SDKs/agents** and the bundled **OpenTelemetry Collector** (`deploy/otel-collector/otel-collector-config.yaml`).

> **Verification honesty**: Only Node.js, Web, and Python runtimes are installed in the AI Studio container. All other languages below are wired in `.github/workflows/ci.yml` and marked **CI pending** until their native CI jobs execute.

## Quick Reference

| Ecosystem | Frameworks | Recommended Path | Status / Reference |
| --- | --- | --- | --- |
| **Browser (Web JS)** | Angular, Vanilla | `@ghost-request/web` with `framework: 'angular'` or `'vanilla'` → Collector | [Web SDK Guide](../sdk-guides/web.md) |
| **Python** | Starlette, Uvicorn, Gunicorn | `GhostRequestASGIMiddleware` / `GhostRequestWSGIMiddleware` | [Python SDK Guide](../sdk-guides/python.md) |
| **Go** | `net/http`, Gin, Echo, Fiber | `packages/sdk-go` (`HTTPMiddleware` for `net/http`) or `otelgin` / `otelecho` / `otelfiber` → Collector | [Go SDK Guide](../sdk-guides/go.md) (CI pending) |
| **Java** | Spring Boot, Quarkus, Micronaut | `packages/sdk-java` or `opentelemetry-javaagent` → Collector / OTLP JSON | [Java SDK Guide](../sdk-guides/java.md) (CI pending) |
| **PHP** | Laravel, Symfony, CodeIgniter | `packages/sdk-php` or PECL `opentelemetry` → Collector | [PHP SDK Guide](../sdk-guides/php.md) (CI pending) |
| **C# / .NET** | ASP.NET Core, Web API, Workers | `packages/sdk-dotnet` or OTel .NET SDK → Collector | [.NET SDK Guide](../sdk-guides/dotnet.md) (CI pending) |
| **Ruby** | Rails, Sinatra | Official OTel Ruby SDK → Collector | [`examples/otel/ruby/README.md`](../../examples/otel/ruby/README.md) (CI pending) |
| **Rust** | Actix Web, Axum | Official `opentelemetry-otlp` → Collector or OTLP/HTTP JSON | [`examples/otel/rust/README.md`](../../examples/otel/rust/README.md) (CI pending) |
| **Kotlin** | Ktor, Spring Boot | `opentelemetry-javaagent` / SDK → Collector | [`examples/otel/kotlin/README.md`](../../examples/otel/kotlin/README.md) (CI pending) |
| **Scala** | Play Framework, Apache Pekko | `opentelemetry-javaagent` / SDK → Collector | [`examples/otel/scala/README.md`](../../examples/otel/scala/README.md) (CI pending) |
| **Elixir** | Phoenix, Plug | `:opentelemetry_exporter` → Collector | [`examples/otel/elixir/README.md`](../../examples/otel/elixir/README.md) (CI pending) |

## Canonical OpenTelemetry Environment Variables (Direct OTLP/HTTP JSON)

For any official OpenTelemetry SDK that supports `http/json` directly:

```bash
OTEL_SERVICE_NAME=my-service
OTEL_RESOURCE_ATTRIBUTES=service.namespace=commerce,service.version=1.0.0,deployment.environment.name=production,service.instance.id=pod-1
OTEL_EXPORTER_OTLP_ENDPOINT=https://ghostrequest-backend.vercel.app/api/v1/otel
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=YOUR_PROJECT_API_KEY
```

If an SDK only speaks **gRPC** or **HTTP Protobuf** (otherwise GhostRequest returns `415 Unsupported Media Type`), point it at the bundled Collector:

```bash
docker compose -f docker-compose.otel.yml up
```

Collector configs in this repository:
- [`deploy/otel-collector/otel-collector-config.yaml`](../../deploy/otel-collector/otel-collector-config.yaml)
- [`deploy/otel-collector/otel-collector-multilang-example.yaml`](../../deploy/otel-collector/otel-collector-multilang-example.yaml)
- [`deploy/k8s/ghost-request-otel-collector.yaml`](../../deploy/k8s/ghost-request-otel-collector.yaml)

## Related

- [Multi-Language Integration Notes](../MULTI_LANGUAGE_INTEGRATIONS.md)
- [Collector Errors](../troubleshooting/collector-errors.md)
- [Compatibility Matrix](../reference/compatibility.md)
