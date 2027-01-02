"""HTTP transport with retry, exponential backoff, and timeout."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from typing import Any, Callable, Dict, List, Optional, Tuple

from .config import GhostRequestConfig

PostFn = Callable[[str, bytes, Dict[str, str], float], Tuple[int, str]]


def _default_post(
    url: str,
    body: bytes,
    headers: Dict[str, str],
    timeout: float,
) -> Tuple[int, str]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return int(resp.status), resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace") if err.fp else ""
        return int(err.code), raw


class HttpTransport:
    def __init__(
        self,
        config: GhostRequestConfig,
        post_fn: Optional[PostFn] = None,
    ) -> None:
        self._config = config
        self._post_fn = post_fn or _default_post

    def send_events(self, events: List[Dict[str, Any]]) -> bool:
        if not events:
            return True
        url = f"{self._config.normalized_endpoint()}/api/v1/ingest/events"
        return self._send_json(url, {"events": events})

    def send_logs(self, logs: List[Dict[str, Any]]) -> bool:
        if not logs:
            return True
        url = f"{self._config.normalized_endpoint()}/api/v1/ingest/logs"
        return self._send_json(url, {"logs": logs})

    def _send_json(self, url: str, payload: Dict[str, Any]) -> bool:
        body = json.dumps(payload, default=str).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "x-api-key": self._config.api_key,
            "User-Agent": "ghost-request-python/0.1.0b1",
        }
        attempts = self._config.max_retries + 1
        for attempt in range(attempts):
            try:
                status, _resp_body = self._post_fn(
                    url,
                    body,
                    headers,
                    self._config.request_timeout_seconds,
                )
                if 200 <= status < 300:
                    return True
                # Do not retry client errors except 429 Too Many Requests.
                if 400 <= status < 500 and status != 429:
                    return False
            except Exception:
                if attempt == attempts - 1:
                    return False
            if attempt < attempts - 1:
                time.sleep(self._config.retry_backoff_seconds * (2 ** attempt))
        return False
