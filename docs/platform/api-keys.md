# API Keys

Project API keys (`gr_<8hex>_<secret>`) authenticate all ingestion endpoints (`/api/v1/ingest/*` and `/api/v1/otel/v1/*`).

- **UI**: `/#/api-keys`
- **API** (JWT auth):
  - `POST /api/v1/projects/:projectId/api-keys`
  - `GET /api/v1/projects/:projectId/api-keys`
  - `POST /api/v1/projects/:projectId/api-keys/:keyId/rotate`
- Keys are stored hashed with **Argon2id**, shown once on creation, and determine `projectId` server-side.

See [Generate an API Key](../getting-started/generate-api-key.md) for step-by-step usage and security rules.
