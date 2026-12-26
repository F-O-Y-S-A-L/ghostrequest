# Ghost Request — Production Operations Runbook

## 1. Architecture Summary

Ghost Request runs as a modular NestJS monolith backed by MongoDB 7, paired with a static React/Vite frontend served through Nginx and the zero-dependency `@ghost-request/node` SDK. No Redis or BullMQ is required.

- **API**: `api:4000` (non-root `node` user, `/health/live`, `/health/ready`, `/health`, `/api/v1/*`).
- **Database**: `mongo:7` (internal Docker network only, persistent volumes `mongo_data` and `mongo_config`).
- **Web / Proxy**: Nginx serving SPA static assets and reverse-proxying `/api/` and `/health*` to `api:4000`.

## 2. Deployment & First-Time Setup

1. Copy `.env.example` and `backend/.env.example` into your secret manager or deployment `.env` (never commit real `.env` files).
2. Generate distinct secrets:
   - `JWT_ACCESS_SECRET`: `openssl rand -base64 48`
   - `JWT_REFRESH_SECRET`: `openssl rand -base64 48`
3. Set `CORS_ORIGINS` to your exact HTTPS frontend origin(s), comma-separated (no `*`).
4. Set `MONGO_ROOT_USER`, `MONGO_ROOT_PASSWORD`, and authenticated `MONGODB_URI`.
5. Validate and launch:
   ```bash
   docker compose config >/dev/null
   docker compose up -d --build
   ```
6. Verify probes:
   - `GET /health/live` returns `200` with `status: "ok"`.
   - `GET /health/ready` returns `200` with `checks.mongodb: "up"`.

## 3. Health Checks & Monitoring

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /health/live` | Public | Liveness check (process event loop responsive). |
| `GET /health/ready` | Public | Readiness check (pings MongoDB; returns `503` if down). |
| `GET /health` | Public | Minimal combined health summary. |
| `GET /api/v1/ops/metrics` | JWT | In-memory HTTP, ingestion, DB, alert, and notification counters. |

Every request carries an `x-request-id` header (validated if supplied by client/proxy, generated otherwise) and logs structured single-line JSON without query strings, authorization headers, cookies, or API keys.

## 4. API Startup & Shutdown

- On startup in `NODE_ENV=production`, `loadAppConfig()` strictly fails fast if `MONGODB_URI` is missing, `CORS_ORIGINS` is empty or contains `*`, or JWT secrets are missing, shorter than 32 characters, or identical.
- On `SIGTERM` / `SIGINT`, Docker stops sending new traffic, NestJS shutdown hooks stop background schedulers (alert evaluator & retention cleanup), and Mongoose disconnects cleanly.

## 5. Rollback Procedure

1. Roll back container image tags to the previous known-good release:
   ```bash
   docker compose pull
   docker compose up -d
   ```
2. Verify `/health/ready` returns `200`.
3. Only restore MongoDB backups if a release caused data corruption (see Section 7).

## 6. MongoDB Backup Procedure

Run `scripts/backup-mongodb.sh` on a scheduled cron job or container timer:

```bash
MONGODB_URI="mongodb://user:pass@host:27017/ghost-request?authSource=admin" \
BACKUP_DIR="/var/backups/ghost-request" \
RETENTION_DAYS=14 \
./scripts/backup-mongodb.sh
```

The script writes a gzipped `mongodump` archive with `umask 077`, generates a SHA-256 checksum file, and prunes local archives older than `RETENTION_DAYS`. Ship archives to encrypted off-host object storage in production.

> **Recommended Targets (adjust to your business SLA):**
> - **RPO (data loss window):** 1 hour (or continuous point-in-time recovery on managed MongoDB Atlas).
> - **RTO (recovery time):** 30 minutes via `restore-mongodb.sh` onto a fresh MongoDB instance.

## 7. MongoDB Restore Procedure

Always test restores into a staging database first:

```bash
MONGODB_URI="mongodb://user:pass@staging-mongo:27017/ghost-request?authSource=admin" \
./scripts/restore-mongodb.sh ./backups/ghost-request-YYYYMMDDTHHMMSSZ.archive.gz --drop
```

The script verifies the `.sha256` checksum before calling `mongorestore`.

## 8. Data Retention & Cleanup

`RetentionService` runs on an interval (`RETENTION_CLEANUP_INTERVAL_MS`, default `1h`) in bounded batches (`RETENTION_BATCH_SIZE`, default `500`):

1. Resolves retention cutoff per project: `project.traceRetentionDays ?? TRACE_RETENTION_DAYS` (default `30` days).
2. Deletes expired child `spans` and `error_occurrences` **before** deleting parent `traces`.
3. Removes orphaned old `spans` past the cutoff.
4. Removes settled (`sent`, `failed`, `skipped`) `notifications` older than `NOTIFICATION_RETENTION_DAYS` (default `90` days) while **preserving `pending` retries**.
5. Removes `resolved`/`ignored` `error_groups` older than `RESOLVED_ERROR_RETENTION_DAYS` (default `90` days) while **never deleting `open` error groups**.

## 9. API Key Rotation & Incident Response

1. Generate a new project API key in the dashboard (`POST /api/v1/projects/:projectId/api-keys`).
2. Update `GHOST_REQUEST_API_KEY` in the instrumented service and roll out.
3. Confirm new events appear in Trace Explorer.
4. Revoke the old API key immediately (`DELETE /api/v1/projects/:projectId/api-keys/:keyId`).

## 10. Delivery Guarantees & Known Limitations

- **Telemetry delivery**: `@ghost-request/node` provides **at-least-once HTTP delivery** with server-side deduplication by `(projectId, eventId)`. It is **not** end-to-end exactly-once: events buffered in memory can be dropped on sudden process crash, buffer overflow (`maxBufferSize`), permanent HTTP errors (`400`/`401`/`403`/`404`/`413`/`422`), or exhausted retries.
- **Rate limits & metrics**: Rate-limit buckets (`IngestRateLimitGuard`) and `/api/v1/ops/metrics` counters are stored in-memory per API instance (bounded at 10,000 buckets) because Redis is intentionally excluded. Multi-replica deployments should enforce shared edge rate limits in Nginx/API Gateway or migrate counters when scaling horizontally.
- **Email alerts**: SMTP delivery is optional. When `SMTP_HOST` is blank, email notifications are cleanly marked `skipped` while in-app notifications continue normally.

## 11. Troubleshooting

- **Backend fails to start in production**: inspect stderr for missing `MONGODB_URI`, empty/wildcard `CORS_ORIGINS`, or missing/short/identical JWT secrets.
- **`/health/ready` returns `503`**: verify MongoDB container health, credentials, network reachability, and connection pool saturation (`MONGODB_MAX_POOL_SIZE`).
- **429 responses on ingestion**: inspect `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining` headers; adjust `INGEST_THROTTLE_LIMIT` or `INGEST_EVENTS_PER_WINDOW`, or lower SDK `sampleRate`.
- **Dashboard auth refresh fails behind reverse proxy**: confirm `TRUST_PROXY=1`, `COOKIE_SECURE=true` over HTTPS, and `CORS_ORIGINS` matches the exact browser origin.

## 12. Security Checklist Before Go-Live

- [ ] TLS termination configured in front of Nginx with HSTS enabled.
- [ ] `COOKIE_SECURE=true`, `SWAGGER_ENABLED=false`, distinct 32+ char JWT secrets set.
- [ ] MongoDB port `27017` is not exposed publicly.
- [ ] Off-host encrypted backup schedule configured and one restore drill verified.
- [ ] Alerting configured on `/health/ready` returning non-200 and elevated 5xx logs.
