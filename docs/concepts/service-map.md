# Service Map

GhostRequest builds an interactive **Service Map** (`/#/service-map`) automatically from ingested spans and optional manual dependencies.

## Canonical Identity Attributes

Set consistent OpenTelemetry resource attributes (or equivalent SDK config fields) so services group cleanly across languages:

| Attribute | Node.js / Python Field | Go / Java / PHP / .NET Field |
| --- | --- | --- |
| `service.name` | `serviceName` / `service_name` | `ServiceName` / `serviceName` |
| `service.namespace` | `serviceNamespace` / `service_namespace` | `ServiceNamespace` / `serviceNamespace` |
| `service.version` | `serviceVersion` / `service_version` | `ServiceVersion` / `serviceVersion` |
| `service.instance.id` | `serviceInstanceId` / `service_instance_id` | `ServiceInstanceID` / `serviceInstanceId` |
| `deployment.environment.name` | `environment` | `Environment` / `environment` |

Browser apps instrumented with `@ghost-request/web` also attach `source.type = "browser"` so frontend nodes remain distinct from backend services.

## Backend API Endpoints (`/api/v1/architecture`)

- `GET /api/v1/architecture/map`
- `GET /api/v1/architecture/compare`
- `GET /api/v1/architecture/impact/:nodeId`
- `GET /api/v1/architecture/services/:nodeId`
- `GET /api/v1/architecture/dependencies/:dependencyId`
- `GET /api/v1/architecture/traces/:traceId/flow`
- `POST /api/v1/architecture/discover`
- `POST /api/v1/architecture/dependencies`
- `DELETE /api/v1/architecture/dependencies/:dependencyId`
