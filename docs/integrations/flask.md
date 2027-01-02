# Flask Integration Guide

Integrate GhostRequest into a **Flask** application using `GhostRequestWSGIMiddleware` from `ghost-request`.

## Complete Working Example (`app.py`)

```python
import os
from flask import Flask, jsonify
from ghost_request import (
    GhostRequestClient,
    GhostRequestConfig,
    GhostRequestWSGIMiddleware,
)

ghost = GhostRequestClient(
    GhostRequestConfig(
        api_key=os.environ["GHOST_REQUEST_API_KEY"],
        endpoint=os.environ.get(
            "GHOST_REQUEST_ENDPOINT",
            "https://ghostrequest-backend.vercel.app",
        ),
        service_name="flask-orders-api",
        environment=os.environ.get("GHOST_REQUEST_ENVIRONMENT", "development"),
    )
)

app = Flask(__name__)
app.wsgi_app = GhostRequestWSGIMiddleware(app.wsgi_app, ghost)


@app.get("/health")
def health():
    return jsonify({"ok": True})


@app.post("/v1/orders")
def create_order():
    with ghost.trace_db_query(
        "INSERT orders",
        db_system="postgresql",
        collection="orders",
        operation="INSERT",
    ):
        ghost.capture_log("info", "Order created in Flask")
    return jsonify({"id": "ord_1001"}), 201


@app.get("/v1/fail")
def fail():
    raise RuntimeError("Simulated Flask failure")


if __name__ == "__main__":
    try:
        app.run(host="0.0.0.0", port=5000)
    finally:
        ghost.shutdown()
```

## Run & Verify

```bash
export GHOST_REQUEST_API_KEY="gr_YOUR_PREFIX_YOUR_SECRET"
PYTHONPATH=packages/sdk-python/src python3 app.py
```

*(Install Flask in your environment via `pip install flask`.)*

```bash
curl -i -X POST http://localhost:5000/v1/orders
```

Verify in **Trace Explorer** (`/#/traces`) under `flask-orders-api`.

## Related

- [Python SDK Guide](../sdk-guides/python.md)
- [Django](./django.md) · [FastAPI](./fastapi.md)
