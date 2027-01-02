# Projects

Projects isolate telemetry, API keys, error groups, alerts, synthetics, SLOs, dashboards, cost tracking, and security findings.

- **UI**: `/#/projects` and `/#/projects/:id`
- **API** (JWT auth):
  - `POST /api/v1/projects`
  - `GET /api/v1/projects`
  - `GET /api/v1/projects/summary`
  - `GET /api/v1/projects/:id`
  - `PATCH /api/v1/projects/:id` (e.g. `slowTraceThresholdMs`, retention)
  - `DELETE /api/v1/projects/:id` (archives project — blocks ingestion with `403 Forbidden`)
  - `DELETE /api/v1/projects/:id/permanent` (cascading permanent delete)

See [Create a Project](../getting-started/create-project.md) for onboarding instructions.
