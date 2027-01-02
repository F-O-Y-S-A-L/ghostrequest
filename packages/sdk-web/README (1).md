# @ghost-request/web

Lightweight, zero-dependency browser Real User Monitoring (RUM) SDK for **Ghost Request**.

Exports OpenTelemetry OTLP/HTTP JSON traces to your own OpenTelemetry Collector endpoint so **Ghost Request backend API keys are never embedded in browser bundles**.

## Format & Compatibility

- **Zero runtime dependencies**
- **ESM-only** (`"type": "module"`) with TypeScript declarations (`.d.ts`)
- Works in modern browsers supporting `fetch`, `URL`, `Headers`, and `crypto.getRandomValues` (React, Vue, Angular, and vanilla apps)
- Build/tooling tested on **Node.js >= 18.17.0**
- **Full Guide**: [`docs/sdk-guides/web.md`](../../docs/sdk-guides/web.md) · **Distribution status**: `0.1.0-beta.1` (not yet published to npm)

## Installation

```bash
# Public beta channel
npm install @ghost-request/web@beta
```

For local testing before publishing to npm:

```bash
npm --prefix packages/sdk-web run build
npm --prefix packages/sdk-web pack
npm install ./packages/sdk-web/ghost-request-web-0.1.0-beta.1.tgz
```

## Quick Start

```ts
import { GhostRequestWeb, sanitizeBrowserUrl } from '@ghost-request/web';

export const ghostWeb = new GhostRequestWeb({
  collectorEndpoint: 'https://otel.example.com/v1/traces',
  serviceName: 'storefront-web',
  serviceNamespace: 'web',
  serviceVersion: '1.2.0',
  environment: 'production',
  framework: 'react', // 'react' | 'vue' | 'angular' | 'vanilla'
  propagateTraceHeaderOrigins: ['https://api.example.com'],
  sampleRate: 1,
  batchSize: 20,
  maxQueueSize: 200,
});

// Traced browser fetch (works identically in React, Vue, and Angular)
const res = await ghostWeb.tracedFetch('https://api.example.com/v1/cart');

// Flush queued spans (e.g., on pagehide / visibilitychange)
window.addEventListener('pagehide', () => {
  void ghostWeb.flush();
});

// Optional helper for safe logging/navigation URLs
const safe = sanitizeBrowserUrl(window.location.href);
```

## Security Defaults

- **No API keys in browser code**: requires an OTel Collector URL (`collectorEndpoint`). Configure your Collector to export OTLP/HTTP JSON upstream to `https://ghostrequest-backend.vercel.app/api/v1/otel` with `x-api-key` stored server-side.
- **Allowlisted trace propagation**: W3C `traceparent` headers are injected **only** into origins listed in `propagateTraceHeaderOrigins` (your backend CORS policy must allow `traceparent`).
- **URL sanitization**: strips URL credentials (`user:pass@`), fragments (`#...`), and redacts sensitive query parameters (`token`, `access_token`, `refresh_token`, `api_key`, `apikey`, `key`, `secret`, `password`, `passwd`, `sig`, `signature`, `auth`, `code`, `session`, `sessionid`).
- **No payload capture**: never captures request bodies, response bodies, cookies, or `Authorization` headers.
- **Browser tagging**: stamps every span and resource with `source.type = "browser"` so browser RUM is cleanly separated from server telemetry.
- **Fail-safe flushing**: collector export failures return `false` from `flush()` and never throw into application code.

## API

- `new GhostRequestWeb(config: GhostWebConfig)`
- `ghostWeb.shouldPropagateTraceHeader(targetUrl: string): boolean`
- `ghostWeb.tracedFetch(input: string | URL, init?: RequestInit): Promise<Response>`
- `ghostWeb.flush(): Promise<boolean>`
- `sanitizeBrowserUrl(rawUrl: string): string`
