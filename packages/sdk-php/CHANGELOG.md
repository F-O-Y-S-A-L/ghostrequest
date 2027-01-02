# Changelog — ghost-request/sdk-php

All notable changes follow [Semantic Versioning](https://semver.org/). Packagist derives release versions directly from Git tags (for example `v0.1.0-beta.1`).

## v0.1.0-beta.1 — Public Beta (2027-01-01)

### Added
- Zero-dependency PHP `8.1+` SDK (`GhostRequest\GhostRequestClient`) exporting OTLP/HTTP JSON via `ext-curl` and `ext-json`.
- PSR-4 autoloading (`GhostRequest\` -> `src/`), W3C `traceparent` parsing, secret redaction, URL sanitization, and batching.
- Composer metadata, `phpunit.xml`, and archive exclusions for clean Packagist distributions.
