# Fastify Integration Guide

Integrate GhostRequest into a **Fastify** application using `registerGhostFastifyHooks` from `@ghost-request/node/fastify`.

Fastify hooks automatically:
- Parse incoming W3C `traceparent` headers (`onRequest`)
- Attach `x-ghost-trace-id` response headers
- Capture unhandled errors (`onError`)
- Record `http.request` SERVER spans with sanitized routes and URLs (`onResponse`)

## Complete Working Example

File: `src/server.js`

```js
import Fastify from 'fastify';
import { GhostRequest } from '@ghost-request/node';
import { registerGhostFastifyHooks } from '@ghost-request/node/fastify';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT ?? 'https://ghostrequest-backend.vercel.app',
  serviceName: 'fastify-catalog-api',
  environment: process.env.GHOST_REQUEST_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
});

const fastify = Fastify({ logger: true });

registerGhostFastifyHooks(fastify, ghost, {
  ignore: (req) => req.url === '/health',
  setResponseTraceHeader: true,
  captureHeaders: false,
});

fastify.get('/health', async () => ({ ok: true }));

fastify.get('/v1/products/:id', async (request) => {
  const product = await ghost.traceCacheOp(
    'redis.get product',
    async () => ({ id: request.params.id, name: 'Widget' }),
    { cacheSystem: 'redis', operation: 'GET' },
  );
  return product;
});

fastify.addHook('onClose', async () => {
  await ghost.shutdown(5000);
});

await fastify.listen({ port: Number(process.env.PORT ?? 3003), host: '0.0.0.0' });
```

## Verify Distributed Propagation

```bash
curl -i http://localhost:3003/v1/products/42 \
  -H "traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
```

Open **Trace Explorer** (`/#/traces`) and verify that `GET /v1/products/:id` appears linked under trace `4bf92f3577b34da6a3ce929d0e0e4736` with `parentSpanId` `00f067aa0ba902b7`.

## Related

- [Node.js SDK Guide](../sdk-guides/nodejs.md)
- [Context Propagation](../concepts/context-propagation.md)
