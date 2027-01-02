"""Main Ghost Request Python SDK client with batching, background flush, and graceful shutdown."""

from __future__ import annotations

import atexit
import random
import threading
import time
import traceback
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Iterator, List, Optional
from urllib.parse import urlsplit

from .config import GhostRequestConfig, SCHEMA_VERSION
from .redaction import redact_string, sanitize_metadata, sanitize_url
from .tracing import (
    TraceContext,
    generate_event_id,
    generate_span_id,
    generate_trace_id,
    get_current_context,
    reset_current_context,
    set_current_context,
)
from .transport import HttpTransport


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class GhostRequestClient:
    def __init__(
        self,
        config: GhostRequestConfig,
        transport: Optional[HttpTransport] = None,
    ) -> None:
        config.validate()
        self.config = config
        self._transport = transport or HttpTransport(config)
        self._event_queue: List[Dict[str, Any]] = []
        self._log_queue: List[Dict[str, Any]] = []
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._closed = False
        self._worker: Optional[threading.Thread] = None

        if not config.disabled:
            self._worker = threading.Thread(
                target=self._flush_loop,
                name="ghost-request-flusher",
                daemon=True,
            )
            self._worker.start()
            atexit.register(self.shutdown)

    def _should_sample(self) -> bool:
        if self.config.disabled:
            return False
        rate = float(self.config.sample_rate)
        if rate >= 1.0:
            return True
        if rate <= 0.0:
            return False
        return random.random() < rate

    def _flush_loop(self) -> None:
        while not self._stop_event.wait(self.config.flush_interval_seconds):
            self.flush()

    def _enqueue_event(self, event: Dict[str, Any]) -> None:
        if self.config.disabled or self._closed:
            return
        if self.config.before_send is not None:
            processed = self.config.before_send(event)
            if processed is None:
                return
            event = processed

        should_flush = False
        with self._lock:
            if len(self._event_queue) >= self.config.max_queue_size:
                self._event_queue.pop(0)
            self._event_queue.append(event)
            should_flush = len(self._event_queue) >= self.config.batch_size
        if should_flush:
            self.flush()

    def get_traceparent_header(self) -> Optional[str]:
        ctx = get_current_context()
        if not ctx:
            return None
        header = ctx.to_traceparent()
        return header or None

    def inject_trace_headers(self, headers: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        out = dict(headers) if headers else {}
        traceparent = self.get_traceparent_header()
        if traceparent:
            out["traceparent"] = traceparent
        return out

    def record_event(
        self,
        operation_name: str,
        *,
        event_type: str = "custom",
        span_kind: Optional[int] = None,
        duration_ms: float = 0.0,
        status: str = "ok",
        trace_id: Optional[str] = None,
        span_id: Optional[str] = None,
        parent_span_id: Optional[str] = None,
        request: Optional[Dict[str, Any]] = None,
        response: Optional[Dict[str, Any]] = None,
        error: Optional[Dict[str, Any]] = None,
        metadata: Optional[Dict[str, Any]] = None,
        timestamp: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        if not self._should_sample():
            return None

        ctx = get_current_context()
        resolved_trace_id = trace_id or (ctx.trace_id if ctx else generate_trace_id())
        resolved_span_id = span_id or generate_span_id()
        resolved_parent_id = parent_span_id if parent_span_id is not None else (
            ctx.span_id if ctx else None
        )

        event: Dict[str, Any] = {
            "schemaVersion": SCHEMA_VERSION,
            "eventId": generate_event_id("evt"),
            "traceId": resolved_trace_id,
            "spanId": resolved_span_id,
            "parentSpanId": resolved_parent_id,
            "timestamp": timestamp or _utc_now_iso(),
            "eventType": event_type,
            "serviceName": self.config.service_name,
            "environment": self.config.environment.lower(),
            "operationName": redact_string(operation_name, 256),
            "duration": max(0.0, float(duration_ms)),
            "status": "error" if status == "error" else "ok",
        }
        if self.config.service_namespace:
            event["serviceNamespace"] = self.config.service_namespace[:120]
        if self.config.service_version:
            event["serviceVersion"] = self.config.service_version[:64]
        if self.config.service_instance_id:
            event["serviceInstanceId"] = self.config.service_instance_id[:160]
        if isinstance(span_kind, int) and 0 <= span_kind <= 5:
            event["spanKind"] = span_kind
        if request is not None:
            event["request"] = request
        if response is not None:
            event["response"] = response
        if error is not None:
            event["error"] = error
        if metadata is not None:
            event["metadata"] = sanitize_metadata(metadata, self.config.extra_redact_keys)

        self._enqueue_event(event)
        return event

    def capture_exception(
        self,
        exc: BaseException,
        *,
        operation_name: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, Any]]:
        tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
        err_payload = {
            "name": type(exc).__name__[:128],
            "message": redact_string(str(exc) or type(exc).__name__, 2048),
            "stackTrace": redact_string(tb, 32768),
        }
        return self.record_event(
            operation_name or f"exception:{type(exc).__name__}",
            event_type="error",
            status="error",
            error=err_payload,
            metadata=metadata,
        )

    def capture_log(
        self,
        level: str,
        message: str,
        *,
        request_id: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> None:
        if self.config.disabled or self._closed:
            return
        normalized_level = level.lower()
        if normalized_level not in {"debug", "info", "warn", "error"}:
            normalized_level = "info"
        ctx = get_current_context()
        entry: Dict[str, Any] = {
            "eventId": generate_event_id("log"),
            "level": normalized_level,
            "message": redact_string(message, 4096),
            "serviceName": self.config.service_name,
            "environment": self.config.environment.lower(),
            "timestamp": _utc_now_iso(),
        }
        if ctx:
            entry["traceId"] = ctx.trace_id
            entry["spanId"] = ctx.span_id
        if request_id:
            entry["requestId"] = request_id
        if metadata:
            entry["metadata"] = sanitize_metadata(metadata, self.config.extra_redact_keys)

        should_flush = False
        with self._lock:
            if len(self._log_queue) >= self.config.max_queue_size:
                self._log_queue.pop(0)
            self._log_queue.append(entry)
            should_flush = len(self._log_queue) >= self.config.batch_size
        if should_flush:
            self.flush()

    @contextmanager
    def start_span(
        self,
        operation_name: str,
        *,
        event_type: str = "custom",
        span_kind: Optional[int] = None,
        request: Optional[Dict[str, Any]] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Iterator[TraceContext]:
        parent = get_current_context()
        trace_id = parent.trace_id if parent else generate_trace_id()
        span_id = generate_span_id()
        parent_span_id = parent.span_id if parent else None
        ctx = TraceContext(trace_id=trace_id, span_id=span_id, parent_span_id=parent_span_id)
        token = set_current_context(ctx)
        started = time.perf_counter()
        started_iso = _utc_now_iso()
        caught_error: Optional[BaseException] = None
        try:
            yield ctx
        except BaseException as exc:
            caught_error = exc
            raise
        finally:
            duration_ms = (time.perf_counter() - started) * 1000.0
            error_payload = None
            if caught_error is not None:
                tb = "".join(
                    traceback.format_exception(
                        type(caught_error), caught_error, caught_error.__traceback__
                    )
                )
                error_payload = {
                    "name": type(caught_error).__name__[:128],
                    "message": redact_string(str(caught_error) or type(caught_error).__name__, 2048),
                    "stackTrace": redact_string(tb, 32768),
                }
            self.record_event(
                operation_name,
                event_type=event_type,
                span_kind=span_kind,
                duration_ms=duration_ms,
                status="error" if caught_error is not None else "ok",
                trace_id=trace_id,
                span_id=span_id,
                parent_span_id=parent_span_id,
                request=request,
                error=error_payload,
                metadata=metadata,
                timestamp=started_iso,
            )
            reset_current_context(token)

    @contextmanager
    def trace_db_query(
        self,
        operation_name: str,
        *,
        db_system: Optional[str] = None,
        collection: Optional[str] = None,
        operation: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Iterator[TraceContext]:
        meta: Dict[str, Any] = {"sdkLanguage": "python"}
        if db_system:
            meta["dbSystem"] = db_system
        if collection:
            meta["collection"] = collection
        if operation:
            meta["operation"] = operation
        if metadata:
            meta.update(metadata)
        with self.start_span(
            operation_name,
            event_type="db.query",
            span_kind=3,
            metadata=meta,
        ) as ctx:
            yield ctx

    @contextmanager
    def trace_cache_op(
        self,
        operation_name: str,
        *,
        cache_system: str = "redis",
        operation: Optional[str] = None,
        server_address: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Iterator[TraceContext]:
        meta: Dict[str, Any] = {"sdkLanguage": "python", "cacheSystem": cache_system}
        if operation:
            meta["operation"] = operation
        if server_address:
            meta["serverAddress"] = server_address
        if metadata:
            meta.update(metadata)
        with self.start_span(
            operation_name,
            event_type="cache.op",
            span_kind=3,
            metadata=meta,
        ) as ctx:
            yield ctx

    @contextmanager
    def trace_http_call(
        self,
        method: str,
        url: str,
        *,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Iterator[TraceContext]:
        upper_method = method.upper().strip() or "GET"
        safe_url = sanitize_url(url, self.config.extra_redact_keys)
        parsed = urlsplit(safe_url)
        destination = (parsed.netloc or "").lower()
        route = parsed.path or "/"
        meta: Dict[str, Any] = {"sdkLanguage": "python"}
        if destination:
            meta["destination"] = destination
        if metadata:
            meta.update(metadata)
        with self.start_span(
            f"{upper_method} {destination or route}"[:256],
            event_type="http.client",
            span_kind=3,
            request={"method": upper_method, "route": route, "url": safe_url},
            metadata=meta,
        ) as ctx:
            yield ctx

    @contextmanager
    def trace_messaging(
        self,
        operation_name: str,
        *,
        messaging_system: Optional[str] = None,
        destination: Optional[str] = None,
        operation: Optional[str] = None,
        direction: str = "producer",
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Iterator[TraceContext]:
        meta: Dict[str, Any] = {"sdkLanguage": "python"}
        if messaging_system:
            meta["messagingSystem"] = messaging_system
        if destination:
            meta["messagingDestination"] = destination
        if operation:
            meta["operation"] = operation
        if metadata:
            meta.update(metadata)
        with self.start_span(
            operation_name,
            event_type="messaging",
            span_kind=5 if direction == "consumer" else 4,
            metadata=meta,
        ) as ctx:
            yield ctx

    def flush(self) -> bool:
        with self._lock:
            events = self._event_queue[:]
            logs = self._log_queue[:]
            self._event_queue.clear()
            self._log_queue.clear()

        ok = True
        if events:
            ok = self._transport.send_events(events) and ok
        if logs:
            ok = self._transport.send_logs(logs) and ok
        return ok

    def shutdown(self, timeout_seconds: float = 3.0) -> None:
        if self._closed:
            return
        self._closed = True
        self._stop_event.set()
        if self._worker is not None and self._worker.is_alive():
            self._worker.join(timeout=timeout_seconds)
        self.flush()
