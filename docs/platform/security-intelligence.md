# Security Intelligence

Analyze project telemetry for security findings and triage each finding's status.

- **UI**: `/#/security`
- **API** (JWT auth):
  - `GET /api/v1/projects/:projectId/security/findings`
  - `POST /api/v1/projects/:projectId/security/analyze`
  - `PATCH /api/v1/projects/:projectId/security/findings/:findingId/status`
