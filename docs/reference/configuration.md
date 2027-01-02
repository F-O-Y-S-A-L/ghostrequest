# Configuration & Environment Variables Reference

Verified directly against each SDK's source code.

## Production URLs

| Variable | Production Value |
| --- | --- |
| Frontend Dashboard | `https://ghostrequest.vercel.app` |
| Backend Origin | `https://ghostrequest-backend.vercel.app` |
| REST API Base | `https://ghostrequest-backend.vercel.app/api/v1` |
| Native Events | `https://ghostrequest-backend.vercel.app/api/v1/ingest/events` |
| Native Logs | `https://ghostrequest-backend.vercel.app/api/v1/ingest/logs` |
| OTLP/HTTP JSON Base | `https://ghostrequest-backend.vercel.app/api/v1/otel` |

## SDK Environment Variables

| Env Var | Node.js | Web | Python | Go | Java | PHP | .NET |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `GHOST_REQUEST_API_KEY` | app passes | **never** | yes | yes | yes | yes | yes |
| `GHOST_REQUEST_ENDPOINT` | yes | **never** | yes | yes | yes | yes | yes |
| `GHOST_REQUEST_SERVICE_NAME` | app passes | app passes | yes | yes | yes | yes | yes |
| `GHOST_REQUEST_SERVICE_NAMESPACE` | yes | app passes | yes | yes | yes | yes | yes |
| `GHOST_REQUEST_SERVICE_VERSION` | yes | app passes | yes | yes | yes | yes | yes |
| `GHOST_REQUEST_SERVICE_INSTANCE_ID` | yes | — | yes | yes | yes | yes | yes |
| `GHOST_REQUEST_ENVIRONMENT` | yes | app passes | yes | yes | yes | yes | yes |
| `GHOST_REQUEST_SAMPLE_RATE` | yes | app passes | yes | yes | yes | yes | yes |
| `OTEL_SERVICE_NAME` | — | — | fallback | fallback | fallback | fallback | fallback |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | — | — | — | fallback | fallback | fallback | fallback |
| `NODE_ENV` | fallback | — | — | — | — | — | — |
| `ENV` | — | — | fallback | — | — | — | — |
| `APP_ENV` | — | — | — | fallback | — | — | — |

## Canonical OpenTelemetry Variables (for Official OTel SDKs)

```bash
OTEL_SERVICE_NAME=orders-api
OTEL_RESOURCE_ATTRIBUTES=service.namespace=commerce,service.version=1.0.0,deployment.environment.name=production,service.instance.id=pod-1
OTEL_EXPORTER_OTLP_ENDPOINT=https://ghostrequest-backend.vercel.app/api/v1/otel
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=YOUR_PROJECT_API_KEY
```

For per-option defaults and types, see the individual [SDK Guides](../sdk-guides/nodejs.md).
