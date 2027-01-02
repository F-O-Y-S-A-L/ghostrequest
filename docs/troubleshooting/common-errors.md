# Troubleshooting: Common Errors

Symptom → Cause → Diagnosis → Fix → Verification for the most frequent errors across GhostRequest SDKs and APIs.

## `400 Bad Request` on Ingestion

- **Cause**: Invalid JSON envelope or event fields violate contract constraints (e.g. missing `schemaVersion: "1.0"`, negative `duration`, timestamp outside `-30d..+24h`).
- **Diagnosis**: Inspect the `results` array in the HTTP response body (or enable `debug: true` in Node.js/Python).
- **Fix**: Ensure payloads match [`backend/docs/TELEMETRY_CONTRACT.md`](../../backend/docs/TELEMETRY_CONTRACT.md).
- **Verification**: Resend and confirm HTTP `202 Accepted` with `"rejected": 0`.

## `413 Payload Too Large`

- **Cause**: HTTP body exceeds `INGEST_MAX_BODY_BYTES` (default `512 KB`) or batch exceeds `INGEST_MAX_BATCH_SIZE` (default `100` events).
- **Fix**: Lower `maxBatchSize` (e.g. `20–50`) or shrink metadata payloads.

## `415 Unsupported Media Type` on `/api/v1/otel/*`

- **Cause**: Request sent `application/x-protobuf` or `application/grpc` directly.
- **Fix**: Switch to `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` or route through the bundled OpenTelemetry Collector. See [Collector Errors](./collector-errors.md).

## `429 Too Many Requests`

- **Cause**: Per-API-key request rate limit or per-project event quota exceeded.
- **Fix**: Reduce `sampleRate` (e.g. `0.2`), increase `flushInterval`, or wait for the `Retry-After` header duration.

## `ERR_REQUIRE_ESM` (Node.js)

- **Cause**: Calling `require('@ghost-request/node')` or `require('@ghost-request/web')`. Both packages are **ESM-only** (`"type": "module"`).
- **Fix**: Add `"type": "module"` to your `package.json`, rename the file to `.mjs`, or use `await import('@ghost-request/node')`.

## `ValueError` / `GhostRequestConfigError` / `ArgumentException` on Startup

- **Cause**: Missing `apiKey`, invalid `endpoint` URL, or `sampleRate` outside `0..1`.
- **Fix**: Verify `GHOST_REQUEST_API_KEY` and `GHOST_REQUEST_ENDPOINT` are loaded before initializing the client.
