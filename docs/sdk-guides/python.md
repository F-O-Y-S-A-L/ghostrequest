# Python SDK (`ghost-request`)

**Version**: `0.1.0b1` · **Python**: `>=3.9` · **Runtime dependencies**: zero · **Status**: Beta prepared (14/14 unit tests verified locally; wheel build/`twine` check and PyPI publication pending).

---

## 1. Overview

`ghost-request` captures HTTP requests via WSGI/ASGI middleware, manual context-manager spans, structured logs, and exceptions, sending batched JSON payloads to `POST /api/v1/ingest/events` and `POST /api/v1/ingest/logs`.

## 2. Requirements

- Python `>= 3.9`
- Zero mandatory third-party runtime dependencies (uses stdlib `urllib`, `threading`, `contextvars`)

## 3. Installation

### Once published to PyPI

```bash
pip install --pre ghost-request
# or pin exact beta version:
pip install ghost-request==0.1.0b1
```

### Current beta installation (from this repo)

**macOS / Linux:**

```bash
# Editable/local install (requires pip & build/setuptools)
pip install ./packages/sdk-python

# Or run directly without installing:
export PYTHONPATH="$PWD/packages/sdk-python/src"
```

**Windows (PowerShell):**

```powershell
pip install .\packages\sdk-python

# Or run directly without installing:
$env:PYTHONPATH="$PWD\packages\sdk-python\src"
```

## 4. Environment Configuration

```bash
GHOST_REQUEST_API_KEY=gr_YOUR_PREFIX_YOUR_SECRET
GHOST_REQUEST_ENDPOINT=https://ghostrequest-backend.vercel.app
GHOST_REQUEST_SERVICE_NAME=orders-api
GHOST_REQUEST_SERVICE_NAMESPACE=commerce
GHOST_REQUEST_SERVICE_VERSION=1.0.0
GHOST_REQUEST_SERVICE_INSTANCE_ID=worker-01
GHOST_REQUEST_ENVIRONMENT=development
GHOST_REQUEST_SAMPLE_RATE=1.0
```

Also recognizes `OTEL_SERVICE_NAME` as fallback for `service_name` and `ENV` as fallback for `environment`.

## 5. Initialization

```python
from ghost_request import GhostRequestClient, GhostRequestConfig

config = GhostRequestConfig.from_env(
    service_name="orders-api",
    environment="development",
)
client = GhostRequestClient(config)
```

## 6. Automatic vs. Manual Instrumentation

| Capability | Mode | API |
| --- | --- | --- |
| Incoming WSGI HTTP requests (Flask, Django, Gunicorn) | Automatic middleware | `GhostRequestWSGIMiddleware(app, client)` |
| Incoming ASGI HTTP requests (FastAPI, Starlette, Uvicorn) | Automatic middleware | `GhostRequestASGIMiddleware(app, client)` |
| Database queries | **Manual** | `with client.trace_db_query(...):` |
| Cache operations | **Manual** | `with client.trace_cache_op(...):` |
| Message broker spans | **Manual** | `with client.trace_messaging(...):` |
| Outbound HTTP calls | **Manual** | `with client.trace_http_call(...):` |
| Custom spans | **Manual** | `with client.start_span(...):` |
| Structured logs & exceptions | **Manual** | `client.capture_log(...)`, `client.capture_exception(...)` |

## 7. Quickstart Example

File: `quickstart.py`

```python
import os
from ghost_request import GhostRequestClient, GhostRequestConfig

client = GhostRequestClient(
    GhostRequestConfig(
        api_key=os.environ["GHOST_REQUEST_API_KEY"],
        endpoint=os.environ.get(
            "GHOST_REQUEST_ENDPOINT",
            "https://ghostrequest-backend.vercel.app",
        ),
        service_name="orders-api",
        environment=os.environ.get("GHOST_REQUEST_ENVIRONMENT", "development"),
        debug=True,
    )
)

with client.start_span("orders.create", metadata={"currency": "USD"}) as ctx:
    with client.trace_db_query(
        "INSERT orders",
        db_system="postgresql",
        collection="orders",
        operation="INSERT",
    ):
        client.capture_log("info", "Order persisted", metadata={"trace": ctx.trace_id})

client.shutdown()
```

Run: `python3 quickstart.py`

## 8. Framework Integrations

- [Django](../integrations/django.md)
- [Flask](../integrations/flask.md)
- [FastAPI](../integrations/fastapi.md)
- Starlette / Uvicorn / Gunicorn: wrap the app with `GhostRequestASGIMiddleware` or `GhostRequestWSGIMiddleware` (see [Other Frameworks](../integrations/other-frameworks.md)).

## 9. Manual Spans

Context managers verified in `packages/sdk-python/src/ghost_request/client.py`:

- `client.start_span(operation_name, *, event_type="custom", span_kind=None, request=None, metadata=None)`
- `client.trace_db_query(operation_name, *, db_system=None, collection=None, operation=None, metadata=None)`
- `client.trace_cache_op(operation_name, *, cache_system="redis", operation=None, server_address=None, metadata=None)`
- `client.trace_http_call(method, url, *, metadata=None)`
- `client.trace_messaging(operation_name, *, messaging_system=None, destination=None, operation=None, direction="producer", metadata=None)`

All context managers yield a `TraceContext`, propagate parent-child links via `contextvars`, record uncaught exceptions, and re-raise unchanged.

## 10. Context Propagation (W3C `traceparent`)

- Both `GhostRequestWSGIMiddleware` and `GhostRequestASGIMiddleware` parse incoming W3C `traceparent` headers automatically.
- Outgoing propagation helpers:
  - `client.get_traceparent_header() -> Optional[str]`
  - `client.inject_trace_headers(headers=None) -> Dict[str, str]`
  - `get_current_context()` / `parse_traceparent(header)` (top-level exports)

```python
headers = client.inject_trace_headers({"Accept": "application/json"})
with client.trace_http_call("GET", "https://inventory.internal/items"):
    # pass headers to requests/httpx/urllib
    pass
```

## 11. Structured Logging

```python
client.capture_log("info", "Payment authorized", request_id="req_9", metadata={"amountCents": 2500})
```

Levels: `"debug"`, `"info"`, `"warn"`, `"error"` (other values normalize to `"info"`). Automatically includes active `traceId` and `spanId`.

## 12. Error Capture

```python
try:
    process_job()
except Exception as exc:
    client.capture_exception(exc, operation_name="jobs.process", metadata={"jobId": "job_7"})
```

## 13. Privacy & Redaction

- Sensitive keys, URL query parameters, `Bearer ...`, `gr_...`, `sk_live_`, `sk_test_`, `sk-`, `ghp_`, `AIza` tokens are redacted before enqueueing.
- Standalone exports: `redact_string(value)`, `sanitize_metadata(data, extra_keys)`, `sanitize_url(url, extra_keys)`.
- Extend via `extra_redact_keys=["tax_id", "x-internal-token"]`.
- Optional `before_send(event)` hook lets you inspect, modify, or return `None` to drop an event before enqueueing.

## 14. Configuration Reference

Source: `packages/sdk-python/src/ghost_request/config.py`.

| Field | Type | Default | Env Fallback | Description |
| --- | --- | --- | --- | --- |
| `api_key` | `str` | *(required)* | `GHOST_REQUEST_API_KEY` | Project API key |
| `service_name` | `str` | `"python-service"` | `GHOST_REQUEST_SERVICE_NAME`, `OTEL_SERVICE_NAME` | Service identifier |
| `service_namespace` | `Optional[str]` | `None` | `GHOST_REQUEST_SERVICE_NAMESPACE` | Optional namespace |
| `service_version` | `Optional[str]` | `None` | `GHOST_REQUEST_SERVICE_VERSION` | Optional version |
| `service_instance_id` | `Optional[str]` | `None` | `GHOST_REQUEST_SERVICE_INSTANCE_ID` | Optional instance ID |
| `environment` | `str` | `"production"` | `GHOST_REQUEST_ENVIRONMENT`, `ENV` | Lowercased environment |
| `endpoint` | `str` | `"https://ghostrequest-backend.vercel.app"` | `GHOST_REQUEST_ENDPOINT` | Backend origin |
| `sample_rate` | `float` | `1.0` | `GHOST_REQUEST_SAMPLE_RATE` | Probability in `0.0..1.0` |
| `batch_size` | `int` | `20` | — | Flush threshold |
| `flush_interval_seconds` | `float` | `5.0` | — | Daemon flush thread interval |
| `max_queue_size` | `int` | `500` | — | Drops oldest when full |
| `request_timeout_seconds` | `float` | `5.0` | — | HTTP timeout |
| `max_retries` | `int` | `2` | — | Retry attempts |
| `retry_backoff_seconds` | `float` | `0.25` | — | Backoff base |
| `debug` | `bool` | `False` | — | Debug logging |
| `disabled` | `bool` | `False` | — | Disable background worker & sending |
| `extra_redact_keys` | `List[str]` | `[]` | — | Additional keys to redact |
| `before_send` | `Optional[Callable]` | `None` | — | Hook to transform or drop events |

## 15. Flushing & Graceful Shutdown

- Daemon thread flushes every `flush_interval_seconds` and registers `atexit.register(self.shutdown)`.
- Call `client.flush() -> bool` manually or `client.shutdown(timeout_seconds=3.0)` on worker exit (idempotent).

## 16. Verifying Telemetry in Dashboard

Check `https://ghostrequest.vercel.app/#/traces` and `/#/logs` filtered by your project and `environment`.

## 17. Delivery Guarantees & Resource Bounds

- Bounded queues (`max_queue_size`, default `500`, drops oldest).
- At-least-once HTTP delivery with bounded retries; server deduplicates by `(projectId, eventId)`.

## 18. Troubleshooting

- **`ValueError: GhostRequestConfig.api_key is required when SDK is enabled.`**: Export `GHOST_REQUEST_API_KEY` or pass `disabled=True` in unit tests.
- **No spans in short-lived scripts**: Explicitly call `client.shutdown()` before exiting.
- **WSGI streaming response duration**: `GhostRequestWSGIMiddleware` records the span inside `finally` when the WSGI callable returns (not after the generator finishes yielding).

## 19. Known Limitations

- `trace_http_call` creates a span but does not execute or wrap the HTTP call itself; inject headers with `client.inject_trace_headers()`.
- Not yet published to PyPI (`0.1.0b1`); wheel/sdist build and `twine check` require `build` and `twine`.

## 20. Running SDK Tests

```bash
PYTHONPATH=packages/sdk-python/src python3 -m unittest discover -s packages/sdk-python/tests -v
```

## 21. Related Docs

- [Django](../integrations/django.md) · [Flask](../integrations/flask.md) · [FastAPI](../integrations/fastapi.md)
- [Configuration Reference](../reference/configuration.md) · [Redaction](../concepts/redaction.md)
