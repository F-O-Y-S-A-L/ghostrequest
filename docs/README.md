# GhostRequest Documentation

Welcome to the GhostRequest developer documentation. Everything here reflects the actual deployed architecture, SDK source code, and verified API endpoints.

- **Dashboard**: `https://ghostrequest.vercel.app`
- **Backend API**: `https://ghostrequest-backend.vercel.app/api/v1`
- **OTLP/HTTP JSON**: `https://ghostrequest-backend.vercel.app/api/v1/otel`

---

## 1. Getting Started

Start here if you are new to GhostRequest.

- [Introduction](./getting-started/introduction.md) — What GhostRequest does, how telemetry flows, and current beta boundaries.
- [5-Minute Quickstart](./getting-started/quickstart.md) — Fastest path to sending and viewing your first real trace.
- [Account Setup](./getting-started/account-setup.md) — Register, verify email, sign in, or use OAuth.
- [Create a Project](./getting-started/create-project.md) — Organize services, retention windows, and slow-trace thresholds.
- [Generate an API Key](./getting-started/generate-api-key.md) — Create, store, rotate, and revoke project-scoped ingestion keys.
- [Send & Verify Your First Trace](./getting-started/first-trace.md) — Smoke-test ingestion with `curl` or an SDK and confirm it appears in the UI.

## 2. SDK Guides

Complete, source-verified guides for all seven GhostRequest SDKs (beta status and local verification notes are stated explicitly in each guide).

| SDK | Package | Transport | Guide |
| --- | --- | --- | --- |
| **Node.js** | `@ghost-request/node` (`0.1.0-beta.1`, ESM-only) | Native `/api/v1/ingest/*` | [Node.js SDK](./sdk-guides/nodejs.md) |
| **Web (Browser)** | `@ghost-request/web` (`0.1.0-beta.1`, ESM-only) | OTLP/HTTP JSON → Collector | [Web SDK](./sdk-guides/web.md) |
| **Python** | `ghost-request` (`0.1.0b1`) | Native `/api/v1/ingest/*` | [Python SDK](./sdk-guides/python.md) |
| **Go** | `github.com/ghost-request/sdk-go` | OTLP/HTTP JSON | [Go SDK](./sdk-guides/go.md) |
| **Java** | `io.ghostrequest:ghost-request-sdk` | OTLP/HTTP JSON | [Java SDK](./sdk-guides/java.md) |
| **PHP** | `ghost-request/sdk-php` | OTLP/HTTP JSON | [PHP SDK](./sdk-guides/php.md) |
| **.NET** | `GhostRequest` | OTLP/HTTP JSON | [.NET SDK](./sdk-guides/dotnet.md) |

## 3. Framework Integrations

Step-by-step wiring guides with copyable, complete applications:

- **JavaScript / TypeScript (Backend)**: [Express](./integrations/express.md) · [NestJS](./integrations/nestjs.md) · [Fastify](./integrations/fastify.md) · [Next.js App Router](./integrations/nextjs.md)
- **JavaScript / TypeScript (Browser)**: [React](./integrations/react.md) · [Vue](./integrations/vue.md)
- **Python**: [Django](./integrations/django.md) · [Flask](./integrations/flask.md) · [FastAPI](./integrations/fastapi.md)
- **Other Ecosystems**: [Other Frameworks (Angular, Starlette, Go, Spring/Quarkus/Micronaut, Laravel/Symfony, ASP.NET Core, Ruby, Rust, Kotlin, Scala, Elixir)](./integrations/other-frameworks.md)

## 4. Core Concepts

- [Traces and Spans](./concepts/traces-and-spans.md)
- [Distributed Tracing](./concepts/distributed-tracing.md)
- [Context Propagation (W3C `traceparent`)](./concepts/context-propagation.md)
- [Structured Logs](./concepts/logs.md)
- [Error Grouping & Fingerprinting](./concepts/errors.md)
- [Service Map](./concepts/service-map.md)
- [Metrics](./concepts/metrics.md)
- [Sampling](./concepts/sampling.md)
- [Privacy & Redaction](./concepts/redaction.md)

## 5. Platform Features

- [Projects](./platform/projects.md)
- [API Keys](./platform/api-keys.md)
- [Environments](./platform/environments.md)
- [Alerts & Notifications](./platform/alerts.md)
- [Incidents & Operations](./platform/incidents.md)
- [Synthetic Monitoring](./platform/synthetic-monitoring.md)
- [SLOs (Service Level Objectives)](./platform/slos.md)
- [Custom Dashboards](./platform/dashboards.md)
- [Cost Intelligence](./platform/cost-intelligence.md)
- [Security Intelligence](./platform/security-intelligence.md)

## 6. Troubleshooting

- [Common Errors](./troubleshooting/common-errors.md)
- [Missing Traces](./troubleshooting/missing-traces.md)
- [Authentication Errors](./troubleshooting/authentication-errors.md)
- [OpenTelemetry Collector Errors](./troubleshooting/collector-errors.md)

## 7. Reference

- [Configuration & Environment Variables](./reference/configuration.md)
- [API Reference (`/api/v1`)](./reference/api-reference.md)
- [Compatibility & Verification Matrix](./reference/compatibility.md)

## 8. Existing Operational & Policy Documents

- [Privacy & Data](./PRIVACY_AND_DATA.md)
- [Beta Testing](./BETA_TESTING.md)
- [Release Strategy](./RELEASE_STRATEGY.md)
- [Multi-Language OpenTelemetry Notes](./MULTI_LANGUAGE_INTEGRATIONS.md)
- [Cross-SDK Contract](../packages/SDK_CONTRACT.md)
- [Backend Telemetry Contract](../backend/docs/TELEMETRY_CONTRACT.md)
- [Backend Observability Architecture](../backend/docs/OBSERVABILITY.md)
- [Backend Production Runbook](../backend/docs/PRODUCTION_RUNBOOK.md)
- [Legacy Developer Docs Redirect](./DEVELOPER_DOCS.md)
