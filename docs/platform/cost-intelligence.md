# Cost Intelligence

Track usage and configure pricing rules per project to monitor operational costs alongside telemetry.

- **UI**: `/#/costs`
- **API** (JWT auth):
  - `GET /api/v1/projects/:projectId/costs`
  - `POST /api/v1/projects/:projectId/costs/usage`
  - `PUT /api/v1/projects/:projectId/costs/pricing`
  - `DELETE /api/v1/projects/:projectId/costs/pricing/:configId`
