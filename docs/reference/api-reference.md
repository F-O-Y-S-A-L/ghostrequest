# API Reference (`/api/v1`)

Base URL: `https://ghostrequest-backend.vercel.app`

Global prefix is `/api/v1`, **excluding** `/health`, `/health/live`, `/health/ready`, and `/auth/callback`.

## Health Probes (Public, No Prefix)

- `GET /health`
- `GET /health/live`
- `GET /health/ready`

## Telemetry Ingestion (`x-api-key` Auth)

- `POST /api/v1/ingest/events` — Single event or `{ "events": [...] }` (max `INGEST_MAX_BATCH_SIZE`, default `100`; max body `512 KB`). Returns `202` or `207`.
- `POST /api/v1/ingest/logs` — Structured log batch (`{ "logs": [...] }`).
- `GET /api/v1/otel/capabilities` — Supported transports, SDKs, and languages (public).
- `POST /api/v1/otel/v1/traces` — OTLP/HTTP JSON traces (`415` for non-JSON).
- `POST /api/v1/otel/v1/metrics` — OTLP/HTTP JSON metrics (`415` for non-JSON).
- `POST /api/v1/otel/v1/logs` — OTLP/HTTP JSON logs (`415` for non-JSON).
- `GET /api/v1/otel/metrics` — Query ingested OTLP metrics (JWT auth).

Full payload schema: [`backend/docs/TELEMETRY_CONTRACT.md`](../../backend/docs/TELEMETRY_CONTRACT.md).

## Authentication (`/api/v1/auth` + `/auth/callback`)

- `POST /api/v1/auth/register` · `POST /api/v1/auth/verify-email` · `POST /api/v1/auth/resend-verification`
- `POST /api/v1/auth/login` · `POST /api/v1/auth/forgot-password` · `GET /api/v1/auth/reset-password/validate` · `POST /api/v1/auth/reset-password`
- `GET /api/v1/auth/oauth/providers` · `GET /api/v1/auth/oauth/:provider/url` · `POST /api/v1/auth/oauth/:provider/reauth-url` · `GET /auth/callback`
- `POST /api/v1/auth/refresh` · `POST /api/v1/auth/logout` · `GET /api/v1/auth/me`
- `POST /api/v1/auth/account/request-deletion` · `GET /api/v1/auth/account/recovery/validate` · `POST /api/v1/auth/account/cancel-deletion` · `DELETE /api/v1/auth/account`

## Platform Resources (JWT Bearer Auth)

| Group | Base Path | Key Operations |
| --- | --- | --- |
| **Projects** | `/api/v1/projects` | `POST`, `GET`, `GET /summary`, `GET /:id`, `PATCH /:id`, `DELETE /:id`, `DELETE /:id/permanent` |
| **API Keys** | `/api/v1/projects/:projectId/api-keys` | `POST`, `GET`, `POST /:keyId/rotate` |
| **Organizations** | `/api/v1/organizations` | `POST`, `GET`, `POST /invites/accept`, `GET /:orgId`, `PATCH /:orgId`, invites, members, `GET /:orgId/audit-logs` |
| **Traces** | `/api/v1/traces` | `GET`, `/stats`, `/activity`, `/search`, `/stream`, `/errors`, `/:traceId/spans`, `/:traceId` |
| **Errors** | `/api/v1/errors` | `GET`, `/:errorId/occurrences`, `/:errorId/traces`, `/:errorId`, `PATCH /:errorId/status` |
| **Issues** | `/api/v1/issues` | `GET`, `/rules` CRUD, `POST /detect`, `/:issueId`, `PATCH /:issueId/status` |
| **Logs** | `/api/v1/logs` | `GET` |
| **Analytics** | `/api/v1/analytics` | `GET /overview`, `/slow`, `/database`, `/external` |
| **Service Map** | `/api/v1/architecture` | `GET /map`, `/compare`, `/impact/:nodeId`, `/services/:nodeId`, `/dependencies/:dependencyId`, `/traces/:traceId/flow`, `POST /discover`, `POST /dependencies`, `DELETE /dependencies/:dependencyId` |
| **Operations & Incidents** | `/api/v1/operations`, `/api/v1/incidents` | `GET /operations/summary`, incidents CRUD, `/:id/investigation`, `/:id/notes`, `/:id/links` |
| **Alerts** | `/api/v1/alerts` | rules CRUD, `POST /preview`, `POST /evaluate`, `/events` actions (`acknowledge`, `resolve`, `reopen`, `silence`) |
| **Notifications** | `/api/v1/notifications` | `GET`, `/preferences`, `POST /read-all`, `PATCH /:id/read`, `/integrations` CRUD & `/test` & `/delivery-stats` |
| **Releases** | `/api/v1/releases` | `GET`, `/compare`, `/:id/health`, `POST`, `DELETE /:id` |
| **Synthetics** | `/api/v1/projects/:projectId/synthetics` | CRUD, `/uptime`, `/:checkId/run`, `/:checkId/history` |
| **SLOs** | `/api/v1/projects/:projectId/slos` | `POST`, `GET`, `PATCH /:sloId`, `DELETE /:sloId` |
| **Dashboards** | `/api/v1/projects/:projectId/dashboards` | CRUD, `GET /:dashboardId/data` |
| **Costs** | `/api/v1/projects/:projectId/costs` | `GET`, `POST /usage`, `PUT /pricing`, `DELETE /pricing/:configId` |
| **Security** | `/api/v1/projects/:projectId/security` | `GET /findings`, `POST /analyze`, `PATCH /findings/:findingId/status` |
| **Feedback** | `/api/v1/feedback` | `POST`, `/capabilities`, `/mine`, `/admin`, `PATCH /admin/:id/status` |
| **Ops** | `/api/v1/ops` | `GET /metrics`, `GET /limits` |
| **Internal Cron** | `/api/v1/internal/cron` | `account-deletion`, `synthetics` |
