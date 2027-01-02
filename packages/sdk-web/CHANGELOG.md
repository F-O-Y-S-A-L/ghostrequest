# Changelog — @ghost-request/web

All notable changes to `@ghost-request/web` follow [Semantic Versioning](https://semver.org/).

## 0.1.0-beta.1 — Public Beta (2026-12-31)

### Added
- Zero-dependency browser RUM SDK (`"type": "module"`, ESM-only) with TypeScript declarations and source maps.
- OTLP/HTTP JSON trace exporter targeting an OpenTelemetry Collector endpoint (never embeds backend API keys in browser bundles).
- `GhostRequestWeb.tracedFetch()` wrapper with allowlisted W3C `traceparent` propagation (`propagateTraceHeaderOrigins`).
- `sanitizeBrowserUrl()` helper stripping URL credentials, fragments, and sensitive query parameters.
- Bounded in-memory span queue with configurable `sampleRate`, `batchSize`, and `maxQueueSize`.
- Resource and span tagging with `source.type = "browser"` and `framework` (`react`, `vue`, `angular`, `vanilla`).
- Standalone Node test suite (`node:test`) covering the compiled `./dist/index.js` entrypoint.
