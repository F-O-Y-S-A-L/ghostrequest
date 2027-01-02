# Distributed Tracing

Distributed tracing connects spans created by **multiple services** (browser → gateway → API → worker) into one unified timeline inside GhostRequest.

## Requirements for End-to-End Traces

1. **Same GhostRequest Project**: All participating services send telemetry using API keys belonging to the same project (otherwise traces are isolated per project).
2. **W3C `traceparent` Propagation**: Outgoing calls inject the `traceparent` header; incoming services extract it and use its `traceId` and `spanId` as `parentSpanId`.
3. **CORS Allowlist (for browsers)**: Backends receiving requests from `@ghost-request/web` must allow `traceparent` and `tracestate` in `Access-Control-Allow-Headers`.

## Example Flow

```text
Browser (@ghost-request/web)
  └── CLIENT span (source.type=browser)  traceparent: 00-<T>-<S1>-01
        └── Gateway / Fastify / FastAPI / Go API
              └── SERVER span (parentSpanId=<S1>, spanId=<S2>)
                    └── CLIENT span (db.query, parentSpanId=<S2>)
```

GhostRequest reconstructs this parent-child tree in **Trace Explorer** (`/#/traces/:id`) and automatically discovers service edges in **Service Map** (`/#/service-map`).

## Related

- [Context Propagation](./context-propagation.md)
- [Service Map](./service-map.md)
