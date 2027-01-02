# Ghost Request Python SDK (`ghost-request`)

Official Python SDK for Ghost Request telemetry, distributed tracing, structured logs, and exception reporting. Zero mandatory third-party runtime dependencies (Python `>=3.9`).

> **Full Guide**: [`docs/sdk-guides/python.md`](../../docs/sdk-guides/python.md) · **Distribution status**: `0.1.0b1` (not yet published to PyPI; unit tests verified locally).

## Installation

```bash
# Public beta release on PyPI (once published)
pip install --pre ghost-request
# Or pin exact beta version:
pip install ghost-request==0.1.0b1
```

For local wheel testing prior to PyPI publication:

```bash
python3 -m pip install build
python3 -m build packages/sdk-python
pip install packages/sdk-python/dist/ghost_request-0.1.0b1-py3-none-any.whl
```

## Quickstart

```python
import os
from ghost_request import GhostRequestClient, GhostRequestConfig

client = GhostRequestClient(
    GhostRequestConfig(
        api_key=os.environ["GHOST_REQUEST_API_KEY"],
        service_name="orders-api",
        environment="production",
        endpoint=os.environ.get("GHOST_REQUEST_ENDPOINT", "https://ghostrequest-backend.vercel.app"),
    )
)

with client.start_span("orders.create", metadata={"cartId": "c_42"}):
    client.capture_log("info", "Order persisted")

client.shutdown()
```

## WSGI / ASGI Auto-Instrumentation

- **Django / Flask / Gunicorn**: wrap your app with `GhostRequestWSGIMiddleware(app, client)`.
- **FastAPI / Starlette / Uvicorn**: wrap your app with `GhostRequestASGIMiddleware(app, client)`.

Both parse incoming W3C `traceparent` headers and record HTTP method, route, status code, duration, and unhandled exceptions while redacting sensitive URL query parameters.

## Run Tests

```bash
PYTHONPATH=packages/sdk-python/src python3 -m unittest discover -s packages/sdk-python/tests -v
```
