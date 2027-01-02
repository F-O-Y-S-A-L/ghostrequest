# Generate an API Key

Project API keys authenticate telemetry sent to both the native ingestion endpoints (`/api/v1/ingest/*`) and the OTLP/HTTP JSON endpoints (`/api/v1/otel/v1/*`).

## Key Format & Storage

- Format: `gr_<8hex>_<secret>`
- Storage: Stored **only as an Argon2id hash**. The full key is shown **once** at creation time.
- Project ownership: The authenticated API key **always** determines `projectId`. Any `projectId` supplied inside an event payload is ignored for ownership.
- Environment attribution: Keys can be scoped/attributed to an environment — keep separate keys for `development`, `staging`, and `production`.

## Create a Key in the Dashboard

1. Open [https://ghostrequest.vercel.app/#/api-keys](https://ghostrequest.vercel.app/#/api-keys).
2. Select your project.
3. Create a new key and give it a descriptive label (e.g. `orders-api-production`).
4. Copy the secret immediately and store it in your secret manager or `.env` file.

## Create a Key via API

```bash
curl -X POST https://ghostrequest-backend.vercel.app/api/v1/projects/YOUR_PROJECT_ID/api-keys \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "orders-api-production"
  }'
```

Rotate an existing key with `POST /api/v1/projects/:projectId/api-keys/:keyId/rotate`.

## Sending the Key in HTTP Headers

Accepted headers on ingestion endpoints (preferred first):

1. `x-api-key: gr_<prefix>_<secret>` (used by all GhostRequest SDKs and Collector configs)
2. `Authorization: ApiKey gr_<prefix>_<secret>`
3. `Authorization: Bearer gr_<prefix>_<secret>`

## Security Rules

- **Never commit API keys to Git.** Add `.env` to `.gitignore`.
- **Never embed API keys in browser bundles** (React, Vue, Angular, Next.js `NEXT_PUBLIC_*`). Use `@ghost-request/web` sending to your own OpenTelemetry Collector instead.
- **Never pass API keys in URL query strings.**
- Rotate or revoke immediately if a key may have been exposed.

## Next Step

- [Verify Your First Trace](./first-trace.md)
