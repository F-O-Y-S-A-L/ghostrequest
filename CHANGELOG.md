# Changelog — Ghost Request

All notable changes to the Ghost Request platform and `@ghost-request/node` SDK follow [Semantic Versioning](https://semver.org/).

## 0.1.0-beta.1 (2026-12-22)

### Added (Public Beta)
- **Developer Experience & Onboarding**: Honest 8-step onboarding flow backed by real account, project, API key, and MongoDB trace verification; in-app `/docs` portal; real configured usage limits under `Settings → Usage limits`.
- **Beta Feedback System**: Authenticated `POST /api/v1/feedback`, owner-scoped `GET /api/v1/feedback/mine`, `GET /api/v1/feedback/capabilities`, and `BETA_ADMIN_EMAILS`-protected admin review endpoints with automatic secret scrubbing.
- **Data Deletion**: Cascading permanent project deletion (`DELETE /api/v1/projects/:id/permanent`) and permanent account deletion (`DELETE /api/v1/auth/account`) covering all 12 MongoDB collections.
- **Production Hardening (Phase 7)**: Strict production config validation, Helmet/CORS/anti-CSRF tightening, per-API-key and per-project bounded ingestion rate limiting, structured JSON logging with `x-request-id`, `/health/live` & `/health/ready`, JWT-protected `/api/v1/ops/metrics`, coordinated bounded-batch retention cleanup, Docker/Compose/Nginx configs, MongoDB backup/restore scripts, and GitHub Actions CI.
- **Observability Platform (Phases 1–6)**: React/Vite/Tailwind dashboard, NestJS + MongoDB/Mongoose backend, Argon2id auth & API keys, telemetry ingestion (`schemaVersion: "1.0"`), Trace Explorer & span waterfall, fingerprinted error grouping, MongoDB `$percentile` analytics, MongoDB-backed alerting with cooldown locks, in-app and optional SMTP notifications, and zero-dependency `@ghost-request/node` SDK.
