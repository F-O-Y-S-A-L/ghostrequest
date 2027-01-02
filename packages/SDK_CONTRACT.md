# Ghost Request Cross-SDK Contract (v1.1)

This contract documents the canonical wire protocol implemented by the **native** Ghost Request SDKs (`@ghost-request/node` and Python `ghost-request`). Languages without a native SDK in this repo (Go, Java, .NET, PHP, Ruby, Rust, Kotlin, Scala, Elixir) integrate via **official OpenTelemetry SDKs / auto-instrumentation agents** exporting OTLP/HTTP JSON directly or through the OpenTelemetry Collector (`deploy/otel-collector/otel-collector-config.yaml`).

## Authentication
- Header: `x-api-key: gr_<prefix>_<secret>` (or `Authorization: ApiKey gr_...` / `Authorization: Bearer gr_...`).
- The backend resolves `projectId` strictly from the verified API key hash — never trust a payload `projectId`.

## Endpoints
1. `POST /api/v1/ingest/events` — `{ "events": [TelemetryEvent] }`
2. `POST /api/v1/ingest/logs` — `{ "logs": [LogEntry] }`
3. `POST /api/v1/otel/v1/traces` — OTLP/HTTP JSON (`resourceSpans`)
4. `POST /api/v1/otel/v1/metrics` — OTLP/HTTP JSON (`resourceMetrics`)
5. `POST /api/v1/otel/v1/logs` — OTLP/HTTP JSON (`resourceLogs`)
6. `GET /api/v1/otel/capabilities` — Supported transport formats, semantic conventions, and native vs. external SDK status

### Transport Support
- **Supported**: `OTLP/HTTP JSON` (`application/json`).
- **Not yet supported directly** (returns `415 Unsupported Media Type`): `application/x-protobuf` and `application/grpc`. Use `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` or route through the OpenTelemetry Collector.

## Canonical Service Identity
All SDKs and OTel exporters should emit these resource attributes (or equivalent SDK config fields):
- `service.name` (`serviceName`) — required logical service name
- `service.namespace` (`serviceNamespace`) — optional namespace to disambiguate identically named services
- `service.version` (`serviceVersion`) — optional release/version string
- `deployment.environment.name` (legacy fallback: `deployment.environment`) — environment name
- `service.instance.id` (`serviceInstanceId`) — optional pod/container/instance ID (collapsed onto the logical node in the Service Map)

## TelemetryEvent (schemaVersion `"1.0"`)
Required: `schemaVersion`, `eventId`, `traceId`, `spanId`, `timestamp` (UTC ISO-8601), `eventType`, `serviceName`, `environment`, `operationName`, `duration` (ms), `status` (`"ok" | "error"`).
Optional: `parentSpanId`, `serviceNamespace`, `serviceVersion`, `serviceInstanceId`, `spanKind` (`0..5`, OTel `SpanKind`), `request`, `response`, `error`, `metadata`.

`eventType` values: `http.request`, `http.client`, `db.query`, `cache.op`, `messaging`, `middleware`, `error`, `custom`.

## Required Native SDK Behaviors
- Client-side redaction of sensitive keys (`password`, `token`, `authorization`, `api_key`, `cookie`, etc.) and common secret token patterns before transmission.
- Strip keys starting with `$` or containing `.`. (Use dot-free semantic keys inside `metadata` such as `dbSystem`, `cacheSystem`, `messagingSystem`, `messagingDestination`, `serverAddress`, `sdkLanguage`, `framework`.)
- Propagate W3C `traceparent` (`00-<32hex>-<16hex>-<2hex>`) across language boundaries.
- Bounded in-memory queue with batching, exponential retry on `5xx`/`429`/network errors (no retry on `4xx` except `429`), request timeout, configurable sampling (`sampleRate`), and graceful `shutdown()` flush.

## Canonical Security & Redaction Contract

All GhostRequest SDKs (Node.js, Python, Go, Java, PHP, .NET, and Web RUM) must apply consistent, case-insensitive, client-side redaction before telemetry leaves the host process or browser:

1. **Key normalization**: Normalize header, attribute, metadata, and query parameter names by lowercasing and replacing `-` with `_` before matching against the sensitive-key set (so both hyphenated and underscored variants match identically).
2. **Minimum sensitive header / attribute / query keys** (case-insensitive, `-` normalized to `_`):
   - `authorization`
   - `x-api-key` / `x_api_key`
   - `set-cookie` / `set_cookie`
   - `cookie`
   - `password` / `passwd`
   - `secret` / `client_secret` / `private_key`
   - `token` / `access_token` / `refresh_token` / `id_token`
   - `api_key` / `apikey`
   - `session` / `sessionid`
   - Query-specific additions: `auth`, `code`, `key`, `sig`, `signature`
   - Ordinary fields such as `environment` must be preserved (do not over-redact).
3. **Secret value patterns** (replaced with `[REDACTED]` in strings, error messages, span names, URLs, attributes, and stringified non-string/nested values):
   - Bearer tokens: `Bearer <token>` (case-insensitive)
   - GhostRequest API keys: `gr_<8 hex>_<8+ chars>`
   - Provider secret keys: `sk_live_`, `sk_test_`, and `sk-` followed by `12+` key characters (guarded by non-word boundaries to avoid over-redacting ordinary words such as `risk-` or `task-`)
   - GitHub tokens: `ghp_<12+ chars>` (or stricter `20+` where applicable)
   - Google API keys: `AIza<12+ chars>`
   - Additional native Node.js protections: raw JWTs (`eyJ...`), AWS access keys (`AKIA...`), embedded credentials in DB URIs (`mongodb://`, `postgres://`, `mysql://`, `redis://`), and `password=/passwd=/secret=/token=/api_key=` assignments.
4. **URL sanitization**:
   - Always strip URL credentials (`username:password@`) and fragments (`#...`).
   - Redact sensitive query parameters using normalized key matching, and scrub secret value patterns from the remaining URL path and query values.
5. **Non-string, nested map/object, and array values**:
   - Recursively sanitize nested maps/dictionaries/objects and lists/arrays/slices before serialization (bounded recursion depth).
   - Never emit raw `ToString()` / `String.valueOf()` / `fmt.Sprintf("%v")` output without passing through secret-value redaction.
6. **Zero credential logging**: SDKs must never print, log, or throw configured API keys.
7. **Browser RUM (`@ghost-request/web`) rule**: Never embed server API keys in browser bundles, never capture request headers or bodies, and propagate W3C `traceparent` only to explicitly allowlisted origins.

