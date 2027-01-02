"""Minimal quickstart example for the Ghost Request Python SDK."""

import os
import time

from ghost_request import GhostRequestClient, GhostRequestConfig


def main() -> None:
    client = GhostRequestClient(
        GhostRequestConfig(
            api_key=os.environ["GHOST_REQUEST_API_KEY"],
            service_name="billing-worker-py",
            environment=os.getenv("APP_ENV", "production"),
            endpoint=os.getenv("GHOST_REQUEST_ENDPOINT", "https://ghostrequest-backend.vercel.app"),
        )
    )

    with client.start_span("invoice.generate", metadata={"batchId": "b-101"}):
        time.sleep(0.05)
        client.capture_log("info", "Generated invoice PDF", metadata={"rows": 12})

    try:
        raise RuntimeError("Simulated payment gateway timeout")
    except RuntimeError as exc:
        client.capture_exception(exc, operation_name="POST /payments/charge")

    client.shutdown()


if __name__ == "__main__":
    main()
