# Ghost Request — Controlled Public Beta Testing Guide

## 1. Test Environment Setup
Use isolated test credentials and a dedicated test MongoDB database (never production secrets):
1. Set `NODE_ENV=production` (or `staging`) with a separate `MONGODB_URI`, distinct 32+ char `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`, explicit `CORS_ORIGINS`, and `BETA_ADMIN_EMAILS=<your-admin-email>`.
2. Leave `SMTP_HOST` empty if email delivery is not under test (email alerts cleanly record `skipped`).
3. Confirm `GET /health/ready` returns `200` with `checks.mongodb: "up"`.

## 2. Beta Tester Onboarding & Cleanup Process
- **Signup**: Share the beta URL; testers register via `/auth/register`.
- **Test projects & keys**: Create dedicated projects (e.g., `beta-orders-api`) and generate a unique API key per service.
- **Feedback collection**: Direct testers to **Feedback** (`/feedback`) for bug reports, feature requests, and general notes. Review queued items under **Admin queue** (visible only to `BETA_ADMIN_EMAILS`).
- **Cleanup**: After testing, testers can revoke keys, use **Settings → Project → Delete permanently**, or use **Settings → Account → Delete account** to wipe all test records.

## 3. End-to-End Beta Testing Checklist
- [ ] Register a new account and verify session persists across page reload.
- [ ] Create a project and confirm `Onboarding` marks Step 1 & Step 2 verified.
- [ ] Generate an API key; confirm full key is shown once and masked afterwards.
- [ ] **Express app integration**: instrument with `ghostExpressMiddleware` + `ghostExpressErrorMiddleware`.
- [ ] **NestJS app integration**: instrument with `createGhostNestMiddleware` + `GhostRequestLifecycle`.
- [ ] **Manual tracing**: wrap child DB/HTTP calls in `ghost.trace()` and inspect waterfall nesting.
- [ ] **Successful & failed requests**: verify both `200` and `500` traces appear with correct status codes and redacted secrets.
- [ ] **Concurrent requests**: send parallel requests and verify trace IDs never bleed across requests.
- [ ] **Network failure resilience**: stop backend temporarily; confirm host app does not throw and SDK drops/retries safely.
- [ ] **Graceful shutdown**: call `ghost.shutdown()` on `SIGTERM` during active retry and confirm prompt exit.
- [ ] **Error investigation**: verify dynamic error messages group under one fingerprint, duplicate replay does not inflate counts, resolve→reopen works, and ignore persists.
- [ ] **Analytics**: verify approximate `$percentile` p50/p95/p99 and per-project `slowTraceThresholdMs` override.
- [ ] **Alert delivery**: create an error-rate alert rule, trigger concurrent evaluations (verify cooldown dedupe), check in-app notification + mark read.
- [ ] **Usage limits**: open **Settings → Usage limits** and verify live backend limits load.
- [ ] **Feedback isolation**: submit feedback as User A; verify User B cannot see it and gets `403` on `/api/v1/feedback/admin`.
- [ ] **Permanent deletion**: permanently delete a test project and confirm zero orphaned traces/spans/errors/alerts/notifications remain.
