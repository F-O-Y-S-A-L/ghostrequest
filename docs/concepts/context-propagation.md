# Context Propagation (W3C `traceparent`)

GhostRequest uses the standard **W3C Trace Context** `traceparent` header format:

```text
00-<32-hex trace-id>-<16-hex parent-span-id>-<2-hex trace-flags>
```

Example:

```text
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
```

All GhostRequest parsers reject invalid headers, version `ff`, all-zero `traceId`, and all-zero `spanId`.

## Support Across SDKs

| SDK | Incoming Extraction | Outgoing Injection |
| --- | --- | --- |
| **Node.js (`@ghost-request/node`)** | Fastify hooks & `withGhostRequestRoute` parse automatically; manual helper `ghost.extractTraceContext(headers)` (note: `ghostExpressMiddleware` creates a fresh root `traceId`) | `ghost.injectTraceHeaders(headers)` / `ghost.getTraceparentHeader()` |
| **Web (`@ghost-request/web`)** | Browser originates trace | Automatic inside `tracedFetch` for allowlisted `propagateTraceHeaderOrigins` |
| **Python (`ghost-request`)** | Automatic in `GhostRequestWSGIMiddleware` & `GhostRequestASGIMiddleware` | `client.inject_trace_headers(headers)` / `client.get_traceparent_header()` |
| **Go (`sdk-go`)** | Automatic in `HTTPMiddleware` | Automatic in `TraceHTTPCall` / `InjectHeaders(ctx, headers)` |
| **Java (`sdk-java`)** | Helper `GhostRequestClient.parseTraceparent(header)` | Helper `getTraceparentHeader()` |
| **PHP (`sdk-php`)** | Helper `GhostRequestClient::parseTraceparent($header)` | Format manually from parsed context |
| **.NET (`sdk-dotnet`)** | Helper `GhostRequestClient.ParseTraceparent(header)` | `traceContext.ToTraceparent()` |

## Within-Process Propagation

- **Node.js**: `AsyncLocalStorage` across `async/await`
- **Python**: `contextvars.ContextVar`
- **Go**: `context.Context`

## Related

- [Distributed Tracing](./distributed-tracing.md)
