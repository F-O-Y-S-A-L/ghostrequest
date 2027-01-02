# GhostRequest

**Understand every request. Find every failure.**

GhostRequest is a multi-language observability and API execution intelligence platform built around **OpenTelemetry (`OTLP/HTTP JSON`)**, W3C `traceparent` distributed tracing, fingerprinted error grouping, structured logs, Service Map discovery, latency analytics, SLOs, synthetic checks, incidents, cost tracking, and security intelligence.

## Production URLs

| Component | URL |
| --- | --- |
| **Dashboard (Frontend)** | `https://ghostrequest.vercel.app` |
| **API & Ingestion Backend** | `https://ghostrequest-backend.vercel.app` |
| **REST API Base** | `https://ghostrequest-backend.vercel.app/api/v1` |
| **OTLP/HTTP JSON Base** | `https://ghostrequest-backend.vercel.app/api/v1/otel` |
| **OTLP Capabilities** | `https://ghostrequest-backend.vercel.app/api/v1/otel/capabilities` |
| **Health Probes** | `https://ghostrequest-backend.vercel.app/health/live` · `/health/ready` |

> **Transport notice**: GhostRequest accepts `OTLP/HTTP JSON` (`application/json`) directly. Direct `OTLP/HTTP Protobuf` and `OTLP/gRPC` requests return `415 Unsupported Media Type` — use the bundled [OpenTelemetry Collector](./deploy/otel-collector/otel-collector-config.yaml) to translate them.

## Architecture Overview

```text
Your Services (Node / Python / Go / Java / PHP / .NET)
  ├── Native SDKs (@ghost-request/node, ghost-request)
  │     └── POST /api/v1/ingest/events  (x-api-key)
  │     └── POST /api/v1/ingest/logs    (x-api-key)
  └── OTLP/HTTP JSON SDKs (Go, Java, PHP, .NET, OTel SDKs)
        └── POST /api/v1/otel/v1/{traces,metrics,logs}  (x-api-key)

Browser Apps (React / Vue / Angular)
  └── @ghost-request/web  (NO API keys in browser bundles)
        └── Your OpenTelemetry Collector  (adds x-api-key server-side)
              └── POST /api/v1/otel/v1/traces

Ruby / Rust / Kotlin / Scala / Elixir / Protobuf / gRPC
  └── Official OTel SDKs / Agents
        └── OpenTelemetry Collector (deploy/otel-collector/)
              └── POST /api/v1/otel/v1/{traces,metrics,logs}
```

## Quick Start (5 Minutes)

1. Open [https://ghostrequest.vercel.app](https://ghostrequest.vercel.app) and create an account.
2. Create a **Project** and generate a **Project API Key** (`gr_<prefix>_<secret>`, shown once).
3. Follow the [5-Minute Quickstart](./docs/getting-started/quickstart.md) or pick your SDK guide below.

## SDKs & Verification Status

Status labels reflect what has actually been built, tested, and published — never assumed.

| Language | Package / Path | Version | Distribution Status | Verification Status | Guide |
| --- | --- | --- | --- | --- | --- |
| **Node.js** | `@ghost-request/node` (`packages/sdk-node`) | `0.1.0-beta.1` | Beta prepared (not yet published to npm) | **Unit & build verified** (ESM-only, Node `>=18.17.0`) | [Node.js SDK Guide](./docs/sdk-guides/nodejs.md) |
| **Web (Browser)** | `@ghost-request/web` (`packages/sdk-web`) | `0.1.0-beta.1` | Beta prepared (not yet published to npm) | **Unit & build verified** (ESM-only, routes via Collector) | [Web SDK Guide](./docs/sdk-guides/web.md) |
| **Python** | `ghost-request` (`packages/sdk-python`) | `0.1.0b1` | Beta prepared (not yet published to PyPI) | **Unit tests verified** (Python `>=3.9`; wheel build pending `build`/`twine`) | [Python SDK Guide](./docs/sdk-guides/python.md) |
| **Go** | `github.com/ghost-request/sdk-go` (`packages/sdk-go`) | `v0.1.0-beta.1` (target) | Source prepared (verify canonical GitHub path before tagging) | **CI pending** (Go toolchain not in local container) | [Go SDK Guide](./docs/sdk-guides/go.md) |
| **Java** | `io.ghostrequest:ghost-request-sdk` (`packages/sdk-java`) | `0.1.0-beta.1` | Source prepared (POM metadata placeholders pending) | **CI pending** (JDK/Maven not in local container) | [Java SDK Guide](./docs/sdk-guides/java.md) |
| **PHP** | `ghost-request/sdk-php` (`packages/sdk-php`) | `0.1.0-beta.1` (target) | Source prepared (not yet published to Packagist) | **CI pending** (PHP/Composer not in local container) | [PHP SDK Guide](./docs/sdk-guides/php.md) |
| **.NET** | `GhostRequest` (`packages/sdk-dotnet`) | `0.1.0-beta.1` | Source prepared (verify NuGet ID availability) | **CI pending** (.NET SDK not in local container) | [.NET SDK Guide](./docs/sdk-guides/dotnet.md) |

Additional languages supported via official OpenTelemetry SDKs + bundled Collector: **Ruby**, **Rust**, **Kotlin**, **Scala**, and **Elixir** — see [`examples/otel/README.md`](./examples/otel/README.md) and [Other Frameworks](./docs/integrations/other-frameworks.md).

## Documentation

Start at the **[Documentation Hub (`docs/README.md`)](./docs/README.md)**:

- **Getting Started**: [Introduction](./docs/getting-started/introduction.md) · [Quickstart](./docs/getting-started/quickstart.md) · [Account Setup](./docs/getting-started/account-setup.md) · [Create a Project](./docs/getting-started/create-project.md) · [Generate an API Key](./docs/getting-started/generate-api-key.md) · [Verify Your First Trace](./docs/getting-started/first-trace.md)
- **SDK Guides**: [Node.js](./docs/sdk-guides/nodejs.md) · [Web](./docs/sdk-guides/web.md) · [Python](./docs/sdk-guides/python.md) · [Go](./docs/sdk-guides/go.md) · [Java](./docs/sdk-guides/java.md) · [PHP](./docs/sdk-guides/php.md) · [.NET](./docs/sdk-guides/dotnet.md)
- **Framework Integrations**: [Express](./docs/integrations/express.md) · [NestJS](./docs/integrations/nestjs.md) · [Fastify](./docs/integrations/fastify.md) · [Next.js](./docs/integrations/nextjs.md) · [React](./docs/integrations/react.md) · [Vue](./docs/integrations/vue.md) · [Django](./docs/integrations/django.md) · [Flask](./docs/integrations/flask.md) · [FastAPI](./docs/integrations/fastapi.md) · [Other Frameworks](./docs/integrations/other-frameworks.md)
- **Concepts**: [Traces & Spans](./docs/concepts/traces-and-spans.md) · [Distributed Tracing](./docs/concepts/distributed-tracing.md) · [Context Propagation](./docs/concepts/context-propagation.md) · [Logs](./docs/concepts/logs.md) · [Errors](./docs/concepts/errors.md) · [Service Map](./docs/concepts/service-map.md) · [Metrics](./docs/concepts/metrics.md) · [Sampling](./docs/concepts/sampling.md) · [Redaction](./docs/concepts/redaction.md)
- **Platform Features**: [Projects](./docs/platform/projects.md) · [API Keys](./docs/platform/api-keys.md) · [Environments](./docs/platform/environments.md) · [Alerts](./docs/platform/alerts.md) · [Incidents](./docs/platform/incidents.md) · [Synthetic Monitoring](./docs/platform/synthetic-monitoring.md) · [SLOs](./docs/platform/slos.md) · [Dashboards](./docs/platform/dashboards.md) · [Cost Intelligence](./docs/platform/cost-intelligence.md) · [Security Intelligence](./docs/platform/security-intelligence.md)
- **Troubleshooting**: [Common Errors](./docs/troubleshooting/common-errors.md) · [Missing Traces](./docs/troubleshooting/missing-traces.md) · [Authentication Errors](./docs/troubleshooting/authentication-errors.md) · [Collector Errors](./docs/troubleshooting/collector-errors.md)
- **Reference**: [Configuration](./docs/reference/configuration.md) · [API Reference](./docs/reference/api-reference.md) · [Compatibility Matrix](./docs/reference/compatibility.md)

## Repository Operations & Policies

- [Privacy & Data Handling](./docs/PRIVACY_AND_DATA.md)
- [Beta Testing Guide](./docs/BETA_TESTING.md)
- [Release Strategy](./docs/RELEASE_STRATEGY.md)
- [Multi-Language OpenTelemetry Notes](./docs/MULTI_LANGUAGE_INTEGRATIONS.md)
- [Cross-SDK Security & Ingestion Contract](./packages/SDK_CONTRACT.md)
- [Backend Telemetry Contract](./backend/docs/TELEMETRY_CONTRACT.md)
- [Backend Observability Architecture](./backend/docs/OBSERVABILITY.md)
- [Backend Production Runbook](./backend/docs/PRODUCTION_RUNBOOK.md)
