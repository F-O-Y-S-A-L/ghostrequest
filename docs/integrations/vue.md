# Vue Integration Guide (Browser RUM)

Trace outgoing API calls from **Vue 3** applications using `@ghost-request/web` exporting through your OpenTelemetry Collector (**never** embed a GhostRequest API key in browser code).

## Step 1 — Environment Variables (`.env`)

```bash
VITE_OTEL_COLLECTOR_URL=https://otel.your-domain.com/v1/traces
VITE_APP_ENV=production
VITE_API_ORIGIN=https://api.your-domain.com
```

## Step 2 — Telemetry Module (`src/telemetry.ts`)

```ts
import { GhostRequestWeb } from '@ghost-request/web';

export const ghostWeb = new GhostRequestWeb({
  collectorEndpoint: import.meta.env.VITE_OTEL_COLLECTOR_URL,
  serviceName: 'storefront-vue',
  serviceNamespace: 'web',
  environment: import.meta.env.VITE_APP_ENV ?? 'production',
  framework: 'vue',
  propagateTraceHeaderOrigins: [import.meta.env.VITE_API_ORIGIN],
});

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    void ghostWeb.flush();
  });
}
```

## Step 3 — Use Inside a Vue Composable (`src/composables/useOrders.ts`)

```ts
import { ref } from 'vue';
import { ghostWeb } from '../telemetry';

export function useOrders() {
  const orders = ref<Array<{ id: string }>>([]);
  const error = ref<string | null>(null);

  async function load() {
    error.value = null;
    try {
      const res = await ghostWeb.tracedFetch(`${import.meta.env.VITE_API_ORIGIN}/v1/orders`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      orders.value = data.orders ?? [];
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Request failed';
    }
  }

  return { orders, error, load };
}
```

## Step 4 — Verify CORS & Dashboard

- Collector must allow your Vue origin via CORS.
- Backend API must allow `traceparent` and `tracestate` in `Access-Control-Allow-Headers`.
- Open **Service Map** (`/#/service-map`) and confirm `storefront-vue` is tagged with `source.type = "browser"`.

## Related

- [Web SDK Guide](../sdk-guides/web.md)
- [React Integration](./react.md)
