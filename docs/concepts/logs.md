# Structured Logs

GhostRequest ingests structured application logs and links them to active traces so you can jump between span timelines and log entries.

## Ingestion Endpoints

- **Native API**: `POST /api/v1/ingest/logs` (`x-api-key`) — used by `@ghost-request/node` (`ghost.log()`) and Python `ghost-request` (`client.capture_log()`).
- **OTLP/HTTP JSON**: `POST /api/v1/otel/v1/logs` (`x-api-key`) — used by official OpenTelemetry log exporters and the Collector.

## Supported Log Levels

`debug`, `info`, `warn`, `error`

## Automatic Trace Correlation

When emitted inside an active span (`ghost.trace(...)` in Node.js or `with client.start_span(...)` in Python), `traceId` and `spanId` are attached automatically.

```ts
await ghost.trace('orders.finalize', async () => {
  ghost.log('info', 'Invoice emailed', {
    requestId: 'req_123',
    metadata: { invoiceId: 'inv_42' },
  });
});
```

## Privacy

All log messages and metadata pass through the same secret redaction rules before transmission and on ingestion (see [Redaction](./redaction.md)).

## Viewing Logs

Open **Logs** (`https://ghostrequest.vercel.app/#/logs`), backed by `GET /api/v1/logs` (JWT auth).
