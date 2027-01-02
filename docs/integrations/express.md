# Express Integration Guide

Integrate GhostRequest into an **Express** (ESM) application using `@ghost-request/node`.

## Prerequisites

- Node.js `>= 18.17.0`
- ESM project (`"type": "module"` in `package.json`)
- `@ghost-request/node` installed (see [Node.js SDK Installation](../sdk-guides/nodejs.md#3-installation))
- `GHOST_REQUEST_API_KEY` and `GHOST_REQUEST_ENDPOINT` set

## Project Layout

```text
express-demo/
├── package.json
├── .env
└── src/
    └── server.js
```

## Complete Working Example

File: `src/server.js`

```js
import express from 'express';
import {
  GhostRequest,
  ghostExpressMiddleware,
  ghostExpressErrorMiddleware,
} from '@ghost-request/node';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT ?? 'https://ghostrequest-backend.vercel.app',
  serviceName: 'express-orders-api',
  environment: process.env.GHOST_REQUEST_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
  debug: true,
});

const app = express();
app.use(express.json());

// 1. Register GhostRequest middleware BEFORE routes
app.use(
  ghostExpressMiddleware(ghost, {
    ignore: (req) => req.url === '/health',
    setResponseTraceHeader: true,
    captureHeaders: false,
  }),
);

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/v1/orders', async (req, res, next) => {
  try {
    const order = await ghost.traceDbQuery(
      'INSERT INTO orders',
      async (span) => {
        span.setMetadata('currency', req.body?.currency ?? 'USD');
        return { id: 'ord_1001', status: 'created' };
      },
      { dbSystem: 'postgresql', collection: 'orders', operation: 'INSERT' },
    );

    ghost.log('info', 'Order created', { metadata: { orderId: order.id } });
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

app.get('/v1/fail', () => {
  throw new Error('Simulated Express route failure');
});

// 2. Register error middleware AFTER routes
app.use(ghostExpressErrorMiddleware(ghost));

// 3. Final error response handler
app.use((err, _req, res, _next) => {
  res.status(500).json({ error: err.message });
});

const port = Number(process.env.PORT ?? 3001);
const server = app.listen(port, () => {
  console.log(`Express demo listening on http://localhost:${port}`);
});

const shutdown = async () => {
  server.close();
  await ghost.shutdown(5000);
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
```

## Run & Verify

```bash
export GHOST_REQUEST_API_KEY="gr_YOUR_PREFIX_YOUR_SECRET"
node src/server.js
```

Send requests:

```bash
curl -i -X POST http://localhost:3001/v1/orders \
  -H "Content-Type: application/json" \
  -d '{"currency":"USD"}'

curl -i http://localhost:3001/v1/fail
```

Check the `x-ghost-trace-id` response header, then open [https://ghostrequest.vercel.app/#/traces](https://ghostrequest.vercel.app/#/traces) to inspect `POST /v1/orders` (with its child `db.query` span) and `GET /v1/fail` under **Errors** (`/#/errors`).

## Note on Subpath Imports

You can also import only Express helpers from `@ghost-request/node/express` alongside `GhostRequest` from `@ghost-request/node`.

## Related

- [Node.js SDK Guide](../sdk-guides/nodejs.md)
- [Missing Traces](../troubleshooting/missing-traces.md)
