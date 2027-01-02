# Environments

Every trace, span, and log record stores a lowercased `environment` string (for example: `development`, `staging`, `production`).

- **SDK configuration**:
  - Node.js: `environment` (falls back to `GHOST_REQUEST_ENVIRONMENT`, then `NODE_ENV`, then `'development'`)
  - Web: `environment` (default `'production'`)
  - Python: `environment` (falls back to `GHOST_REQUEST_ENVIRONMENT`, then `ENV`, then `'production'`)
  - Go / Java / PHP / .NET: `Environment` / `environment` (default `'production'`)
  - OpenTelemetry standard: `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=production`
- **Filtering & alerts**: Environment matching in Trace Explorer, Analytics, and Alert Rules is lowercased and case-insensitive.
- **API key separation**: Generate separate project API keys per environment so revoking a staging key never disrupts production ingestion.
