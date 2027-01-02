# Go SDK (`github.com/ghost-request/sdk-go`)

**Target version**: `v0.1.0-beta.1` · **Go**: `1.22+` · **External dependencies**: zero · **Status**: Source prepared; **not compiled or executed locally** (Go toolchain is not installed in the AI Studio container; CI job `sdk-go` is configured in `.github/workflows/ci.yml`).

> **Module path warning**: `packages/sdk-go/go.mod` currently declares `module github.com/ghost-request/sdk-go`. Because no git remote exists in this workspace, verify the canonical public GitHub repository path **before** creating a Go module tag. If hosted in a monorepo, Go requires `module github.com/<org>/<repo>/packages/sdk-go` and tag `packages/sdk-go/v0.1.0-beta.1`.

---

## 1. Overview

Zero-dependency Go SDK exporting standards-compliant **OTLP/HTTP JSON** spans directly to `POST /api/v1/otel/v1/traces` with W3C `traceparent` propagation, batching, retries, sampling, redaction, graceful shutdown, and `net/http` middleware.

## 2. Requirements

- Go `1.22+`
- Zero external module dependencies

## 3. Installation

### Standalone repository (once published)

```bash
go get github.com/ghost-request/sdk-go@v0.1.0-beta.1
```

### Monorepo subpackage (if hosted under a monorepo)

```bash
go get github.com/<org>/<repo>/packages/sdk-go@v0.1.0-beta.1
```

### Local workspace testing (`go.mod` `replace` directive)

```text
replace github.com/ghost-request/sdk-go => ../path/to/packages/sdk-go
```

## 4. Environment Configuration

```bash
GHOST_REQUEST_API_KEY=gr_YOUR_PREFIX_YOUR_SECRET
GHOST_REQUEST_ENDPOINT=https://ghostrequest-backend.vercel.app
GHOST_REQUEST_SERVICE_NAME=orders-api
GHOST_REQUEST_SERVICE_NAMESPACE=commerce
GHOST_REQUEST_SERVICE_VERSION=1.0.0
GHOST_REQUEST_SERVICE_INSTANCE_ID=pod-1
GHOST_REQUEST_ENVIRONMENT=production
GHOST_REQUEST_SAMPLE_RATE=1.0
```

Also reads `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, and `APP_ENV` as fallbacks.

## 5. Initialization

```go
cfg := ghostrequest.ConfigFromEnv()
cfg.ServiceName = "orders-api"

client, err := ghostrequest.NewClient(cfg)
if err != nil {
    panic(err)
}
defer client.Shutdown(context.Background())
```

## 6. Automatic vs. Manual Instrumentation

| Capability | Mode | API |
| --- | --- | --- |
| `net/http` server requests | Automatic middleware | `client.HTTPMiddleware(mux)` |
| Outgoing `http.Request` | Wrapper call | `client.TraceHTTPCall(ctx, req)` |
| Database queries | **Manual** | `client.TraceDBQuery(ctx, dbSystem, op, fn)` |
| Cache operations | **Manual** | `client.TraceCacheOp(ctx, cacheSystem, op, fn)` |
| Messaging (producer/consumer) | **Manual** | `client.TraceMessaging(ctx, system, destination, consumer, fn)` |
| Custom spans | **Manual** | `client.StartSpan(ctx, name, kind)` |

## 7. Quickstart Example (`net/http`)

File: `main.go`

```go
package main

import (
	"context"
	"net/http"
	"os"

	ghostrequest "github.com/ghost-request/sdk-go"
)

func main() {
	client, err := ghostrequest.NewClient(ghostrequest.Config{
		APIKey:      os.Getenv("GHOST_REQUEST_API_KEY"),
		Endpoint:    os.Getenv("GHOST_REQUEST_ENDPOINT"),
		ServiceName: "orders-api",
		Environment: "development",
		SampleRate:  1.0,
	})
	if err != nil {
		panic(err)
	}
	defer client.Shutdown(context.Background())

	mux := http.NewServeMux()
	mux.HandleFunc("/orders", func(w http.ResponseWriter, r *http.Request) {
		err := client.TraceDBQuery(r.Context(), "postgresql", "SELECT orders", func(_ context.Context) error {
			return nil
		})
		if err != nil {
			http.Error(w, "db error", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	})

	_ = http.ListenAndServe(":8080", client.HTTPMiddleware(mux))
}
```

> **Note**: This example has **not** been compiled or executed locally because Go is not installed in the AI Studio workspace.

## 8. Framework Integrations

- **`net/http`**: `client.HTTPMiddleware(handler)`
- **Gin, Echo, Fiber**: Wrap `client.StartSpan(...)` in a framework middleware, or use official `otelgin` / `otelecho` / `otelfiber` exporting through the bundled Collector. See [Other Frameworks](../integrations/other-frameworks.md).

## 9. Manual Spans

```go
childCtx, sp := client.StartSpan(ctx, "billing.charge", ghostrequest.SpanKindInternal)
defer sp.End()

sp.SetAttribute("currency", "USD")
sp.AddEvent("payment.authorized", map[string]any{"provider": "stripe"})
if err != nil {
    sp.RecordError(err)
}
_ = childCtx
```

`SpanKind` constants: `SpanKindUnspecified (0)`, `SpanKindInternal (1)`, `SpanKindServer (2)`, `SpanKindClient (3)`, `SpanKindProducer (4)`, `SpanKindConsumer (5)`.

## 10. Context Propagation (W3C `traceparent`)

- `HTTPMiddleware` automatically parses incoming `traceparent` and sets `x-ghost-trace-id` on the response.
- `TraceHTTPCall` injects `traceparent` onto outgoing `*http.Request` headers automatically.
- Helpers: `ParseTraceparent(header)`, `ContextWithTrace(ctx, tc)`, `TraceFromContext(ctx)`, `InjectHeaders(ctx, headers)`.

## 11. Structured Logging

The Go SDK exports **traces only** (`/api/v1/otel/v1/traces`). To send logs or metrics from Go, use the official OpenTelemetry Go SDK with OTLP/HTTP JSON or the bundled Collector.

## 12. Error Capture

Call `sp.RecordError(err)` on any active `*Span` (marks `status.code = 2` and appends an OTel `exception` event). `TraceDBQuery`, `TraceCacheOp`, `TraceMessaging`, and `TraceHTTPCall` record returned errors automatically.

## 13. Privacy & Redaction

- Sensitive keys (normalized lowercase with `-` replaced by `_`): `password`, `passwd`, `secret`, `client_secret`, `private_key`, `token`, `api_key`, `apikey`, `authorization`, `cookie`, `set_cookie`, `x_api_key`, `access_token`, `refresh_token`, `id_token`, `session`, `sessionid`, `sig`, `signature`, `auth`, `code`.
- `RedactString()` scrubs `Bearer ...`, `gr_...`, `sk_live_`, `sk_test_`, `sk-`, `ghp_`, and `AIza` tokens.
- `SanitizeURL()` strips userinfo credentials, fragments, and redacts sensitive query parameters.
- `SetAttribute` and `encodeAttrs` recursively sanitize nested maps and slices (max depth 6, max 50 slice items).

## 14. Configuration Reference

Source: `packages/sdk-go/ghostrequest.go`.

| Field | Type | Default | Env Fallback | Description |
| --- | --- | --- | --- | --- |
| `APIKey` | `string` | *(required)* | `GHOST_REQUEST_API_KEY` | Project API key |
| `Endpoint` | `string` | `"https://ghostrequest-backend.vercel.app"` | `GHOST_REQUEST_ENDPOINT`, `OTEL_EXPORTER_OTLP_ENDPOINT` | Backend origin (appends `/api/v1/otel/v1/traces`) |
| `ServiceName` | `string` | `"go-service"` | `GHOST_REQUEST_SERVICE_NAME`, `OTEL_SERVICE_NAME` | Service name |
| `ServiceNamespace` | `string` | `""` | `GHOST_REQUEST_SERVICE_NAMESPACE` | Optional namespace |
| `ServiceVersion` | `string` | `""` | `GHOST_REQUEST_SERVICE_VERSION` | Optional version |
| `ServiceInstanceID` | `string` | `""` | `GHOST_REQUEST_SERVICE_INSTANCE_ID` | Optional instance ID |
| `Environment` | `string` | `"production"` | `GHOST_REQUEST_ENVIRONMENT`, `APP_ENV` | Lowercased environment |
| `SampleRate` | `float64` | `1.0` (in `ConfigFromEnv`) | `GHOST_REQUEST_SAMPLE_RATE` | Probability in `0..1` |
| `BatchSize` | `int` | `50` | — | Flush threshold |
| `MaxQueueSize` | `int` | `1000` | — | Drops oldest when full |
| `FlushInterval` | `time.Duration` | `5s` | — | Background ticker |
| `RequestTimeout` | `time.Duration` | `5s` | — | HTTP timeout |
| `MaxRetries` | `int` | `3` | — | Retries on network/`429`/`5xx` |
| `Disabled` | `bool` | `false` | — | Disable sending & background loop |
| `HTTPClient` | `*http.Client` | `&http.Client{Timeout: RequestTimeout}` | — | Optional custom client |

> **Gotcha**: If constructing `Config{}` directly without `ConfigFromEnv()`, `SampleRate` defaults to Go's zero value `0` — set `SampleRate: 1` explicitly or use `ConfigFromEnv()`!

## 15. Flushing & Graceful Shutdown

- `client.Flush(ctx)` sends buffered spans immediately.
- `client.Shutdown(ctx)` stops the background goroutine and drains queued spans (idempotent).

## 16. Verifying Telemetry in Dashboard

Inspect `https://ghostrequest.vercel.app/#/traces` and check the `x-ghost-trace-id` HTTP response header.

## 17. Delivery Guarantees & Resource Bounds

- Bounded queue (`MaxQueueSize`, default `1000`, drops oldest).
- At-least-once HTTP export with bounded retries on network errors, `429`, and `5xx`.

## 18. Troubleshooting

- **No spans sent when using `ghostrequest.Config{}` literal**: Remember Go's zero value for `SampleRate` is `0.0`! Set `SampleRate: 1.0` or start from `ConfigFromEnv()`.
- **HTTP `401` / `403` / `429`**: Check [Authentication Errors](../troubleshooting/authentication-errors.md) and [Common Errors](../troubleshooting/common-errors.md).

## 19. Known Limitations

- Exports traces only (no logs/metrics API in `packages/sdk-go`).
- Direct `Config{}` literal requires explicit `SampleRate: 1.0` because Go defaults `float64` to `0.0`.
- Not yet compiled/executed inside the AI Studio container (CI pending).
- Canonical GitHub module path must be confirmed before tagging.

## 20. Running SDK Tests (With Go Installed)

```bash
cd packages/sdk-go
go vet ./...
go test -race -v ./...
```

## 21. Related Docs

- [Other Frameworks](../integrations/other-frameworks.md) · [Multi-Language OTel Guide](../MULTI_LANGUAGE_INTEGRATIONS.md)
