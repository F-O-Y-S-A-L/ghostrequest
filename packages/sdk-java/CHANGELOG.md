# Changelog — io.ghostrequest:ghost-request-sdk

All notable changes follow [Semantic Versioning](https://semver.org/).

## 0.1.0-beta.1 — Public Beta (2027-01-01)

### Added
- Zero-runtime-dependency Java 17+ SDK (`io.ghostrequest.GhostRequestClient`) exporting OTLP/HTTP JSON.
- W3C `traceparent` parsing/propagation, URL sanitization, secret redaction, batching, retries, and graceful `AutoCloseable` shutdown.
- Maven Central packaging plugins (sources JAR, javadoc JAR, and optional `release` profile with GPG signing and Sonatype Central publishing).
