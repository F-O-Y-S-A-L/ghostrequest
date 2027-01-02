# Synthetic Monitoring

Configure periodic HTTP uptime checks against your public endpoints and review run history and uptime percentages.

- **UI**: `/#/synthetics`
- **API** (JWT auth):
  - `POST /api/v1/projects/:projectId/synthetics`
  - `GET /api/v1/projects/:projectId/synthetics`
  - `GET /api/v1/projects/:projectId/synthetics/uptime`
  - `PATCH /api/v1/projects/:projectId/synthetics/:checkId`
  - `POST /api/v1/projects/:projectId/synthetics/:checkId/run`
  - `GET /api/v1/projects/:projectId/synthetics/:checkId/history`
  - `DELETE /api/v1/projects/:projectId/synthetics/:checkId`
- **Cron runner endpoint**: `GET`/`POST /api/v1/internal/cron/synthetics` (internal scheduled execution).
