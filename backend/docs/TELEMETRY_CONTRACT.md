# Ghost Request Telemetry Ingestion Contract (v1.0)

This document defines the stable transport contract for `POST /api/v1/ingest/events` and the read-only Trace Query APIs. It is designed so the future `@ghost-request/node` SDK can implement batching, retries, and serialization without guessing payload shapes.

## Authentication

All ingestion requests require an active **Project API Key** generated via `POST /api/v1/projects/:projectId/api-keys`.

Supported headers (preferred first):
- `x-api-key: gr_<8hex>_<secret>`
- `Authorization: ApiKey gr_<8hex>_<secret>`
- `Authorization: Bearer gr_<8hex>_<secret>`

Rules:
- The authenticated API key **always determines** `projectId`. Any `projectId` supplied inside an event payload is ignored for ownership.
- Revoked, invalid, or expired keys return `401 Unauthorized`.
- Keys bound to an archived project return `403 Forbidden`.
- API keys are never logged, never stored in plaintext, and never returned after creation.

## Ingestion Endpoint

`POST /api/v1/ingest/events`

Accepts either:
1. A **single event object**, or
2. A **batch envelope**: `{ "events": [ ... ] }` (maximum `INGEST_MAX_BATCH_SIZE`, default `100` events; maximum HTTP body size `INGEST_MAX_BODY_BYTES`, default `512 KB`).

### Event Schema (`schemaVersion: "1.0"`)

| Field | Type | Required | Constraints / Notes |
| --- | --- | --- | --- |
| `schemaVersion` | `"1.0"` | Yes | Must equal `"1.0"` |
| `eventId` | `string` | Yes | Unique per project (4–128 chars). Used for idempotency |
| `traceId` | `string` | Yes | Scoped to project (4–128 chars) |
| `spanId` | `string` | Yes | Span identifier (2–128 chars) |
| `parentSpanId` | `string \| null` | No | Parent span ID for hierarchy |
| `projectId` | `string` | No | Informational only; ignored for authorization |
| `timestamp` | `string` | Yes | ISO 8601 UTC string (accepted window: -30d to +24h) |
| `eventType` | `enum` | Yes | `http.request`, `http.client`, `db.query`, `cache.op`, `middleware`, `error`, `custom` |
| `serviceName` | `string` | Yes | 1–120 chars |
| `environment` | `string` | Yes | 1–64 chars (lowercased on storage) |
| `operationName` | `string` | Yes | 1–256 chars |
| `request` | `object` | No | `{ method, route, url }` — URL sanitized automatically |
| `response` | `object` | No | `{ statusCode (100-599), duration, outcome }` |
| `duration` | `number` | Yes | Milliseconds (`0` to `86,400,000`) |
| `status` | `"ok" \| "error"` | Yes | Execution outcome |
| `error` | `object` | No | `{ name, message, stackTrace? }` (stack capped at 4096 chars) |
| `metadata` | `object` | No | Structured key/value map (max depth 4, max 16 KB serialized) |

`response.outcome` enum: `success`, `client_error`, `server_error`, `cancelled`, `unknown`.

### Responses & Status Codes

- `202 Accepted` — All events accepted or deduplicated.
- `207 Multi-Status` — Partial batch success (valid events saved; malformed events listed in `results`).
- `400 Bad Request` — Invalid envelope or all events failed validation.
- `401 Unauthorized` — Missing, invalid, revoked, or expired API key.
- `403 Forbidden` — Project is archived or unavailable.
- `413 Payload Too Large` — Body exceeds `INGEST_MAX_BODY_BYTES` or batch exceeds `INGEST_MAX_BATCH_SIZE`.
- `429 Too Many Requests` — Per-project/API-key rate limit exceeded (includes `Retry-After` header).

```json
{
  "success": true,
  "data": {
    "accepted": 1,
    "duplicates": 0,
    "rejected": 1,
    "total": 2,
    "results": [
      { "index": 0, "eventId": "evt_01JFM8K2X9P4", "traceId": "tr_01JFM8K2X9P4", "status": "accepted" },
      { "index": 1, "eventId": "evt_bad", "status": "rejected", "reason": "duration must not be less than 0" }
    ]
  },
  "timestamp": "2026-12-22T12:52:01.000Z"
}
```

## Example `curl` Requests

### Single event
```bash
curl -X POST http://localhost:4000/api/v1/ingest/events \
  -H "Content-Type: application/json" \
  -H "x-api-key: gr_yourprefix_yoursecret" \
  -d '{
    "schemaVersion": "1.0",
    "eventId": "evt_demo_0001",
    "traceId": "tr_demo_0001",
    "spanId": "sp_root_0001",
    "timestamp": "2026-12-22T12:52:00.000Z",
    "eventType": "http.request",
    "serviceName": "billing-api",
    "environment": "production",
    "operationName": "GET /v1/invoices",
    "request": { "method": "GET", "route": "/v1/invoices", "url": "/v1/invoices?limit=25" },
    "response": { "statusCode": 200, "duration": 64, "outcome": "success" },
    "duration": 64,
    "status": "ok"
  }'
```

### Batch ingestion
```bash
curl -X POST http://localhost:4000/api/v1/ingest/events \
  -H "Content-Type: application/json" \
  -H "x-api-key: gr_yourprefix_yoursecret" \
  -d '{
    "events": [
      {
        "schemaVersion": "1.0",
        "eventId": "evt_demo_0002",
        "traceId": "tr_demo_0002",
        "spanId": "sp_root_0002",
        "timestamp": "2026-12-22T12:52:00.000Z",
        "eventType": "http.request",
        "serviceName": "billing-api",
        "environment": "production",
        "operationName": "POST /v1/invoices/finalize",
        "duration": 245,
        "status": "error",
        "error": { "name": "QueryTimeoutError", "message": "Pool timeout" }
      }
    ]
  }'
```

## Privacy & Security Protections

- **Never stored by default**: `Authorization`, `Cookie`, `Set-Cookie`, passwords, access/refresh tokens, API keys, secrets, request/response bodies, and raw headers are redacted or stripped.
- **URL sanitization**: Strips URL credentials (`user:pass@`), hash fragments, disallowed schemes, and sensitive query parameters (`token`, `api_key`, `key`, `secret`, `password`, `sig`, `code`, `auth`).
- **MongoDB safety**: Drops keys starting with `$`, containing `.`, or matching `__proto__`/`constructor`/`prototype`.
- **Idempotency**: Compound unique index `(projectId, eventId)` prevents duplicate span storage while preserving valid events in the same batch.
- **Isolation**: Both `traces` and `spans` are always scoped by `projectId`.

## Trace Query API (JWT Bearer Auth)

- `GET /api/v1/traces?projectId=<id>&page=1&limit=20&from=&to=&status=&environment=&serviceName=&minDuration=&maxDuration=&search=&sortBy=startedAt&sortOrder=desc`
- `GET /api/v1/traces/errors?projectId=<id>&page=1&limit=20`
- `GET /api/v1/traces/:traceId?projectId=<id>` — Returns trace summary and chronological spans.
- `GET /api/v1/traces/:traceId/spans?projectId=<id>` — Returns chronological spans only.
