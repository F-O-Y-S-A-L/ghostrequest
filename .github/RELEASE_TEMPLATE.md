## Ghost Request Release `vX.Y.Z`

### Summary
- Release type: `beta` | `patch` | `minor` | `major`
- Ingestion schema version: `1.0`
- Matching `@ghost-request/node` version: `X.Y.Z`

### Highlights
- 

### Breaking Changes / Migrations
- None (or list exact required env/config/code changes).

### Known Beta Limitations
- At-least-once HTTP telemetry delivery (not exactly-once).
- No automatic DB/outbound HTTP patching; use `ghost.trace()` for child spans.
- In-memory rate limits & ops metrics are per API instance.

### Verification Completed
- [ ] SDK build, tests, and `npm pack --dry-run` verified
- [ ] Backend `typecheck`, unit tests, `nest build`, and `test:e2e` passed
- [ ] Frontend `tsc --noEmit` and Vite production build passed
- [ ] Docker images built and `docker compose config` validated
- [ ] `/health/ready` and end-to-end smoke trace verified
