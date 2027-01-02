# Compatibility & Verification Matrix

Strict verification status labels reflecting what was actually built and executed vs. prepared for CI.

## GhostRequest SDKs (7 Packages)

| Language | Package / Path | Target Runtime | Version | Format / Transport | Public Registry | Local Verification |
| --- | --- | --- | --- | --- | --- | --- |
| **Node.js** | `@ghost-request/node` (`packages/sdk-node`) | Node.js `>=18.17.0` | `0.1.0-beta.1` | ESM-only, native `/api/v1/ingest/*` | Not yet published | **Unit tests, build, typecheck passed** |
| **Web (Browser)** | `@ghost-request/web` (`packages/sdk-web`) | Modern browsers | `0.1.0-beta.1` | ESM-only, OTLP/HTTP JSON → Collector | Not yet published | **Unit tests, build, typecheck passed** |
| **Python** | `ghost-request` (`packages/sdk-python`) | Python `>=3.9` | `0.1.0b1` | Native `/api/v1/ingest/*` | Not yet published | **Unit tests passed** (`build`/`twine` not installed locally) |
| **Go** | `github.com/ghost-request/sdk-go` (`packages/sdk-go`) | Go `1.22+` | `v0.1.0-beta.1` (target) | OTLP/HTTP JSON | Not yet tagged/published | **CI pending** (Go not installed locally) |
| **Java** | `io.ghostrequest:ghost-request-sdk` (`packages/sdk-java`) | Java `17+` | `0.1.0-beta.1` | OTLP/HTTP JSON | Not yet published (POM metadata pending) | **CI pending** (JDK/Maven not installed locally) |
| **PHP** | `ghost-request/sdk-php` (`packages/sdk-php`) | PHP `>=8.1` (`ext-json`, `ext-curl`) | `0.1.0-beta.1` (target) | OTLP/HTTP JSON | Not yet published | **CI pending** (PHP/Composer not installed locally) |
| **.NET** | `GhostRequest` (`packages/sdk-dotnet`) | `.NET 8.0` (`net8.0`) | `0.1.0-beta.1` | OTLP/HTTP JSON | Not yet published (verify ID on NuGet) | **CI pending** (.NET SDK not installed locally) |

## OpenTelemetry Collector Ecosystems (`examples/otel/`)

| Language | Frameworks | Integration Path | Verification |
| --- | --- | --- | --- |
| **Ruby** | Rails, Sinatra | Official OTel Ruby SDK → Collector | CI pending (`otel-ruby`) |
| **Rust** | Actix Web, Axum | Official `opentelemetry-otlp` → Collector | CI pending (`otel-rust`) |
| **Kotlin** | Ktor, Spring Boot | `opentelemetry-javaagent` / SDK → Collector | CI pending (`otel-kotlin`) |
| **Scala** | Play Framework, Apache Pekko | `opentelemetry-javaagent` / SDK → Collector | CI pending (`otel-scala`) |
| **Elixir** | Phoenix, Plug | `:opentelemetry_exporter` → Collector | CI pending (`otel-elixir`) |

## Transport Support

| Protocol | Direct to Backend | Via Bundled Collector |
| --- | :---: | :---: |
| `OTLP/HTTP JSON` (`application/json`) | Supported | Supported |
| `OTLP/HTTP Protobuf` (`application/x-protobuf`) | Unsupported (`415`) | Supported |
| `OTLP/gRPC` (`application/grpc`) | Unsupported (`415`) | Supported |
| Native JSON (`/api/v1/ingest/events`, `/logs`) | Supported | N/A |
