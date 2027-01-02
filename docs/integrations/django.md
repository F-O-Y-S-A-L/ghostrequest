# Django Integration Guide

Integrate GhostRequest into a **Django** WSGI application using `GhostRequestWSGIMiddleware` from `ghost-request`.

> For ASGI deployments (e.g. Uvicorn/Daphne with `asgi.py`), use `GhostRequestASGIMiddleware` instead.

## Step 1 — Shared Client (`myproject/telemetry.py`)

```python
from ghost_request import GhostRequestClient, GhostRequestConfig

ghost = GhostRequestClient(
    GhostRequestConfig.from_env(
        service_name="django-orders-api",
        environment="development",
    )
)
```

## Step 2 — Wrap WSGI Application (`myproject/wsgi.py`)

```python
import os
from django.core.wsgi import get_wsgi_application
from ghost_request import GhostRequestWSGIMiddleware
from .telemetry import ghost

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "myproject.settings")

django_app = get_wsgi_application()
application = GhostRequestWSGIMiddleware(django_app, ghost)
```

## Step 3 — Manual Child Spans & Logs Inside Views (`orders/views.py`)

```python
from django.http import JsonResponse
from myproject.telemetry import ghost


def create_order(request):
    with ghost.trace_db_query(
        "INSERT orders",
        db_system="postgresql",
        collection="orders",
        operation="INSERT",
    ):
        ghost.capture_log("info", "Order created in Django view")
    return JsonResponse({"id": "ord_1001"}, status=201)
```

## Environment Variables

```bash
GHOST_REQUEST_API_KEY=gr_YOUR_PREFIX_YOUR_SECRET
GHOST_REQUEST_ENDPOINT=https://ghostrequest-backend.vercel.app
GHOST_REQUEST_ENVIRONMENT=development
```

## Run & Verify

```bash
gunicorn myproject.wsgi:application --bind 0.0.0.0:8000
curl -i http://localhost:8000/orders/
```

Check **Trace Explorer** (`/#/traces`) for `django-orders-api` and **Logs** (`/#/logs`) for the correlated log entry.

## Related

- [Python SDK Guide](../sdk-guides/python.md)
- [Flask](./flask.md) · [FastAPI](./fastapi.md)
