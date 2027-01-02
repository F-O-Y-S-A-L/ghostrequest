# Error Grouping & Fingerprinting

When GhostRequest ingests a new span with `status: "error"`, it automatically groups related failures using SHA-256 fingerprinting (`backend/docs/OBSERVABILITY.md`).

## How Fingerprinting Works

1. **Dynamic value scrubbing**: Strips ISO timestamps, UUIDs, MongoDB ObjectIds, hex addresses, IPv4 addresses, emails, quoted IDs, prefixed IDs (`ord_`, `usr_`, `tr_`, etc.), and multi-digit integers.
2. **Route normalization**: Replaces dynamic route/operation parameters (`/:uuid`, `/:id`).
3. **Top stack frames**: Extracts up to the top 3 application stack frames (skipping `node_modules` / `node:internal` when app frames exist).
4. **Canonical hash**: Computes SHA-256 over `['v1', errorName, normalizedMessage, serviceName.toLowerCase(), normalizedOperation, topFrames]`.

## Lifecycle States

- `open` — Active error group
- `resolved` — Marked fixed; **automatically reopens** if a new matching occurrence arrives (`reopenedAt` recorded)
- `ignored` — Muted; new occurrences update counts/timestamps while staying `ignored`

Replayed duplicate events are prevented from inflating counts by a unique index on `{ projectId, eventId }`.

## Managing Errors

- Dashboard: **Errors** (`/#/errors`) and **Error Detail** (`/#/errors/:id`)
- API: `GET /api/v1/errors`, `GET /api/v1/errors/:errorId`, `GET /api/v1/errors/:errorId/occurrences`, `GET /api/v1/errors/:errorId/traces`, `PATCH /api/v1/errors/:errorId/status`
