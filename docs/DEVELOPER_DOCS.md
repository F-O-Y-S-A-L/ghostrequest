# Ghost Request — Official Developer Documentation

> **Understand every request. Find every failure.** (Public Beta `v0.1.0-beta.1`)

## 1. Getting Started

### Introduction
Ghost Request is an API execution intelligence platform for Node.js developers (Express and NestJS). It captures HTTP request lifecycles, manual nested child spans, durations, and error stacks into MongoDB so you can explore traces, group recurring errors, monitor approximate latency percentiles, and trigger alerts.

### How Ghost Request Works
`Node.js App` → `@ghost-request/node` SDK (redaction + bounded batch buffer) → `POST /api/v1/ingest/events` → MongoDB → Trace/Error/Analytics/Alert APIs → React Dashboard.

### Quick Start
1. Create an account in the dashboard (`POST /api/v1/auth/register`).
2. Create a project (`Projects → New project`).
3. Generate an ingestion API key (`API Keys → Generate key`). The full key (`gr_<8hex>_<secret>`) is displayed **once** and stored only as an Argon2id hash.
4. Install `@ghost-request/node` (during beta, pack from `packages/sdk-node`; after npm publish, `npm install @ghost-request/node`).
5. Set `GHOST_REQUEST_API_KEY` and `GHOST_REQUEST_ENDPOINT` in your service environment.
6. Add Express or NestJS middleware and send a test request.
7. Verify the real trace appears in `Onboarding` or `Trace Explorer`.

---

## 2. Node.js SDK (`@ghost-request/node`)

- **Runtime requirement**: Node.js `>=18.17.0`
- **Runtime dependencies**: Zero
- **Module formats**: Dual ESM + CommonJS + TypeScript declarations

### Subpath Exports
- `@ghost-request/node` — `GhostRequest`, Express helpers, NestJS helpers, types
- `@ghost-request/node/express` — `ghostExpressMiddleware`, `ghostExpressErrorMiddleware`
- `@ghost-request/node/nestjs` — `GhostRequestLifecycle`, `GhostRequestNestInterceptor`, `createGhostNestMiddleware`

### Configuration Options
| Option | Default | Notes |
| --- | --- | --- |
| `apiKey` | required | Project ingestion key (`>=8` chars) |
| `serviceName` | required | Service label (`1–120` chars) |
| `endpoint` | `https://api.ghostrequest.com` | Base URL of your Ghost Request API |
| `environment` | `process.env.NODE_ENV` | Custom environment name allowed |
| `enabled` | `true` | Set `false` to disable capture |
| `sampleRate` | `1` | `0..1` sampling probability |
| `flushInterval` | `5000` | Periodic flush interval (ms) |
| `maxBatchSize` | `50` | Max `100` (backend contract cap) |
| `maxBufferSize` | `1000` | Oldest event dropped when full |
| `requestTimeout` | `5000` | Per-request timeout (ms) |
| `shutdownTimeout` | `5000` | Max wait in `shutdown()` (ms) |
| `maxRetries` | `3` | `0..10`, exponential backoff + jitter |
| `debug` | `false` | Never logs API keys |

### Express Integration, NestJS Integration, Manual Spans & Error Capture
See `packages/sdk-node/README.md` for copy-paste examples covering Express, NestJS, `ghost.trace(name, fn, { eventType })`, `ghost.captureError()`, `AsyncLocalStorage` context propagation, `flush()`, abort-aware `shutdown()`, and redaction rules.

---

## 3. Platform API (`/api/v1`)

All responses use `{ success: true, data, timestamp }` (or `{ success: false, statusCode, error, message, path, timestamp }`).

### Authentication
- `POST /api/v1/auth/register` — create account, returns short-lived JWT access token and sets HttpOnly refresh cookie.
- `POST /api/v1/auth/login` — Argon2id login.
- `POST /api/v1/auth/refresh` — rotate refresh cookie (Origin/CSRF checked).
- `POST /api/v1/auth/logout` — revoke session & clear cookie.
- `GET /api/v1/auth/me` — current user profile.
- `DELETE /api/v1/auth/account` — permanent cascading account deletion.

### Telemetry Ingestion (`x-api-key`)
- `POST /api/v1/ingest/events` — accepts a single `schemaVersion: "1.0"` event or `{ events: [...] }`. Returns `202` (accepted/deduplicated) or `207` (partial batch).

### Projects & API Keys (JWT)
- `GET/POST /api/v1/projects`, `GET/PATCH/DELETE /api/v1/projects/:id` (`DELETE` archives/soft-deletes).
- `DELETE /api/v1/projects/:id/permanent` — permanent cascading deletion across all dependent collections.
- `GET/POST /api/v1/projects/:projectId/api-keys`, `DELETE /api/v1/projects/:projectId/api-keys/:keyId`.

### Investigation, Analytics, Alerts & Notifications (JWT)
- Traces: `GET /api/v1/traces`, `GET /api/v1/traces/stats`, `GET /api/v1/traces/:traceId`, `GET /api/v1/traces/:traceId/spans`.
- Errors: `GET /api/v1/errors`, `GET /api/v1/errors/:id`, `GET /api/v1/errors/:id/traces`, `PATCH /api/v1/errors/:id/status`.
- Analytics: `GET /api/v1/analytics/overview`, `GET /api/v1/analytics/slow` (MongoDB `$percentile` approximate t-digest).
- Alerts: `GET/POST /api/v1/alerts`, `PATCH/DELETE /api/v1/alerts/:id`, `GET /api/v1/alerts/events`, `POST /api/v1/alerts/evaluate`.
- Notifications: `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`, `GET/PATCH /api/v1/notifications/preferences`.

### Beta Feedback & Operations (JWT)
- `POST /api/v1/feedback`, `GET /api/v1/feedback/mine`, `GET /api/v1/feedback/capabilities`.
- `GET /api/v1/feedback/admin`, `PATCH /api/v1/feedback/admin/:id/status` (requires `BETA_ADMIN_EMAILS`).
- `GET /api/v1/ops/metrics` (in-memory counters) and `GET /api/v1/ops/limits` (real configured limits + project counts).
- Public probes: `GET /health/live`, `GET /health/ready`, `GET /health`.

---

## 4. Operations
Refer to `backend/docs/PRODUCTION_RUNBOOK.md` for Docker Compose deployment, environment variables, security hardening, MongoDB backup/restore scripts, retention cleanup, and troubleshooting.
