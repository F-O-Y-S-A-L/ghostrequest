# Custom Dashboards

Create custom project-scoped observability dashboards powered by live backend aggregations.

- **UI**: `/#/dashboards`
- **API** (JWT auth):
  - `POST /api/v1/projects/:projectId/dashboards`
  - `GET /api/v1/projects/:projectId/dashboards`
  - `GET /api/v1/projects/:projectId/dashboards/:dashboardId/data`
  - `PATCH /api/v1/projects/:projectId/dashboards/:dashboardId`
  - `DELETE /api/v1/projects/:projectId/dashboards/:dashboardId`
