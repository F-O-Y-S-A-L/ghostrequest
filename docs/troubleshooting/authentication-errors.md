# Troubleshooting: Authentication Errors

## `401 Unauthorized` on Telemetry Ingestion

- **Routes affected**: `POST /api/v1/ingest/events`, `POST /api/v1/ingest/logs`, `POST /api/v1/otel/v1/{traces,metrics,logs}`
- **Possible causes**:
  1. Missing `x-api-key` header (or `Authorization: ApiKey ...` / `Bearer ...`).
  2. Typo, extra whitespace, or truncated secret (must be the full `gr_<8hex>_<secret>` value shown once on creation).
  3. Key was revoked or rotated.
  4. Sending a **dashboard JWT** instead of a **project API key** (or vice versa).
- **Fix**: Generate a new key at [https://ghostrequest.vercel.app/#/api-keys](https://ghostrequest.vercel.app/#/api-keys), update `GHOST_REQUEST_API_KEY`, and restart your service.

## `403 Forbidden` on Telemetry Ingestion

- **Cause**: The project owning the API key is **archived**.
- **Fix**: Use an API key belonging to an active project (or create a new project).

## `401 Unauthorized` on Dashboard / Platform API (`/api/v1/*`)

- **Cause**: Expired short-lived JWT access token or missing refresh cookie.
- **Fix**: Refresh via `POST /api/v1/auth/refresh` (with cookie + CSRF) or sign in again at [https://ghostrequest.vercel.app/#/auth/login](https://ghostrequest.vercel.app/#/auth/login).

## Browser App Sending API Key?

Never put a GhostRequest API key in browser code to "fix" `401`. Use `@ghost-request/web` sending to an OpenTelemetry Collector that adds `x-api-key` server-side.
