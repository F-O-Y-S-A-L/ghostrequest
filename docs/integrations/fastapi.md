# FastAPI Integration Guide

Integrate GhostRequest into a **FastAPI** (ASGI) application using `GhostRequestASGIMiddleware` from `ghost-request`.

## Complete Working Example (`main.py`)

```python
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from ghost_request import (
    GhostRequestASGIMiddleware,
    GhostRequestClient,
    GhostRequestConfig,
)

ghost = GhostRequestClient(
    GhostRequestConfig(
        api_key=os.environ["GHOST_REQUEST_API_KEY"],
        endpoint=os.environ.get(
            "GHOST_REQUEST_ENDPOINT",
            "https://ghostrequest-backend.vercel.app",
        ),
        service_name="fastapi-orders-api",
        environment=os.environ.get("GHOST_REQUEST_ENVIRONMENT", "development"),
    )
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    ghost.shutdown()


app = FastAPI(lifespan=lifespan)
app.add_middleware(GhostRequestASGIMiddleware, client=ghost)


@app.get("/health")
async def health():
    return {"ok": True}


@app.post("/v1/orders")
async def create_order():
    with ghost.trace_db_query(
        "INSERT orders",
        db_system="postgresql",
        collection="orders",
        operation="INSERT",
    ):
        ghost.capture_log("info", "Order created in FastAPI")
    return {"id": "ord_1001"}
```

## Run & Verify

```bash
export GHOST_REQUEST_API_KEY="gr_YOUR_PREFIX_YOUR_SECRET"
PYTHONPATH=packages/sdk-python/src uvicorn main:app --host 0.0.0.0 --port 8000
```

Send a request with an incoming W3C `traceparent` header:

```bash
curl -i -X POST http://localhost:8000/v1/orders \
  -H "traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
```

Open **Trace Explorer** (`/#/traces`) and confirm `POST /v1/orders` and its child `db.query` span appear under trace `4bf92f3577b34da6a3ce929d0e0e4736`.

## Related

- [Python SDK Guide](../sdk-guides/python.md)
- [Django](./django.md) · [Flask](./flask.md)
