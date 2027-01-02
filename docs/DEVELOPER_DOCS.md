# GhostRequest Developer Documentation

> **Notice**: This single-file guide has been superseded by the structured documentation hub at **[`docs/README.md`](./README.md)**. It is kept here so existing bookmarks and repository links continue to work.

## Key Corrections from the Earlier Version

- GhostRequest supports **7 SDKs** (Node.js, Web, Python, Go, Java, PHP, .NET) plus **Ruby, Rust, Kotlin, Scala, and Elixir** via OpenTelemetry Collector (`OTLP/HTTP JSON`).
- `@ghost-request/node` (`0.1.0-beta.1`) is **ESM-only** (`"type": "module"`, Node.js `>=18.17.0`) — **not** dual ESM + CommonJS.
- `@ghost-request/node` provides subpath exports for `.`, `./express`, `./fastify`, `./fetch` (Next.js App Router), and `./nestjs`.
- Production URLs:
  - Dashboard: `https://ghostrequest.vercel.app`
  - Backend API: `https://ghostrequest-backend.vercel.app/api/v1`
  - OTLP/HTTP JSON: `https://ghostrequest-backend.vercel.app/api/v1/otel`

## Where to Go Next

- **Root overview**: [`../README.md`](../README.md)
- **Full Documentation Hub**: [`./README.md`](./README.md)
- **5-Minute Quickstart**: [`./getting-started/quickstart.md`](./getting-started/quickstart.md)
- **SDK Guides**: [`nodejs`](./sdk-guides/nodejs.md) · [`web`](./sdk-guides/web.md) · [`python`](./sdk-guides/python.md) · [`go`](./sdk-guides/go.md) · [`java`](./sdk-guides/java.md) · [`php`](./sdk-guides/php.md) · [`dotnet`](./sdk-guides/dotnet.md)
- **API Reference**: [`./reference/api-reference.md`](./reference/api-reference.md)
- **Compatibility Matrix**: [`./reference/compatibility.md`](./reference/compatibility.md)
