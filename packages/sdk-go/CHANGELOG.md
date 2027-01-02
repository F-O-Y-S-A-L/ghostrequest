# Changelog — github.com/ghost-request/sdk-go

All notable changes follow [Semantic Versioning](https://semver.org/) and Go module versioning.

## v0.1.0-beta.1 — Public Beta (2027-01-01)

### Added
- Zero-dependency Go 1.22+ SDK exporting OTLP/HTTP JSON traces to Ghost Request.
- `ConfigFromEnv()`, `NewClient()`, `HTTPMiddleware()`, `StartSpan()`, `TraceDBQuery()`, `ParseTraceparent()`, `SanitizeURL()`, and graceful `Shutdown()`.
- Built-in secret redaction, sampling, batching, and retry handling.
- MIT license and Go Module publication documentation.
