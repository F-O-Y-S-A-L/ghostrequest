# Metrics

GhostRequest provides two metric sources:

1. **Derived trace analytics** (`GET /api/v1/analytics/overview`, `/slow`, `/database`, `/external`):
   - `totalRequests`, `successfulRequests`, `failedRequests`, `successRate`, `errorRate`, `avgDuration`
   - Latency percentiles: `p50`, `p75`, `p90`, `p95`, `p99` computed via MongoDB 7 `$percentile` (`method: 'approximate'`, t-digest). Responses return `null` when no telemetry exists and explicitly declare `percentileMethod: 'mongodb-tdigest-approximate'`.
   - Time-bucketed trends (hourly UTC for `<= 48h`, daily UTC otherwise, capped at `48` buckets) and environment comparisons.
2. **OTLP/HTTP JSON metrics ingestion** (`POST /api/v1/otel/v1/metrics`, `x-api-key` auth) and `GET /api/v1/otel/metrics` (JWT auth).

> **Note**: The lightweight native SDKs (`@ghost-request/node`, `ghost-request`, `sdk-go`, `sdk-java`, `sdk-php`, `sdk-dotnet`) focus on tracing (plus logs in Node/Python). To export custom OTLP metrics, send `OTLP/HTTP JSON` to `https://ghostrequest-backend.vercel.app/api/v1/otel/v1/metrics` via an official OpenTelemetry SDK or the bundled Collector.
