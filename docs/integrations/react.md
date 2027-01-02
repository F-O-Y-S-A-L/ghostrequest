# React Integration Guide (Browser RUM)

Trace outgoing API calls from **React** applications using `@ghost-request/web` **without exposing any GhostRequest API key in your browser bundle**.

```text
React Browser App (@ghost-request/web)
  └── POST https://otel.your-domain.com/v1/traces  (no API key)
        └── Your OpenTelemetry Collector  (adds x-api-key server-side)
              └── POST https://ghostrequest-backend.vercel.app/api/v1/otel/v1/traces
```

## Prerequisites

1. A running OpenTelemetry Collector configured with `deploy/otel-collector/otel-collector-config.yaml` and CORS allowing your React origin.
2. Backend API CORS allowing `traceparent` and `tracestate` in `Access-Control-Allow-Headers`.
3. `@ghost-request/web` installed (see [Web SDK Guide](../sdk-guides/web.md#3-installation)).

## Step 1 — Environment Variables (`.env`)

```bash
VITE_OTEL_COLLECTOR_URL=https://otel.your-domain.com/v1/traces
VITE_APP_ENV=production
VITE_API_ORIGIN=https://api.your-domain.com
```

*(Never put `GHOST_REQUEST_API_KEY` in `VITE_*`, `REACT_APP_*`, or `NEXT_PUBLIC_*` variables.)*

## Step 2 — Create Telemetry Instance (`src/telemetry.ts`)

```ts
import { GhostRequestWeb } from '@ghost-request/web';

export const ghostWeb = new GhostRequestWeb({
  collectorEndpoint: import.meta.env.VITE_OTEL_COLLECTOR_URL,
  serviceName: 'storefront-react',
  serviceNamespace: 'web',
  environment: import.meta.env.VITE_APP_ENV ?? 'production',
  framework: 'react',
  propagateTraceHeaderOrigins: [import.meta.env.VITE_API_ORIGIN],
  sampleRate: 1,
  batchSize: 20,
});

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    void ghostWeb.flush();
  });
}
```

## Step 3 — Use `tracedFetch` Inside Components or Hooks

```tsx
import { useEffect, useState } from 'react';
import { ghostWeb } from './telemetry';

export function OrdersList() {
  const [orders, setOrders] = useState<Array<{ id: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    ghostWeb
      .tracedFetch(`${import.meta.env.VITE_API_ORIGIN}/v1/orders`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (active) setOrders(data.orders ?? []);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);

  if (error) return <p>Error: {error}</p>;
  return (
    <ul>
      {orders.map((o) => (
        <li key={o.id}>{o.id}</li>
      ))}
    </ul>
  );
}
```

## Verify End-to-End Trace Correlation

1. Trigger `OrdersList` in the browser and confirm the outgoing API request includes the `traceparent` header.
2. Confirm the `POST` to your Collector returns `200`/`202`.
3. Open **Service Map** (`/#/service-map`) and confirm `storefront-react` appears with `source.type = "browser"` connected to your backend API service.

## Related

- [Web SDK Guide](../sdk-guides/web.md)
- [Collector Errors](../troubleshooting/collector-errors.md)
