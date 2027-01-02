# Privacy & Redaction

GhostRequest enforces **defense-in-depth** secret scrubbing both **inside every SDK** (before bytes leave your app) and **on the ingestion backend** (before writing to MongoDB).

## Default Behavior

- **Off by default**: Query strings, request bodies, response bodies, and raw headers are not captured by default in `@ghost-request/node` or `@ghost-request/web`.
- **Backend hard redaction**: Even if SDK opt-in flags (`captureHeaders`, `captureRequestBody`, `captureResponseBody`) are turned on, the backend ingestion sanitizer always replaces `headers`, `requestBody`, `responseBody`, and `body` metadata keys with `[REDACTED]`.
- **API key storage**: Project API keys are hashed with Argon2id and never logged or returned after creation.

## Cross-SDK Sensitive Key Parity

All 7 SDKs normalize attribute/query keys by lowercasing and replacing `-` with `_`, then redact:

`password`, `passwd`, `secret`, `client_secret`, `private_key`, `token`, `api_key`, `apikey`, `authorization`, `cookie`, `set_cookie`, `x_api_key`, `access_token`, `refresh_token`, `id_token`, `session`, `sessionid`, `sig`, `signature`, `auth`, `code`

*(Node.js additionally redacts exact `env` / `dotenv` / `process_env` while preserving `environment`, plus `credential`, `ssn`, `credit_card`, `cvv`, and custom keys configured via `redaction.additionalKeys`.)*

## Secret Value Patterns Scrubbed

All 7 SDKs scrub:

- `Bearer <token>`
- GhostRequest keys (`gr_<8hex>_<secret>`)
- Provider tokens (`sk_live_...`, `sk_test_...`, `sk-...`, `ghp_...`, `AIza...`)
- Node.js also scrubs raw JWTs and its own configured `apiKey`.

## URL Sanitization

Strips `user:pass@` userinfo, removes `#fragments`, and redacts sensitive query parameter values.

## Extending Redaction

- **Node.js**: `redaction: { additionalKeys: [...], additionalQueryParams: [...], replacement: '[REDACTED]' }`
- **Python**: `extra_redact_keys=[...]`

## Full Policy

See [`docs/PRIVACY_AND_DATA.md`](../PRIVACY_AND_DATA.md) and [`packages/SDK_CONTRACT.md`](../../packages/SDK_CONTRACT.md).
