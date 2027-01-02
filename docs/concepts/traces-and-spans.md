# Traces and Spans

A **trace** represents the end-to-end execution of a request or workflow. A trace is made up of **spans**, each representing one unit of work (an HTTP request, database query, cache call, outbound HTTP call, queue publish/consume, or custom function).

## Span Fields

Both the native ingestion contract (`POST /api/v1/ingest/events`) and OTLP/HTTP JSON (`POST /api/v1/otel/v1/traces`) normalize spans with:

- `traceId` — Shared ID linking all spans in the request
- `spanId` — Unique ID for this span
- `parentSpanId` — Optional link to the parent span (null for root spans)
- `operationName` — Human-readable name (e.g. `GET /v1/orders`, `INSERT INTO orders`)
- `eventType` — `http.request`, `http.client`, `db.query`, `cache.op`, `messaging`, `middleware`, `error`, or `custom`
- `spanKind` — OpenTelemetry `0..5` (`1` INTERNAL, `2` SERVER, `3` CLIENT, `4` PRODUCER, `5` CONSUMER)
- `serviceName`, `serviceNamespace`, `serviceVersion`, `serviceInstanceId`, `environment`
- `timestamp`, `duration` (milliseconds), `status` (`ok` or `error`)
- Optional `request`, `response`, `error`, `metadata` (sanitized)

## Idempotency

Every event has a per-project unique index on `(projectId, eventId)`. Retried deliveries with the same `eventId` are counted as `duplicates` rather than stored twice.

## Viewing Traces

Open **Trace Explorer** (`https://ghostrequest.vercel.app/#/traces`) to filter by status, service, environment, or duration, and click any trace to inspect the span waterfall.
