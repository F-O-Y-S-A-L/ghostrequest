# Ghost Request — Privacy, Data Handling & Usage Limits

## 1. What Telemetry Is Collected
When instrumented with `@ghost-request/node`:
- HTTP method, sanitized route pattern/path, status code, outcome, duration, timestamps.
- Service name, environment name, trace/span IDs, and parent-child span relationships.
- Manual span operation names and optional metadata explicitly attached via `span.setMetadata()`.
- Error name, message, and truncated stack trace (for thrown or explicitly captured errors).

## 2. What Is NOT Collected by Default
- Query parameters (`captureQueryParams: false`).
- Request bodies (`captureRequestBody: false`).
- Response bodies (`captureResponseBody: false`).
- Request/response headers (`captureHeaders: false`).
- Passwords, API keys, or sensitive telemetry are never requested in beta feedback forms.

## 3. Redaction & Secret Protection
- Sensitive keys (`authorization`, `cookie`, `set-cookie`, `password`, `secret`, `token`, `api_key`, `x-api-key`, `credential`, `session`, `ssn`, `credit_card`, `cvv`, exact `env`/`dotenv`/`process_env` keys while preserving `environment`, and custom keys) are redacted.
- Even if SDK opt-in flags (`captureHeaders`, `captureRequestBody`, `captureResponseBody`) are enabled, the backend ingestion sanitizer always replaces `headers`, `requestBody`, `responseBody`, and `body` metadata keys with `[REDACTED]`.
- The SDK and backend scrub `gr_<8hex>_<secret>` API keys, `Bearer` tokens, raw JWTs, and common provider key prefixes (`sk_live_`, `sk_test_`, `ghp_`, `AIza`) from error messages, stack traces, and metadata.
- Backend sanitization strips prototype-pollution keys (`__proto__`, `constructor`, `prototype`), `$`-prefixed keys, and `.`-containing keys.
- User-submitted feedback automatically scrubs `gr_<8hex>_<secret>` API keys and `Bearer` tokens before saving.
- User passwords and project API keys are stored solely as Argon2id hashes (`select: false` and omitted from JSON serialization).

## 4. Data Retention Defaults
- **Traces, spans, and error occurrences**: `TRACE_RETENTION_DAYS` (default **30 days**); overridable per project (`1–365` days) in **Settings → Project**.
- **Settled notifications** (`sent`, `failed`, `skipped`): `NOTIFICATION_RETENTION_DAYS` (default **90 days**). Pending retries are preserved.
- **Closed error groups** (`resolved`, `ignored`): `RESOLVED_ERROR_RETENTION_DAYS` (default **90 days**). Open error groups are never deleted by retention.

## 5. Archiving vs. Permanent Deletion
- **Archive project (`DELETE /api/v1/projects/:id`)**: Soft delete. Hides the project from active views and rejects further telemetry ingestion (`403`), while keeping historical records in MongoDB.
- **Permanent project deletion (`DELETE /api/v1/projects/:id/permanent`)**: Cascades across `api_keys`, `spans`, `error_occurrences`, `error_groups`, `notifications`, `alert_events`, `alert_rules`, `traces`, unlinks `feedback.projectId`, and deletes the `projects` document.
- **Permanent account deletion (`DELETE /api/v1/auth/account`)**: Cascades across all projects and dependent collections listed above, plus `notification_preferences`, `feedback`, and the `users` document.

## 6. Real Beta Usage Limits (No Fake Quotas / No Billing)
Live values for any running instance are returned by `GET /api/v1/ops/limits` and shown under **Settings → Usage limits**:
- Batch size: `100` events max (`INGEST_MAX_BATCH_SIZE`)
- Request payload cap: `512 KB` (`INGEST_MAX_BODY_BYTES`)
- Metadata cap: `16 KB` per event (`INGEST_MAX_METADATA_BYTES`)
- Stack trace cap: `4096` chars (`INGEST_MAX_STACK_TRACE_CHARS`)
- Ingestion rate limit: `300` requests / `60s` per API key (`429` + `Retry-After`)
- Ingestion event quota: `5000` events / `60s` per project (`429` + `Retry-After`)
- Dashboard API limit: `120` requests / `60s` | Auth limit: `10` requests / `60s`
- No hard project count cap or billing plan limits are enforced in beta.

## 7. Telemetry Delivery Failure Behavior
`@ghost-request/node` provides **at-least-once HTTP delivery** with idempotent server-side deduplication by `(projectId, eventId)`. It does **not** guarantee exactly-once delivery: buffered events may be dropped on sudden process crash, buffer overflow (`maxBufferSize`, oldest dropped), permanent HTTP errors (`400`/`401`/`403`/`404`/`413`/`422`), or exhausted retries.
