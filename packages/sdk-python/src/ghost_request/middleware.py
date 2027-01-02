"""Framework-agnostic WSGI and ASGI middleware for automatic HTTP request tracing."""

from __future__ import annotations

import time
import traceback
from typing import Any, Callable, Iterable, List, Optional, Tuple

from .client import GhostRequestClient
from .redaction import redact_string, sanitize_url
from .tracing import (
    TraceContext,
    generate_span_id,
    generate_trace_id,
    parse_traceparent,
    reset_current_context,
    set_current_context,
)


def _outcome(status_code: int) -> str:
    if status_code >= 500:
        return "server_error"
    if status_code >= 400:
        return "client_error"
    return "success"


class GhostRequestWSGIMiddleware:
    """Drop-in WSGI middleware compatible with Flask, Django, Gunicorn, etc."""

    def __init__(self, app: Callable, client: GhostRequestClient) -> None:
        self.app = app
        self.client = client

    def __call__(self, environ: dict, start_response: Callable) -> Iterable[bytes]:
        method = str(environ.get("REQUEST_METHOD", "GET")).upper()
        path = str(environ.get("PATH_INFO", "/"))
        query = str(environ.get("QUERY_STRING", ""))
        raw_url = f"{path}?{query}" if query else path
        url = sanitize_url(raw_url, self.client.config.extra_redact_keys)

        incoming = parse_traceparent(environ.get("HTTP_TRACEPARENT"))
        ctx = incoming or TraceContext(
            trace_id=generate_trace_id(),
            span_id=generate_span_id(),
        )
        token = set_current_context(ctx)
        status_holder: List[int] = [200]
        started = time.perf_counter()
        caught: Optional[BaseException] = None

        def _wrapped_start_response(status: str, headers: List[Tuple[str, str]], exc_info=None):
            try:
                status_holder[0] = int(status.split(" ", 1)[0])
            except (ValueError, IndexError):
                status_holder[0] = 200
            return start_response(status, headers, exc_info)

        try:
            return self.app(environ, _wrapped_start_response)
        except BaseException as exc:
            caught = exc
            status_holder[0] = 500
            raise
        finally:
            duration_ms = (time.perf_counter() - started) * 1000.0
            status_code = status_holder[0]
            error_payload = None
            if caught is not None:
                tb = "".join(traceback.format_exception(type(caught), caught, caught.__traceback__))
                error_payload = {
                    "name": type(caught).__name__[:128],
                    "message": redact_string(str(caught) or type(caught).__name__, 2048),
                    "stackTrace": redact_string(tb, 32768),
                }
            self.client.record_event(
                f"{method} {path}",
                event_type="http.request",
                span_kind=2,
                duration_ms=duration_ms,
                status="error" if (caught is not None or status_code >= 500) else "ok",
                trace_id=ctx.trace_id,
                span_id=ctx.span_id,
                parent_span_id=ctx.parent_span_id,
                request={"method": method, "route": path, "url": url},
                response={
                    "statusCode": status_code,
                    "duration": duration_ms,
                    "outcome": _outcome(status_code),
                },
                error=error_payload,
                metadata={"sdkLanguage": "python", "framework": "wsgi"},
            )
            reset_current_context(token)


class GhostRequestASGIMiddleware:
    """Drop-in ASGI middleware compatible with FastAPI, Starlette, Uvicorn, etc."""

    def __init__(self, app: Callable, client: GhostRequestClient) -> None:
        self.app = app
        self.client = client

    async def __call__(self, scope: dict, receive: Callable, send: Callable) -> Any:
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)

        method = str(scope.get("method", "GET")).upper()
        path = str(scope.get("path", "/"))
        raw_qs = scope.get("query_string", b"")
        query = raw_qs.decode("latin-1") if isinstance(raw_qs, (bytes, bytearray)) else str(raw_qs)
        raw_url = f"{path}?{query}" if query else path
        url = sanitize_url(raw_url, self.client.config.extra_redact_keys)

        traceparent = None
        for key, value in scope.get("headers", []):
            if key.lower() == b"traceparent":
                traceparent = value.decode("latin-1")
                break

        incoming = parse_traceparent(traceparent)
        ctx = incoming or TraceContext(
            trace_id=generate_trace_id(),
            span_id=generate_span_id(),
        )
        token = set_current_context(ctx)
        status_holder: List[int] = [200]
        started = time.perf_counter()
        caught: Optional[BaseException] = None

        async def _wrapped_send(message: dict) -> Any:
            if message.get("type") == "http.response.start":
                status_holder[0] = int(message.get("status", 200))
            return await send(message)

        try:
            await self.app(scope, receive, _wrapped_send)
        except BaseException as exc:
            caught = exc
            status_holder[0] = 500
            raise
        finally:
            duration_ms = (time.perf_counter() - started) * 1000.0
            status_code = status_holder[0]
            error_payload = None
            if caught is not None:
                tb = "".join(traceback.format_exception(type(caught), caught, caught.__traceback__))
                error_payload = {
                    "name": type(caught).__name__[:128],
                    "message": redact_string(str(caught) or type(caught).__name__, 2048),
                    "stackTrace": redact_string(tb, 32768),
                }
            self.client.record_event(
                f"{method} {path}",
                event_type="http.request",
                span_kind=2,
                duration_ms=duration_ms,
                status="error" if (caught is not None or status_code >= 500) else "ok",
                trace_id=ctx.trace_id,
                span_id=ctx.span_id,
                parent_span_id=ctx.parent_span_id,
                request={"method": method, "route": path, "url": url},
                response={
                    "statusCode": status_code,
                    "duration": duration_ms,
                    "outcome": _outcome(status_code),
                },
                error=error_payload,
                metadata={"sdkLanguage": "python", "framework": "asgi"},
            )
            reset_current_context(token)
