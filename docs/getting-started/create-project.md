# Create a Project

Every trace, span, log entry, error group, alert rule, synthetic check, SLO, dashboard, and API key in GhostRequest is isolated inside a **Project**.

## Via the Dashboard UI

1. Sign in at `https://ghostrequest.vercel.app`.
2. Navigate to **Projects** (`/#/projects`).
3. Create a new project with a clear name (for example, `commerce-backend`).
4. Open the project (`/#/projects/:id`) to inspect settings such as:
   - **Slow trace threshold** (`slowTraceThresholdMs`, default `500` ms on the backend)
   - **Retention period** (configurable per project; default `30` days for traces/spans/occurrences)
   - **Archive / delete controls**

## Via the API

```bash
curl -X POST https://ghostrequest-backend.vercel.app/api/v1/projects \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "commerce-backend"
  }'
```

## Multi-Service Projects vs. Separate Projects

- **Same product / shared distributed traces**: Put all cooperating services (`storefront-web`, `api-gateway`, `orders-api`, `billing-api`) into **one project** so W3C `traceparent` traces connect end-to-end in Trace Explorer and Service Map.
- **Separate apps or tenants**: Create **separate projects** so API keys, retention policies, alert rules, and access boundaries stay isolated.

## Archiving vs. Permanent Deletion

- **Archive** (`DELETE /api/v1/projects/:id`): Hides the project from default views and immediately rejects ingestion with **`403 Forbidden`**, while preserving historical records.
- **Permanent Delete** (`DELETE /api/v1/projects/:id/permanent`): Cascades deletion across traces, spans, error groups, occurrences, alert rules/events, notifications, API keys, and feedback.

## Next Step

- [Generate an API Key](./generate-api-key.md)
