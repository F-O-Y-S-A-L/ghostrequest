# Incidents & Operations

Track outages, coordinate response notes, and link incidents directly to traces and error groups.

- **UI**: `/#/incidents` and `/#/operations`
- **API** (JWT auth):
  - `GET /api/v1/operations/summary`
  - `GET /api/v1/incidents`
  - `GET /api/v1/incidents/:id`
  - `GET /api/v1/incidents/:id/investigation`
  - `POST /api/v1/incidents`
  - `PATCH /api/v1/incidents/:id`
  - `POST /api/v1/incidents/:id/notes`
  - `POST /api/v1/incidents/:id/links`

Also available in the platform: **Issues** (`/#/issues`, `/api/v1/issues`) and **Releases** (`/#/releases`, `/api/v1/releases`) for release health comparisons.
