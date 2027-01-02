# Introduction to GhostRequest

GhostRequest is an observability and API execution intelligence platform that helps developers trace requests across services, group recurring errors, correlate structured logs with spans, monitor latency percentiles, and alert on regressions.

## What GhostRequest Captures

- **Distributed traces & spans**: Parent-child waterfalls showing HTTP requests, outbound HTTP calls, database queries, cache operations, and message broker publish/consume spans.
- **Error groups**: Automatic SHA-256 fingerprinting groups related failures across requests, tracks occurrence counts, supports `open` / `resolved` / `ignored` states, and automatically reopens resolved groups if the error returns.
- **Structured logs**: `debug`, `info`, `warn`, and `error` log entries correlated automatically with active `traceId` and `spanId`.
- **Service Map**: Automatic discovery of services and dependencies from ingested telemetry, with browser RUM cleanly labeled (`source.type = "browser"`).
- **Analytics & alerting**: Latency percentiles (`p50`, `p75`, `p90`, `p95`, `p99` via MongoDB `$percentile` t-digest approximation), slow-trace detection, cooldown-locked alert rules, incidents, SLOs, synthetic checks, custom dashboards, cost intelligence, and security findings.

## Two Ways to Send Telemetry

| Pipeline | Endpoint | Auth | Best For |
| --- | --- | --- | --- |
| **Native Ingestion API** | `POST /api/v1/ingest/events`<br>`POST /api/v1/ingest/logs` | `x-api-key` | `@ghost-request/node` and `ghost-request` (Python) SDKs |
| **OTLP/HTTP JSON** | `POST /api/v1/otel/v1/traces`<br>`POST /api/v1/otel/v1/metrics`<br>`POST /api/v1/otel/v1/logs` | `x-api-key` | Go, Java, PHP, .NET SDKs, official OpenTelemetry SDKs, and the OpenTelemetry Collector |

> **Important**: Direct `application/x-protobuf` and `application/grpc` OTLP requests are **not** accepted by the backend and return `415 Unsupported Media Type`. Send Protobuf/gRPC telemetry through the bundled OpenTelemetry Collector (`deploy/otel-collector/otel-collector-config.yaml`).

## Production URLs

- **Dashboard UI**: `https://ghostrequest.vercel.app`
- **Backend API**: `https://ghostrequest-backend.vercel.app/api/v1`
- **OTLP/HTTP JSON Base**: `https://ghostrequest-backend.vercel.app/api/v1/otel`

## Honest Beta Boundaries

- **Unit-tested in local workspace**: `@ghost-request/node`, `@ghost-request/web`, `ghost-request` (Python), frontend app, and NestJS backend.
- **Not yet published to public registries**: All 7 SDKs are in beta preparation (`0.1.0-beta.1` / `0.1.0b1`). See each SDK guide for exact local installation commands.
- **CI-pending toolchains**: Go, Java, PHP, .NET SDKs and Ruby/Rust/Kotlin/Scala/Elixir Collector examples are prepared and wired in CI, but have not been compiled/executed inside the AI Studio container because those runtimes are not installed here.
- **Browser security**: Never put a GhostRequest API key inside browser JavaScript. `@ghost-request/web` exports to your own OpenTelemetry Collector, which adds `x-api-key` server-side.
- **Delivery guarantees**: HTTP delivery is **at-least-once** with bounded memory buffers and server-side `(projectId, eventId)` deduplication.

## Next Steps

- [5-Minute Quickstart](./quickstart.md)
- [Account Setup](./account-setup.md)
- [Pick an SDK](../sdk-guides/nodejs.md)
