# GhostRequest Go SDK (`github.com/ghost-request/sdk-go`)

Zero-dependency Go `1.22+` SDK exporting standards-compliant **OTLP/HTTP JSON** to `/api/v1/otel/v1/traces` with W3C `traceparent` propagation, batching, retries, sampling, redaction, graceful shutdown, and `net/http` middleware.

> **Full Guide**: [`docs/sdk-guides/go.md`](../../docs/sdk-guides/go.md)
>
> **Verification status**: Source prepared; **not compiled or executed in the AI Studio workspace** because the Go toolchain is not installed in this container. Wired to run `go test -race -v ./...` in `.github/workflows/ci.yml`.
>
> **Module path status**: `go.mod` currently declares `module github.com/ghost-request/sdk-go`. Because no git remote exists in this workspace, verify that the canonical public GitHub repository matches this exact module path (or update `go.mod` to match the real `github.com/<org>/<repo>` path) **before** creating the release tag.

## Installation

If hosted in its own standalone repository at `github.com/ghost-request/sdk-go`:

```bash
go get github.com/ghost-request/sdk-go@v0.1.0-beta.1
```

If hosted inside a monorepo under `packages/sdk-go`, Go Modules requires:
- `go.mod` module path: `github.com/<org>/<repo>/packages/sdk-go`
- Git tag format: `packages/sdk-go/v0.1.0-beta.1`
- Install command: `go get github.com/<org>/<repo>/packages/sdk-go@v0.1.0-beta.1`

## Quickstart (`net/http`)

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
        Environment: "production",
    })
    if err != nil {
        panic(err)
    }
    defer client.Shutdown(context.Background())

    mux := http.NewServeMux()
    mux.HandleFunc("/orders", func(w http.ResponseWriter, r *http.Request) {
        _ = client.TraceDBQuery(r.Context(), "postgresql", "SELECT orders", func(_ context.Context) error {
            return nil
        })
        w.WriteHeader(http.StatusOK)
    })

    _ = http.ListenAndServe(":8080", client.HTTPMiddleware(mux))
}
```

## Framework Usage (Gin, Echo, Fiber, `net/http`)

Use `client.HTTPMiddleware(next)` for `net/http`. For **Gin**, **Echo**, and **Fiber**, either adapt `client.StartSpan(c.Request.Context(), ...)` inside a middleware or use the official OpenTelemetry packages (`otelgin`, `otelecho`, `otelfiber`) exporting to the bundled OpenTelemetry Collector (`deploy/otel-collector/otel-collector-config.yaml`).

## Run Tests

```bash
go vet ./...
go test -race -v ./...
```
