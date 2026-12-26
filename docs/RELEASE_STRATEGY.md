# Ghost Request — Versioning & Release Strategy

## Semantic Versioning Policy

Both the Ghost Request platform (`APP_VERSION`) and `@ghost-request/node` follow `MAJOR.MINOR.PATCH` (with `-beta.N` prereleases during public beta):

- **Major (`X.0.0`)**: Breaking API changes, removed configuration options, or incompatible telemetry ingestion schema changes.
- **Minor (`0.X.0`)**: Backward-compatible features (new endpoints, SDK helpers, dashboard views, optional event fields).
- **Patch (`0.1.X`)**: Backward-compatible bug fixes, security patches, reliability improvements, and documentation updates.

## Telemetry Contract Compatibility

- Current ingestion schema version: **`1.0`** (`POST /api/v1/ingest/events`).
- Additive optional fields keep `schemaVersion: "1.0"` backward compatible.
- Breaking field renames, removals, or type changes require introducing a new schema version (e.g., `2.0`) and maintaining `1.0` compatibility during a deprecation window.

## Deprecation Policy

- Deprecated endpoints, config keys, and SDK options are marked in `CHANGELOG.md`, Swagger descriptions, and docs for at least **one minor release** before removal (and **90 days** for public beta-to-GA transitions).

## Manual Release Checklist (No Auto npm Publish)

1. Confirm CI is green across SDK, backend (unit + E2E), frontend, and Docker builds.
2. Verify `packages/sdk-node` tarball contents via `npm run verify:pack` (from `packages/sdk-node`).
3. Confirm `@ghost-request` npm scope ownership and package name availability before manual `npm publish --access public`.
4. Update `CHANGELOG.md`, `packages/sdk-node/CHANGELOG.md`, `APP_VERSION`, and package version numbers.
5. Tag the commit (`v0.1.0-beta.1`) and create a GitHub Release using `.github/RELEASE_TEMPLATE.md`.
6. Deploy backend + frontend and verify `/health/live`, `/health/ready`, and a real smoke trace.
7. Run one MongoDB backup verification prior to announcing the release to beta testers.
