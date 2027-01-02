# Troubleshooting: Missing Traces

When your application runs without errors but nothing appears in **Trace Explorer** (`/#/traces`):

## Quick Checklist

1. **Confirm backend is reachable**:
   ```bash
   curl https://ghostrequest-backend.vercel.app/health/ready
   ```
2. **Confirm `eventId` / `curl` smoke test works** using [Verify Your First Trace](../getting-started/first-trace.md).
3. **Check the dashboard filters**:
   - Correct **Project** selected?
   - **Environment** filter matches the SDK's lowercased `environment` (or set to **All**)?
   - Time window includes the timestamp of your request?
4. **Check short-lived scripts / serverless functions**:
   - Node.js: call `await ghost.shutdown(5000)` or `await ghost.flush()`.
   - Python: call `client.shutdown()`.
   - PHP: call `$client->flush()`.
   - Go: call `defer client.Shutdown(ctx)`.
   - Java: call `client.close()` / `client.flush()`.
   - .NET: use `await using var client = ...` / `await client.FlushAsync()`.
5. **Check `sampleRate`**:
   - Especially in **Go**: a bare `ghostrequest.Config{}` literal defaults `SampleRate` to `0.0` (drops 100% of spans!). Set `SampleRate: 1.0` explicitly or use `ConfigFromEnv()`.
6. **Check `debug: true` & `getStats()` (Node.js)**:
   - Log `ghost.getStats()` — check `queued`, `sent`, `dropped`, `failed`.
   - Set `debug: true` to inspect HTTP status codes (never prints your API key).
7. **Check `ignore` option**:
   - Confirm your middleware `ignore` callback isn't skipping the route you tested.
8. **Check API key & project status**:
   - `401` → invalid/revoked/expired key.
   - `403` → project is archived.
