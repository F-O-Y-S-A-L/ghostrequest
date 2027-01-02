# 5-Minute Quickstart

Go from zero to your first real trace inside GhostRequest.

## Step 1 — Create an account and project

1. Open [https://ghostrequest.vercel.app/#/auth/register](https://ghostrequest.vercel.app/#/auth/register) and register (verify your email if prompted).
2. Open **Projects** (`/#/projects`) and click to create a project (e.g. `my-api`).
3. Open **API Keys** (`/#/api-keys`), select your project, and generate an API key.
4. Copy the key (`gr_<8hex>_<secret>`) immediately — it is shown **once** and stored only as an Argon2id hash.

## Step 2 — Set environment variables

**macOS / Linux (`bash` / `zsh`):**

```bash
export GHOST_REQUEST_API_KEY="gr_YOUR_PREFIX_YOUR_SECRET"
export GHOST_REQUEST_ENDPOINT="https://ghostrequest-backend.vercel.app"
export GHOST_REQUEST_ENVIRONMENT="development"
```

**Windows (PowerShell):**

```powershell
$env:GHOST_REQUEST_API_KEY="gr_YOUR_PREFIX_YOUR_SECRET"
$env:GHOST_REQUEST_ENDPOINT="https://ghostrequest-backend.vercel.app"
$env:GHOST_REQUEST_ENVIRONMENT="development"
```

## Step 3 — Send your first trace

Choose the fastest path for your stack:

### Option A: Zero-install `curl` smoke test

**macOS / Linux:**

```bash
curl -i -X POST "$GHOST_REQUEST_ENDPOINT/api/v1/ingest/events" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $GHOST_REQUEST_API_KEY" \
  -d '{
    "schemaVersion": "1.0",
    "eventId": "evt_quickstart_0001",
    "traceId": "tr_quickstart_0001",
    "spanId": "sp_quickstart_0001",
    "timestamp": "'$(date -u +%Y-%m-%dT%H:%M:%SZ)'",
    "eventType": "http.request",
    "serviceName": "quickstart-api",
    "environment": "development",
    "operationName": "GET /hello",
    "request": { "method": "GET", "route": "/hello", "url": "/hello" },
    "response": { "statusCode": 200, "duration": 24, "outcome": "success" },
    "duration": 24,
    "status": "ok"
  }'
```

**Windows (PowerShell):**

```powershell
$ts = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$body = @{
  schemaVersion = "1.0"
  eventId       = "evt_quickstart_0001"
  traceId       = "tr_quickstart_0001"
  spanId        = "sp_quickstart_0001"
  timestamp     = $ts
  eventType     = "http.request"
  serviceName   = "quickstart-api"
  environment   = "development"
  operationName = "GET /hello"
  request       = @{ method = "GET"; route = "/hello"; url = "/hello" }
  response      = @{ statusCode = 200; duration = 24; outcome = "success" }
  duration      = 24
  status        = "ok"
} | ConvertTo-Json -Depth 4

Invoke-RestMethod -Method Post `
  -Uri "$env:GHOST_REQUEST_ENDPOINT/api/v1/ingest/events" `
  -Headers @{ "x-api-key" = $env:GHOST_REQUEST_API_KEY } `
  -ContentType "application/json" `
  -Body $body
```

Expect HTTP **`202 Accepted`** with `"accepted": 1` (or `"duplicates": 1` if you reuse the same `eventId`).

### Option B: Node.js (`@ghost-request/node`, ESM-only)

> Because `@ghost-request/node` is in beta preparation (not yet published to npm), pack it locally from this repository first.

```bash
npm --prefix packages/sdk-node run build
npm --prefix packages/sdk-node pack
mkdir -p /tmp/gr-quickstart && cd /tmp/gr-quickstart
npm init -y && npm pkg set type=module
npm install /path/to/repo/packages/sdk-node/ghost-request-node-0.1.0-beta.1.tgz
```

Create `index.mjs`:

```js
import { GhostRequest } from '@ghost-request/node';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: 'quickstart-node',
  environment: process.env.GHOST_REQUEST_ENVIRONMENT ?? 'development',
  debug: true,
});

await ghost.trace('hello.work', async (span) => {
  span.setMetadata('step', 'quickstart');
  ghost.log('info', 'Quickstart span executing');
});

await ghost.shutdown(5000);
console.log('Stats:', ghost.getStats());
```

Run it with `node index.mjs`.

### Option C: Python (`ghost-request`)

```bash
PYTHONPATH=packages/sdk-python/src python3 -c '
import os
from ghost_request import GhostRequestClient, GhostRequestConfig

client = GhostRequestClient(GhostRequestConfig.from_env(service_name="quickstart-python"))
with client.start_span("hello.work", metadata={"step": "quickstart"}):
    client.capture_log("info", "Quickstart span executing")
client.shutdown()
'
```

## Step 4 — Verify in the dashboard

1. Open [https://ghostrequest.vercel.app/#/traces](https://ghostrequest.vercel.app/#/traces).
2. Select your project and set the environment filter to `development` (or **All**).
3. Click `GET /hello` (or `hello.work`) to view the span waterfall, attributes, and correlated logs.

## Troubleshooting

- Got `401 Unauthorized`? Check [Authentication Errors](../troubleshooting/authentication-errors.md).
- Sent events but nothing shows up? Check [Missing Traces](../troubleshooting/missing-traces.md).
- Using OTel Protobuf/gRPC and got `415`? Check [Collector Errors](../troubleshooting/collector-errors.md).

## Next Steps

- [Verify Your First Trace](./first-trace.md)
- [Full SDK Guides](../sdk-guides/nodejs.md)
- [Framework Integrations](../integrations/express.md)
