# Node.js SDK (`@ghost-request/node`)

**Version**: `0.1.0-beta.1` · **Module format**: ESM-only (`"type": "module"`) · **Runtime**: Node.js `>=18.17.0` · **Runtime dependencies**: zero · **Status**: Beta prepared (unit tests & build verified; not yet published to npm).

---

## 1. Overview

`@ghost-request/node` instruments Node.js backend services and sends telemetry batches asynchronously to GhostRequest's native ingestion endpoints (`POST /api/v1/ingest/events` and `POST /api/v1/ingest/logs`).

Subpath exports defined in `packages/sdk-node/package.json`:

- `@ghost-request/node` — Core client, helpers, types, plus re-exported framework helpers
- `@ghost-request/node/express` — `ghostExpressMiddleware`, `ghostExpressErrorMiddleware`
- `@ghost-request/node/fastify` — `registerGhostFastifyHooks`
- `@ghost-request/node/fetch` — `withGhostRequestRoute` (Next.js App Router / Web Fetch API)
- `@ghost-request/node/nestjs` — `createGhostNestMiddleware`, `GhostRequestNestInterceptor`, `GhostRequestLifecycle`

## 2. Requirements

- Node.js `>= 18.17.0` (uses built-in `globalThis.fetch`, `node:crypto`, and `AsyncLocalStorage`)
- **ESM project** (`"type": "module"` in `package.json`, or `.mjs` files). CommonJS `require()` is **not** provided because the package is ESM-only.
- TypeScript `>= 5.0` recommended (declarations bundled in `dist/*.d.ts`).

## 3. Installation

### Once published to npm

```bash
npm install @ghost-request/node@beta
```

### Current beta installation (local tarball from this repo)

**macOS / Linux:**

```bash
npm --prefix packages/sdk-node run build
npm --prefix packages/sdk-node pack
npm install ./packages/sdk-node/ghost-request-node-0.1.0-beta.1.tgz
```

**Windows (PowerShell):**

```powershell
npm --prefix packages/sdk-node run build
npm --prefix packages/sdk-node pack
npm install .\packages\sdk-node\ghost-request-node-0.1.0-beta.1.tgz
```

## 4. Environment Configuration

Create a `.env` file (add it to `.gitignore`):

```bash
GHOST_REQUEST_API_KEY=gr_YOUR_PREFIX_YOUR_SECRET
GHOST_REQUEST_ENDPOINT=https://ghostrequest-backend.vercel.app
GHOST_REQUEST_ENVIRONMENT=development
GHOST_REQUEST_SERVICE_NAMESPACE=commerce
GHOST_REQUEST_SERVICE_VERSION=1.0.0
GHOST_REQUEST_SERVICE_INSTANCE_ID=instance-01
GHOST_REQUEST_SAMPLE_RATE=1
```

## 5. Initialization

Create one shared module, e.g. `src/telemetry.ts`:

```ts
import { GhostRequest } from '@ghost-request/node';

export const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT, // default: https://ghostrequest-backend.vercel.app
  serviceName: 'orders-api',
  serviceNamespace: process.env.GHOST_REQUEST_SERVICE_NAMESPACE,
  serviceVersion: process.env.GHOST_REQUEST_SERVICE_VERSION,
  serviceInstanceId: process.env.GHOST_REQUEST_SERVICE_INSTANCE_ID,
  environment: process.env.GHOST_REQUEST_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
  enabled: true,
  sampleRate: 1,
  flushInterval: 5000,
  maxBatchSize: 50,
  maxBufferSize: 1000,
  requestTimeout: 5000,
  shutdownTimeout: 5000,
  maxRetries: 3,
  debug: false,
});
```

## 6. Automatic vs. Manual Instrumentation

| Capability | Mode | API |
| --- | --- | --- |
| Incoming HTTP requests (method, route, sanitized URL, status, duration, outcome) | Automatic via middleware/hooks | `ghostExpressMiddleware`, `registerGhostFastifyHooks`, `withGhostRequestRoute`, `createGhostNestMiddleware` |
| Unhandled HTTP route errors | Automatic via error middleware/interceptor | `ghostExpressErrorMiddleware`, `GhostRequestNestInterceptor`, Fastify `onError` |
| Database queries | **Manual** | `ghost.traceDbQuery(...)` |
| Cache operations (Redis, Memcached) | **Manual** | `ghost.traceCacheOp(...)` |
| Message broker publish/consume | **Manual** | `ghost.traceMessaging(...)` |
| Outbound HTTP calls | **Manual** | `ghost.traceHttpCall(...)` |
| Arbitrary async/sync operations | **Manual** | `ghost.trace(...)` |
| Structured logs | **Manual** | `ghost.log(...)` |

## 7. Quickstart Example (Complete Runnable Script)

File: `quickstart.mjs`

```js
import { GhostRequest } from '@ghost-request/node';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT ?? 'https://ghostrequest-backend.vercel.app',
  serviceName: 'orders-api',
  environment: process.env.GHOST_REQUEST_ENVIRONMENT ?? 'development',
  debug: true,
});

await ghost.trace('orders.create', async (span) => {
  span.setMetadata('currency', 'USD');

  await ghost.traceDbQuery(
    'INSERT INTO orders',
    async () => ({ id: 'ord_1001' }),
    { dbSystem: 'postgresql', collection: 'orders', operation: 'INSERT' },
  );

  ghost.log('info', 'Order created', { metadata: { orderId: 'ord_1001' } });
});

await ghost.shutdown(5000);
console.log('Transport stats:', ghost.getStats());
```

## 8. Framework Integrations

Dedicated step-by-step guides with complete runnable apps:

- [Express](../integrations/express.md)
- [NestJS](../integrations/nestjs.md)
- [Fastify](../integrations/fastify.md)
- [Next.js App Router](../integrations/nextjs.md)

## 9. Manual Spans

`ghost.trace(operationName, fn, options?)` propagates parent-child context automatically across `async/await` via `AsyncLocalStorage`.

```ts
const result = await ghost.trace(
  'checkout.calculate',
  async (span) => {
    span.setMetadata('itemCount', 3);
    span.addMetadata({ region: 'us-east' });
    return { totalCents: 4999 };
  },
  { eventType: 'custom', spanKind: 1 },
);
```

Helper methods verified in `packages/sdk-node/src/client.ts`:

- `ghost.traceDbQuery(operationName, fn, { dbSystem?, collection?, operation?, metadata? })` — scrubs quoted string literals and 4+ digit numbers from `operationName`; sets `eventType: 'db.query'`, `spanKind: 3` (CLIENT).
- `ghost.traceCacheOp(operationName, fn, { cacheSystem?, operation?, serverAddress?, metadata? })` — sets `eventType: 'cache.op'`, `spanKind: 3` (CLIENT).
- `ghost.traceMessaging(operationName, fn, { messagingSystem?, destination?, operation?, direction?: 'producer' | 'consumer', metadata? })` — sets `spanKind: 4` (PRODUCER) or `5` (CONSUMER).
- `ghost.traceHttpCall(method, url, fn, { metadata?, extractStatusCode? })` — sanitizes URL, extracts destination host, records status code/outcome, detects timeouts and connection failures.

`SpanHandle` methods: `setMetadata(key, value)`, `addMetadata(data)`, `setRequest(req)`, `setResponse(res)`, `recordError(error)`, `setStatus('ok' | 'error')`.

## 10. Context Propagation (W3C `traceparent`)

- `ghost.getCurrentTraceContext()` — returns active `TraceContext | undefined`.
- `ghost.getTraceparentHeader()` — formats `00-<traceId>-<spanId>-<flags>`.
- `ghost.injectTraceHeaders(headers)` — clones `headers` with `traceparent` set.
- `ghost.extractTraceContext(headers)` — reads `traceparent` from `Headers` or plain header object.
- `ghost.runWithContext(context, fn)` — executes `fn` inside an explicit context.
- Standalone exports: `formatTraceparent(traceId, spanId, traceFlags?)`, `parseTraceparentHeader(header)`.

Example propagating to a downstream service:

```ts
const headers = ghost.injectTraceHeaders({ 'content-type': 'application/json' });
const res = await ghost.traceHttpCall('GET', 'https://inventory.internal/items', () =>
  fetch('https://inventory.internal/items', { headers }),
);
```

## 11. Structured Logging

```ts
ghost.log('info', 'Invoice finalized', {
  requestId: 'req_42',
  metadata: { invoiceId: 'inv_42', amountCents: 1200 },
});
```

Levels: `'debug' | 'info' | 'warn' | 'error'`. Logs are sent to `POST /api/v1/ingest/logs` and automatically attach the active `traceId` and `spanId` (unless overridden via `options.traceId` / `options.spanId`).

## 12. Error Capture

Errors thrown inside `ghost.trace(...)` are automatically recorded on the span and **rethrown** unchanged. For standalone errors:

```ts
try {
  await sendWebhook();
} catch (err) {
  ghost.captureError(err, {
    operationName: 'webhook.dispatch',
    metadata: { attempt: 3 },
  });
}
```

## 13. Privacy & Redaction

- Query params, request bodies, response bodies, and headers are **off by default**.
- Automatically redacts sensitive keys (`authorization`, `cookie`, `set-cookie`, `password`, `secret`, `token`, `api_key`, `x-api-key`, `credential`, `session`, `ssn`, `credit_card`, `cvv`, exact `env`/`dotenv`/`process_env`), bearer tokens, raw JWTs, `gr_...` keys, `sk_live_`, `sk_test_`, `sk-`, `ghp_`, `AIza` tokens, and the SDK's own configured `apiKey`.
- Strips NoSQL/prototype keys (`$*`, keys containing `.`, `__proto__`, `constructor`, `prototype`).
- Note: Even if `captureHeaders` / `captureRequestBody` / `captureResponseBody` are enabled, the GhostRequest backend replaces `headers`, `requestBody`, `responseBody`, and `body` metadata keys with `[REDACTED]`.

```ts
new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  serviceName: 'orders-api',
  redaction: {
    additionalKeys: ['tax_id', 'x-internal-token'],
    additionalQueryParams: ['invite'],
    replacement: '[REDACTED]',
  },
});
```

## 14. Configuration Reference

Source: `packages/sdk-node/src/config.ts` and `packages/sdk-node/src/types.ts`.

| Option | Type | Default | Env Fallback | Description |
| --- | --- | --- | --- | --- |
| `apiKey` | `string` | *(required)* | — | Project API key (`gr_<prefix>_<secret>`, min 8 chars) |
| `serviceName` | `string` | *(required)* | — | Service name shown in Trace Explorer & Service Map |
| `endpoint` | `string` | `'https://ghostrequest-backend.vercel.app'` | `GHOST_REQUEST_ENDPOINT` | Backend origin (auto-appends `/api/v1/ingest/events` & `/logs`) |
| `serviceNamespace` | `string` | `undefined` | `GHOST_REQUEST_SERVICE_NAMESPACE` | Optional logical namespace (max 120 chars) |
| `serviceVersion` | `string` | `undefined` | `GHOST_REQUEST_SERVICE_VERSION` | Release/build version (max 64 chars) |
| `serviceInstanceId` | `string` | `undefined` | `GHOST_REQUEST_SERVICE_INSTANCE_ID` | Host/pod/instance ID (max 160 chars) |
| `environment` | `string` | `'development'` | `GHOST_REQUEST_ENVIRONMENT`, `NODE_ENV` | Lowercased environment name |
| `enabled` | `boolean` | `true` | — | Disable all telemetry capture when `false` |
| `sampleRate` | `number` | `1` | `GHOST_REQUEST_SAMPLE_RATE` | Probability in `0..1` |
| `flushInterval` | `number` | `5000` | — | Background flush interval (ms, `.unref()` timer) |
| `maxBatchSize` | `number` | `50` | — | Events/logs per HTTP batch (contract max `100`) |
| `maxBufferSize` | `number` | `1000` | — | Ring-style buffer cap; drops oldest when full |
| `requestTimeout` | `number` | `5000` | — | HTTP request timeout (ms) |
| `shutdownTimeout` | `number` | `5000` | — | Drain timeout for `shutdown()` (ms) |
| `maxRetries` | `number` | `3` | — | Retries on network error, `429`, or `5xx` |
| `maxMetadataBytes` | `number` | `16384` | — | Serialized metadata byte limit |
| `maxStackTraceChars` | `number` | `4096` | — | Stack trace character cap |
| `captureQueryParams` | `boolean` | `false` | — | Include sanitized query params in recorded URLs |
| `captureRequestBody` | `boolean` | `false` | — | Opt-in body preview (redacted server-side) |
| `captureResponseBody` | `boolean` | `false` | — | Opt-in response preview (redacted server-side) |
| `maxBodyBytes` | `number` | `2048` | — | Body preview size cap |
| `redaction` | `RedactionConfig` | `{ additionalKeys: [], additionalQueryParams: [], replacement: '[REDACTED]' }` | — | Additional redaction rules |
| `debug` | `boolean` | `false` | — | Log transport status codes (never prints API key) |
| `fetchImpl` | `typeof fetch` | `globalThis.fetch` | — | Custom fetch implementation (primarily for tests) |

## 15. Flushing & Graceful Shutdown

```ts
await ghost.flush();          // Flush events & logs immediately
await ghost.shutdown(5000);   // Idempotent; stops timer & drains buffers
ghost.getStats();             // { queued, sent, dropped, failed }
```

Always call `await ghost.shutdown()` on `SIGTERM`/`SIGINT` and before serverless/CLI exits.

## 16. Verifying Telemetry in Dashboard

1. Open `https://ghostrequest.vercel.app/#/traces`.
2. Select your project and environment (`development`, `staging`, or `production`).
3. Confirm `orders.create` and its child `db.query` span appear in the waterfall.
4. Open **Logs** (`/#/logs`) to confirm `Order created` is linked to the same `traceId`.

## 17. Delivery Guarantees & Resource Bounds

- **At-least-once HTTP delivery** (not exactly-once). Server deduplicates by `(projectId, eventId)`.
- Bounded memory (`maxBufferSize`, drops oldest).
- Batches stay under `500 KB` (backend limit `512 KB`).
- Retries occur on network failures, HTTP `429` (honoring `Retry-After`), and `5xx` with jittered backoff. Permanent `4xx` responses are not retried.

## 18. Troubleshooting

- **`ERR_REQUIRE_ESM`**: `@ghost-request/node` is ESM-only. Add `"type": "module"` to your `package.json`, use `.mjs`, or use dynamic `await import('@ghost-request/node')`.
- **`GhostRequestConfigError`**: Verify `apiKey` (>= 8 chars), `serviceName` (1–120 chars), valid `http(s)` `endpoint`, `sampleRate` (`0..1`), and `maxBatchSize` (`1..100`).
- **Missing spans in short-lived scripts**: Call `await ghost.shutdown()`.
- **High `dropped` in `getStats()`**: Increase `maxBufferSize`, decrease `flushInterval`, or lower `sampleRate`.

## 19. Known Limitations

- Does not auto-instrument database drivers (`pg`, `mongoose`, `prisma`, `redis`) — use `traceDbQuery` / `traceCacheOp` / `trace`.
- `ghostExpressMiddleware` generates a fresh root `traceId` rather than parsing incoming `traceparent` automatically (whereas Fastify hooks and `withGhostRequestRoute` do parse incoming `traceparent`).
- Not yet published to the public npm registry (`0.1.0-beta.1` beta preparation).

## 20. Running SDK Tests

```bash
npm --prefix packages/sdk-node run typecheck
npm --prefix packages/sdk-node run build
npm --prefix packages/sdk-node run test:unit
```

## 21. Related Docs

- [Express Integration](../integrations/express.md) · [NestJS](../integrations/nestjs.md) · [Fastify](../integrations/fastify.md) · [Next.js](../integrations/nextjs.md)
- [Configuration Reference](../reference/configuration.md) · [Redaction Concept](../concepts/redaction.md)
