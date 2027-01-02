# Alerts & Notifications

GhostRequest includes a MongoDB-backed alerting engine with atomic cooldown locks so multi-replica deployments do not double-fire rules within the cooldown window (`backend/docs/OBSERVABILITY.md`).

## Supported Rule Conditions

- `error_rate` — % failed traces in evaluation window
- `error_count` — Count of failed traces in window
- `p95_latency` — MongoDB `$percentile` p95 latency (ms)
- `new_error_group` — New `ErrorGroup.firstSeenAt` in window
- `resolved_error_reappeared` — Reopened resolved error group in window

## Alert Lifecycle & API (`/api/v1/alerts`, JWT)

- **UI**: `/#/alerts`
- Rules: `GET`, `POST`, `PATCH /:id`, `DELETE /:id`, `POST /preview`, `POST /evaluate`
- Events: `GET /events`, `GET /events/:id`, `POST /events/:id/acknowledge`, `/resolve`, `/reopen`, `/silence`

## Notification Channels (`/api/v1/notifications`, JWT)

- **In-app notifications**: `GET /api/v1/notifications`, `PATCH /:id/read`, `POST /read-all`
- **Preferences**: `GET /api/v1/notifications/preferences`, `PATCH /api/v1/notifications/preferences`
- **Email (SMTP)**: Configured via backend `SMTP_*` env vars (records `status: 'skipped'` cleanly if unset).
- **Integrations**: `GET`, `POST`, `PATCH /:id`, `POST /:id/test`, `DELETE /:id`, `GET /delivery-stats` under `/api/v1/notifications/integrations`

## Known Limitation

The in-process evaluator (`AlertsEvaluatorService`) runs when `ALERT_EVALUATOR_ENABLED=true`. Failed SMTP notifications perform bounded immediate retries without an external job queue.
