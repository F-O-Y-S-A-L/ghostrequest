# NestJS Integration Guide

Integrate GhostRequest into a **NestJS** application without adding runtime dependencies on `@nestjs/common` or `rxjs`.

> **Important import note**: `GhostRequest` is exported from `@ghost-request/node`, **not** from `@ghost-request/node/nestjs`. Import `createGhostNestMiddleware`, `GhostRequestNestInterceptor`, and `GhostRequestLifecycle` from `@ghost-request/node/nestjs`.

## Prerequisites

- Node.js `>= 18.17.0`
- ESM-compatible build/runtime for `@ghost-request/node` (`0.1.0-beta.1` is ESM-only)
- `GHOST_REQUEST_API_KEY` and `GHOST_REQUEST_ENDPOINT` configured

## Step 1 — Shared Telemetry Client (`src/telemetry.ts`)

```ts
import { GhostRequest } from '@ghost-request/node';

export const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT ?? 'https://ghostrequest-backend.vercel.app',
  serviceName: 'nestjs-billing-api',
  environment: process.env.GHOST_REQUEST_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
});
```

## Step 2 — Register Middleware & Lifecycle (`src/app.module.ts`)

```ts
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { GhostRequest } from '@ghost-request/node';
import {
  GhostRequestLifecycle,
  createGhostNestMiddleware,
} from '@ghost-request/node/nestjs';
import { ghost } from './telemetry.js';

@Module({
  providers: [
    { provide: GhostRequest, useValue: ghost },
    {
      provide: GhostRequestLifecycle,
      useFactory: () => new GhostRequestLifecycle(ghost),
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    const middleware = createGhostNestMiddleware(ghost, {
      ignore: (req) => req.url === '/health',
    });
    consumer.apply(middleware.use.bind(middleware)).forRoutes('*');
  }
}
```

`GhostRequestLifecycle` implements `onModuleDestroy()` and `beforeApplicationShutdown()` so buffered spans and logs drain automatically during graceful shutdown (call `app.enableShutdownHooks()` in `main.ts`).

## Step 3 — Global Interceptor (`src/main.ts`)

```ts
import { NestFactory } from '@nestjs/core';
import { GhostRequestNestInterceptor } from '@ghost-request/node/nestjs';
import { AppModule } from './app.module.js';
import { ghost } from './telemetry.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalInterceptors(new GhostRequestNestInterceptor(ghost));
  await app.listen(Number(process.env.PORT ?? 3002));
}

bootstrap();
```

`GhostRequestNestInterceptor` preserves `4xx` `HttpException` status codes (e.g. `404 Not Found`) as `client_error` instead of forcing `500`, and only marks unhandled/non-HTTP errors and `5xx` responses as error status.

## Step 4 — Manual Child Spans in Services

```ts
import { Injectable } from '@nestjs/common';
import { GhostRequest } from '@ghost-request/node';

@Injectable()
export class BillingService {
  constructor(private readonly ghost: GhostRequest) {}

  async createInvoice(customerId: string) {
    return this.ghost.traceDbQuery(
      'INSERT INTO invoices',
      async (span) => {
        span.setMetadata('customerId', customerId);
        return { id: 'inv_101' };
      },
      { dbSystem: 'postgresql', collection: 'invoices', operation: 'INSERT' },
    );
  }
}
```

## Related

- [Node.js SDK Guide](../sdk-guides/nodejs.md)
- [Express Integration](./express.md)
