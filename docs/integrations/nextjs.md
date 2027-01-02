# Next.js App Router Integration Guide

Trace **Next.js App Router** API route handlers (`GET`, `POST`, etc.) using `withGhostRequestRoute` from `@ghost-request/node/fetch`.

`withGhostRequestRoute` runs on the **Node.js runtime**, parses incoming W3C `traceparent` headers, records `http.request` SERVER spans, sanitizes URLs, captures thrown errors, and sets `x-ghost-trace-id` on responses (safely skipping immutable responses like `Response.redirect`).

> **Security rule**: Never use `NEXT_PUBLIC_GHOST_REQUEST_API_KEY`. Keep `GHOST_REQUEST_API_KEY` server-only. For browser-side tracing in Client Components, use [`@ghost-request/web`](../sdk-guides/web.md) exporting to an OpenTelemetry Collector.

## Step 1 — Server Telemetry Client (`lib/telemetry.ts`)

```ts
import { GhostRequest } from '@ghost-request/node';

export const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT ?? 'https://ghostrequest-backend.vercel.app',
  serviceName: 'nextjs-api',
  environment: process.env.GHOST_REQUEST_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
});
```

## Step 2 — Wrap Route Handlers (`app/api/orders/route.ts`)

```ts
import { NextRequest, NextResponse } from 'next/server';
import { withGhostRequestRoute } from '@ghost-request/node/fetch';
import { ghost } from '@/lib/telemetry';

export const runtime = 'nodejs';

export const GET = withGhostRequestRoute<NextRequest>(
  ghost,
  '/api/orders',
  async () => {
    const orders = await ghost.traceDbQuery(
      'SELECT orders',
      async () => [{ id: 'ord_1' }],
      { dbSystem: 'postgresql', collection: 'orders', operation: 'SELECT' },
    );
    return NextResponse.json({ orders });
  },
  { framework: 'nextjs', setResponseTraceHeader: true },
);
```

## Step 3 — Serverless Flushing

In serverless environments (such as Vercel Functions), flush before returning when you need guaranteed export prior to execution freeze:

```ts
export const POST = withGhostRequestRoute<NextRequest>(
  ghost,
  '/api/orders',
  async (req) => {
    try {
      const body = await req.json();
      ghost.log('info', 'Creating order', { metadata: { hasItems: Boolean(body?.items) } });
      return NextResponse.json({ created: true }, { status: 201 });
    } finally {
      await ghost.flush();
    }
  },
);
```

## Related

- [Node.js SDK Guide](../sdk-guides/nodejs.md)
- [React Browser Integration](./react.md)
