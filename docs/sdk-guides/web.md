# Web (Browser) SDK (`@ghost-request/web`)

**Version**: `0.1.0-beta.1` · **Module format**: ESM-only (`"type": "module"`) · **Runtime dependencies**: zero · **Status**: Beta prepared (unit tests & build verified; not yet published to npm).

---

## 1. Overview

`@ghost-request/web` is a lightweight browser Real User Monitoring (RUM) helper for React, Vue, Angular, and vanilla JavaScript/TypeScript applications.

**Security-first design**: Browser apps **never** embed a GhostRequest backend `x-api-key`. Instead, `@ghost-request/web` exports OTLP/HTTP JSON spans to **your own OpenTelemetry Collector**, and the Collector attaches `x-api-key` server-side before forwarding to `https://ghostrequest-backend.vercel.app/api/v1/otel/v1/traces`.

Every exported span and resource is stamped with `source.type = "browser"` so browser RUM is cleanly distinguished from backend services in Service Map and Trace Explorer.

## 2. Requirements

- Modern browsers supporting `fetch`, `URL`, `Headers`, and `crypto.getRandomValues`
- A deployed **OpenTelemetry Collector** with CORS enabled for your frontend origin (see [`deploy/otel-collector/otel-collector-config.yaml`](../../deploy/otel-collector/otel-collector-config.yaml))
- Node.js `>= 18.17.0` for build/tooling

## 3. Installation

### Once published to npm

```bash
npm install @ghost-request/web@beta
```

### Current beta installation (local tarball from this repo)

**macOS / Linux:**

```bash
npm --prefix packages/sdk-web run build
npm --prefix packages/sdk-web pack
npm install ./packages/sdk-web/ghost-request-web-0.1.0-beta.1.tgz
```

**Windows (PowerShell):**

```powershell
npm --prefix packages/sdk-web run build
npm --prefix packages/sdk-web pack
npm install .\packages\sdk-web\ghost-request-web-0.1.0-beta.1.tgz
```

## 4. Environment Configuration

Store only **public** Collector URLs and service metadata in browser env vars — **never** `GHOST_REQUEST_API_KEY`:

```bash
VITE_OTEL_COLLECTOR_URL=https://otel.your-domain.com/v1/traces
VITE_APP_ENV=production
VITE_APP_VERSION=1.2.0
```

## 5. Initialization

File: `src/telemetry.ts`

```ts
import { GhostRequestWeb } from '@ghost-request/web';

export const ghostWeb = new GhostRequestWeb({
  collectorEndpoint: import.meta.env.VITE_OTEL_COLLECTOR_URL,
  serviceName: 'storefront-web',
  serviceNamespace: 'web',
  serviceVersion: import.meta.env.VITE_APP_VERSION,
  environment: import.meta.env.VITE_APP_ENV ?? 'production',
  framework: 'react', // 'react' | 'vue' | 'angular' | 'vanilla'
  propagateTraceHeaderOrigins: ['https://api.your-domain.com'],
  sampleRate: 1,
  batchSize: 20,
  maxQueueSize: 200,
});
```

## 6. Automatic vs. Manual Instrumentation

| Capability | Mode | API |
| --- | --- | --- |
| Outgoing `fetch` tracing & status recording | Wrapper call | `ghostWeb.tracedFetch(input, init)` |
| W3C `traceparent` injection (allowlisted origins only) | Automatic inside `tracedFetch` | `propagateTraceHeaderOrigins` |
| Safe URL sanitization for logs/navigation | Helper | `sanitizeBrowserUrl(rawUrl)` |
| Global `fetch` monkey-patching / Web Vitals / error listeners | **Not included** | Implement separately or use OTel Web packages |

## 7. Quickstart Example

```ts
import { GhostRequestWeb } from '@ghost-request/web';

const ghostWeb = new GhostRequestWeb({
  collectorEndpoint: 'https://otel.your-domain.com/v1/traces',
  serviceName: 'storefront-web',
  framework: 'vanilla',
  propagateTraceHeaderOrigins: ['https://api.your-domain.com'],
});

export async function loadOrders() {
  const res = await ghostWeb.tracedFetch('https://api.your-domain.com/v1/orders');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Drain queued spans before tab unload
window.addEventListener('pagehide', () => {
  void ghostWeb.flush();
});
```

## 8. Framework Integrations

- [React](../integrations/react.md)
- [Vue](../integrations/vue.md)
- Angular & Vanilla: see [Other Frameworks](../integrations/other-frameworks.md)

## 9. Manual Spans

`@ghost-request/web` intentionally provides a minimal surface (`tracedFetch`, `shouldPropagateTraceHeader`, `flush`, `sanitizeBrowserUrl`). For custom browser spans or Core Web Vitals, pair with official `@opentelemetry/sdk-trace-web` exporting to the same Collector.

## 10. Context Propagation (W3C `traceparent`)

`tracedFetch` generates a W3C `traceparent` header (`00-<traceId>-<spanId>-01`) and attaches it **only** when the target URL origin matches `propagateTraceHeaderOrigins` (exact string or `RegExp`).

Your backend **must** allow `traceparent` in CORS:

```text
Access-Control-Allow-Headers: Content-Type, Authorization, traceparent, tracestate
```

Check programmatically with:

```ts
ghostWeb.shouldPropagateTraceHeader('https://api.your-domain.com/v1/orders'); // true
ghostWeb.shouldPropagateTraceHeader('https://third-party.example.com/pixel'); // false
```

## 11. Structured Logging

Browser log ingestion is **not** part of `@ghost-request/web` because direct API-key access from browsers is prohibited by design.

## 12. Error Capture

When `tracedFetch` catches a network error or receives HTTP `>= 500`, it marks the exported span with `status: { code: 2, message: ... }` and rethrows network errors unchanged.

## 13. Privacy & Redaction

- Never captures request bodies, response bodies, cookies, or `Authorization` headers.
- `sanitizeBrowserUrl()` strips URL credentials (`user:pass@`), fragments (`#...`), and redacts sensitive query keys (`authorization`, `cookie`, `set_cookie`, `x_api_key`, `token`, `access_token`, `refresh_token`, `id_token`, `api_key`, `apikey`, `key`, `secret`, `client_secret`, `password`, `passwd`, `sig`, `signature`, `auth`, `code`, `session`, `sessionid`).
- Scrubs inline secret patterns (`Bearer ...`, `gr_...`, `sk_live_`, `sk_test_`, `sk-`, `ghp_`, `AIza`).

## 14. Configuration Reference

Source: `packages/sdk-web/src/index.ts`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `collectorEndpoint` | `string` | *(required)* | Public OTel Collector OTLP/HTTP JSON traces URL |
| `serviceName` | `string` | *(required)* | Browser app name (falls back to `'browser-app'` if empty string after trim) |
| `serviceNamespace` | `string` | `undefined` | Optional namespace |
| `serviceVersion` | `string` | `undefined` | App version |
| `environment` | `string` | `'production'` | Lowercased environment |
| `framework` | `'react' \| 'vue' \| 'angular' \| 'vanilla'` | `'vanilla'` | Recorded as resource & span attribute |
| `propagateTraceHeaderOrigins` | `Array<string \| RegExp>` | `[]` | Origins allowed to receive `traceparent` |
| `sampleRate` | `number` | `1` | Probability in `0..1` |
| `batchSize` | `number` | `20` | Auto-flush threshold |
| `maxQueueSize` | `number` | `200` | In-memory cap; drops oldest when full |
| `fetchImpl` | `typeof fetch` | `globalThis.fetch` | Optional fetch override (useful for tests) |

## 15. Flushing & Lifecycle

`flush()` sends queued spans with `keepalive: true` and returns `Promise<boolean>` (`false` on network/Collector error — never throws). Trigger it on `pagehide` or `visibilitychange`.

## 16. Verifying Telemetry in Dashboard

1. Ensure your Collector is running and forwarding to `https://ghostrequest-backend.vercel.app/api/v1/otel` with `x-api-key`.
2. Open **Trace Explorer** (`/#/traces`) and filter by your browser `serviceName`.
3. Open **Service Map** (`/#/service-map`) and confirm your browser app appears tagged as `browser`.

## 17. Delivery Guarantees & Resource Bounds

- Bounded queue (`maxQueueSize`, default `200`, drops oldest).
- Single-attempt `fetch(..., { keepalive: true })` per flush — best-effort, fail-safe.

## 18. Troubleshooting

- **CORS error on API calls after enabling `propagateTraceHeaderOrigins`**: Add `traceparent` and `tracestate` to your backend's `Access-Control-Allow-Headers`.
- **CORS error on Collector POST**: Configure `cors.allowed_origins` on the Collector OTLP HTTP receiver.
- **Constructor throws `GhostRequestWeb requires collectorEndpoint`**: Provide your Collector URL (never GhostRequest's authenticated backend URL).

## 19. Known Limitations

- No automatic Web Vitals, console/unhandledrejection listeners, or global `fetch` patching.
- No retries on Collector flush failure.
- Not yet published to npm (`0.1.0-beta.1` beta preparation).

## 20. Running SDK Tests

```bash
npm --prefix packages/sdk-web run typecheck
npm --prefix packages/sdk-web run build
npm --prefix packages/sdk-web test
```

## 21. Related Docs

- [React Integration](../integrations/react.md) · [Vue Integration](../integrations/vue.md)
- [Collector Errors](../troubleshooting/collector-errors.md) · [Context Propagation](../concepts/context-propagation.md)
