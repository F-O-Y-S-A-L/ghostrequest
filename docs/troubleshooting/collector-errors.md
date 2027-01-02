# Troubleshooting: OpenTelemetry Collector Errors

## `415 Unsupported Media Type`

- **Symptom**: OTel SDK or Collector logs `415 Unsupported Media Type` from `https://ghostrequest-backend.vercel.app/api/v1/otel/v1/*`.
- **Cause**: GhostRequest accepts `OTLP/HTTP JSON` (`Content-Type: application/json`) directly. `application/x-protobuf` and `application/grpc` are rejected directly.
- **Fix**:
  - For direct export: set `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` and `OTEL_EXPORTER_OTLP_ENDPOINT=https://ghostrequest-backend.vercel.app/api/v1/otel`.
  - For Protobuf/gRPC: route through the bundled Collector (`docker compose -f docker-compose.otel.yml up`) configured with `otlphttp` JSON encoding (`deploy/otel-collector/otel-collector-config.yaml`).

## Browser CORS Errors Against Collector

- **Symptom**: Browser console shows `Access-Control-Allow-Origin` or preflight failure when `@ghost-request/web` posts to the Collector.
- **Fix**: Add your frontend origin (e.g. `https://app.your-domain.com`) to `receivers.otlp.protocols.http.cors.allowed_origins` in your Collector config and allow `Content-Type`.

## Browser CORS Errors Against Your Backend API

- **Symptom**: Preflight fails with `Request header field traceparent is not allowed by Access-Control-Allow-Headers`.
- **Fix**: Add `traceparent` and `tracestate` to your backend CORS `allowedHeaders` (or remove the origin from `propagateTraceHeaderOrigins` temporarily).

## Collector `401 Unauthorized` Upstream

- **Cause**: Collector exporter missing or passing an invalid `x-api-key` header.
- **Fix**: Ensure `GHOST_REQUEST_API_KEY` is exported in the Collector container/pod environment and referenced inside the `otlphttp` exporter headers.

## Verify Collector Health & Backend Target

```bash
curl https://ghostrequest-backend.vercel.app/api/v1/otel/capabilities
```
