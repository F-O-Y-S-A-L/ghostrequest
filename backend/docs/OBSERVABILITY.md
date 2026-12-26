# Ghost Request — Observability Architecture (Phase 6)

This document describes the Phase 6 error investigation, performance analytics, slow trace detection, alerting, and notification delivery subsystems inside the Ghost Request modular monolith.

## 1. Error Grouping & Fingerprinting

- **Trigger**: When `IngestionService` accepts a *new* error span (duplicate `eventId` deliveries are rejected before grouping), it invokes `ErrorsService.recordErrorFromSpan()`.
- **Normalization (`error-fingerprint.util.ts`)**:
  - Strips dynamic values from error messages: ISO timestamps, UUIDs, 24-char MongoDB ObjectIds, hex addresses, IPv4 addresses, emails, quoted dynamic IDs, prefixed IDs (`ord_`, `usr_`, `tr_`, etc.), and multi-digit integer sequences.
  - Normalizes route/operation path parameters (`/:uuid`, `/:id`).
  - Extracts up to the top 3 application stack frames (skipping `node_modules` and `node:internal` when app frames exist) with line/column numbers and absolute directory prefixes removed.
- **Fingerprint**: SHA-256 hash over canonical JSON tuple:
  `['v1', errorName, normalizedMessage, serviceName.toLowerCase(), normalizedOperation, topFrames]`
  Different error names, services, operations, or call sites produce distinct groups even if their messages look similar.
- **Race & Duplicate Safety**:
  - `error_groups` enforces a unique index on `{ projectId: 1, fingerprint: 1 }` and retries creation up to 3 times on `E11000` concurrent upsert collisions.
  - `error_occurrences` enforces a unique index on `{ projectId: 1, eventId: 1 }` so replayed events never inflate `occurrenceCount` or `affectedTraceCount`.
- **Lifecycle**:
  - Groups support `open`, `resolved`, and `ignored`.
  - A new occurrence matching a `resolved` group automatically reopens it (`status: 'open'`, `reopenedAt` recorded, `resolvedAt: null`).
  - A new occurrence matching an `ignored` group updates counts/timestamps while preserving `status: 'ignored'`.

## 2. Performance Analytics & Percentiles

- Endpoint: `GET /api/v1/analytics/overview`
- Implemented via a single MongoDB `$facet` aggregation pipeline computing:
  - `totalRequests`, `successfulRequests`, `failedRequests`, `successRate`, `errorRate`, `avgDuration`
  - Latency percentiles: `p50`, `p75`, `p90`, `p95`, `p99` using MongoDB 7 native `$percentile` (`method: 'approximate'`, t-digest). Responses explicitly declare `percentileMethod: 'mongodb-tdigest-approximate'` and return `null` when no matching telemetry exists.
  - `slowestOperations` (with `sampleTraceId` linking directly to Trace Details)
  - `slowestServices`
  - Time-bucketed `trends` (hourly UTC for <=48h windows, daily UTC otherwise, capped at 48 buckets)
  - `environmentComparison`

## 3. Slow Trace & Span Detection

- Resolution order for the active threshold:
  1. Optional query override (`thresholdMs`) on `GET /api/v1/analytics/slow`
  2. Per-project override (`Project.slowTraceThresholdMs`, editable in Settings or `PATCH /api/v1/projects/:id`)
  3. Global server default (`DEFAULT_SLOW_TRACE_THRESHOLD_MS`, default `500` ms)
- Both traces and spans matching `duration >= thresholdMs` are indexed via `{ projectId: 1, duration: -1 }` and surfaced in Analytics -> Slow traces & spans.

## 4. Alerting Engine (MongoDB-Backed)

- No external queue infrastructure (no Redis/BullMQ).
- `AlertsEvaluatorService` runs an in-process `.unref()` interval (`ALERT_EVALUATION_INTERVAL_MS`, default `60000` ms) with a single-flight guard when `ALERT_EVALUATOR_ENABLED=true` (defaults to `false` under `NODE_ENV=test`).
- Supported conditions:
  - `error_rate` (% failed traces in window)
  - `error_count` (count of failed traces in window)
  - `p95_latency` (MongoDB `$percentile` p95 in ms)
  - `new_error_group` (`ErrorGroup.firstSeenAt` in window)
  - `resolved_error_reappeared` (`ErrorGroup.reopenedAt` in window while `status: 'open'`)
- **Race-Safe Cooldown Locks**: Before inserting an `AlertEvent` or dispatching notifications, `AlertsService` performs an atomic `findOneAndUpdate` checking `enabled: true` and `lastTriggeredAt == null || lastTriggeredAt <= now - cooldownMinutes`. Concurrent evaluators cannot double-fire within the cooldown window.

## 5. Notification Delivery

- **In-app**: Persisted in `notifications` (`channel: 'in_app'`) with a unique index on `{ alertEventId: 1, channel: 1, recipient: 1 }`. Users can list, filter unread, mark one read, or mark all read.
- **Email (SMTP)**: Uses `nodemailer` configured solely from environment variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`). Credentials are never hardcoded or logged.
  - When `SMTP_HOST` is unset, email delivery is cleanly recorded with `status: 'skipped'` without failing alert evaluation.
  - When SMTP is configured and delivery fails transiently, `NotificationsService` retries up to `EMAIL_MAX_RETRIES` (clamped `1..5`) before marking `status: 'failed'` and storing `lastError`.
- **Preferences**: Stored per user in `notification_preferences` (`inAppEnabled`, `emailEnabled`, optional override `emailAddress`, `minSeverity`).

## 6. Database Indexes & Data Retention

Key Phase 6 indexes:
- `error_groups`: unique `{ projectId: 1, fingerprint: 1 }`, `{ projectId: 1, status: 1, lastSeenAt: -1 }`, `{ projectId: 1, affectedServices: 1, lastSeenAt: -1 }`, `{ projectId: 1, affectedEnvironments: 1, lastSeenAt: -1 }`, `{ projectId: 1, occurrenceCount: -1 }`
- `error_occurrences`: unique `{ projectId: 1, eventId: 1 }`, `{ errorGroupId: 1, traceId: 1, occurredAt: -1 }`, `{ errorGroupId: 1, occurredAt: -1 }`, `{ projectId: 1, occurredAt: -1 }`
- `traces`: `{ projectId: 1, duration: -1 }`, `{ projectId: 1, errorCount: 1, startedAt: -1 }`
- `alert_rules`: `{ projectId: 1, enabled: 1 }`, `{ ownerId: 1, createdAt: -1 }`
- `alert_events`: `{ projectId: 1, triggeredAt: -1 }`, `{ ruleId: 1, triggeredAt: -1 }`, `{ ownerId: 1, triggeredAt: -1 }`
- `notifications`: unique `{ alertEventId: 1, channel: 1, recipient: 1 }`, `{ ownerId: 1, channel: 1, readAt: 1, createdAt: -1 }`, `{ projectId: 1, createdAt: -1 }`, `{ status: 1, nextRetryAt: 1 }`
- `notification_preferences`: unique `{ userId: 1 }`

`TRACE_RETENTION_DAYS` is exposed in server configuration (`default: 30`). Automatic TTL deletion is intentionally not applied silently to prevent accidental data loss in development; operators can attach MongoDB TTL indexes on `startedAt`/`occurredAt` during production rollout.

## 7. Known Limitations

- Percentiles use MongoDB's t-digest approximation (`approximate`), not exact sorting across unbounded windows.
- Failed SMTP notifications run bounded immediate retries; background retry scheduling for `nextRetryAt` is not implemented without an external job worker.
- Alert evaluation runs in-process inside the modular monolith; multi-replica deployments share the atomic MongoDB cooldown lock so rules do not double-fire, though each replica may still run read queries at the configured interval.
