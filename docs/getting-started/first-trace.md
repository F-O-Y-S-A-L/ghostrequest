# Send & Verify Your First Trace

This guide verifies end-to-end connectivity for **both** GhostRequest ingestion pipelines (Native JSON and OTLP/HTTP JSON) and shows you how to confirm your data inside the dashboard.

## 1. Check Backend Readiness

```bash
curl https://ghostrequest-backend.vercel.app/health/ready
curl https://ghostrequest-backend.vercel.app/api/v1/otel/capabilities
```

You should receive HTTP `200 OK` from both endpoints.

## 2. Test Native Event Ingestion

**macOS / Linux:**

```bash
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -i -X POST https://ghostrequest-backend.vercel.app/api/v1/ingest/events \
  -H "Content-Type: application/json" \
  -H "x-api-key: $GHOST_REQUEST_API_KEY" \
  -d "{
    \"schemaVersion\": \"1.0\",
    \"eventId\": \"evt_verify_001\",
    \"traceId\": \"tr_verify_001\",
    \"spanId\": \"sp_verify_root\",
    \"timestamp\": \"$NOW\",
    \"eventType\": \"http.request\",
    \"serviceName\": \"verify-service\",
    \"environment\": \"development\",
    \"operationName\": \"GET /verify\",
    \"request\": { \"method\": \"GET\", \"route\": \"/verify\", \"url\": \"/verify\" },
    \"response\": { \"statusCode\": 200, \"duration\": 42, \"outcome\": \"success\" },
    \"duration\": 42,
    \"status\": \"ok\"
  }"
```

**Windows (PowerShell):**

```powershell
$ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$payload = @{
  schemaVersion = "1.0"
  eventId       = "evt_verify_001"
  traceId       = "tr_verify_001"
  spanId        = "sp_verify_root"
  timestamp     = $ts
  eventType     = "http.request"
  serviceName   = "verify-service"
  environment   = "development"
  operationName = "GET /verify"
  request       = @{ method = "GET"; route = "/verify"; url = "/verify" }
  response      = @{ statusCode = 200; duration = 42; outcome = "success" }
  duration      = 42
  status        = "ok"
} | ConvertTo-Json -Depth 4

Invoke-RestMethod -Method Post `
  -Uri "https://ghostrequest-backend.vercel.app/api/v1/ingest/events" `
  -Headers @{ "x-api-key" = $env:GHOST_REQUEST_API_KEY } `
  -ContentType "application/json" `
  -Body $payload
```

Expected response: HTTP **`202 Accepted`**:

```json
{
  "success": true,
  "data": {
    "accepted": 1,
    "duplicates": 0,
    "rejected": 0,
    "total": 1
  }
}
```

*(Sending the exact same `eventId` again returns `"accepted": 0, "duplicates": 1` — proving idempotency.)*

## 3. Test OTLP/HTTP JSON Trace Ingestion

```bash
START_NS=$(node -e "console.log(String(Date.now() * 1_000_000))")
END_NS=$(node -e "console.log(String((Date.now() + 50) * 1_000_000))")

curl -i -X POST https://ghostrequest-backend.vercel.app/api/v1/otel/v1/traces \
  -H "Content-Type: application/json" \
  -H "x-api-key: $GHOST_REQUEST_API_KEY" \
  -d "{
    \"resourceSpans\": [{
      \"resource\": {
        \"attributes\": [
          { \"key\": \"service.name\", \"value\": { \"stringValue\": \"otlp-verify\" } },
          { \"key\": \"deployment.environment.name\", \"value\": { \"stringValue\": \"development\" } }
        ]
      },
      \"scopeSpans\": [{
        \"scope\": { \"name\": \"manual-verify\" },
        \"spans\": [{
          \"traceId\": \"4bf92f3577b34da6a3ce929d0e0e4736\",
          \"spanId\": \"00f067aa0ba902b7\",
          \"name\": \"GET /otlp-check\",
          \"kind\": 2,
          \"startTimeUnixNano\": \"$START_NS\",
          \"endTimeUnixNano\": \"$END_NS\",
          \"attributes\": [
            { \"key\": \"http.request.method\", \"value\": { \"stringValue\": \"GET\" } },
            { \"key\": \"http.response.status_code\", \"value\": { \"intValue\": 200 } }
          ]
        }]
      }]
    }]
  }"
```

*(On Windows, run the same timestamp calculation with `node -e` and pass the JSON string via `Invoke-RestMethod`.)*

## 4. Confirm in the Dashboard

1. **Trace Explorer** (`/#/traces`): Check that `GET /verify` and `GET /otlp-check` appear under your project.
2. **Onboarding** (`/#/onboarding`): Onboarding verifies live trace arrival for your project.
3. **Service Map** (`/#/service-map`): `verify-service` and `otlp-verify` appear as discovered services.
4. **Trace Detail**: Click a trace row (or search by the `x-ghost-trace-id` response header on instrumented HTTP routes) to inspect the span waterfall and metadata.

## If Something Went Wrong

- `401 Unauthorized` → Invalid, revoked, expired, or missing API key.
- `403 Forbidden` → Project is archived.
- `415 Unsupported Media Type` → Non-JSON `Content-Type` sent to `/api/v1/otel/*`.
- `429 Too Many Requests` → Rate limit hit; wait for `Retry-After`.
- Still stuck? See [Missing Traces](../troubleshooting/missing-traces.md).
