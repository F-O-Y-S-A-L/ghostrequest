"""W3C Trace Context propagation and span ID generation."""

from __future__ import annotations

import contextvars
import re
import secrets
from dataclasses import dataclass
from typing import Optional

_TRACEPARENT_RE = re.compile(
    r"^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$",
    re.IGNORECASE,
)


def generate_trace_id() -> str:
    return secrets.token_hex(16)


def generate_span_id() -> str:
    return secrets.token_hex(8)


def generate_event_id(prefix: str = "evt") -> str:
    return f"{prefix}_{secrets.token_hex(12)}"


@dataclass(frozen=True)
class TraceContext:
    trace_id: str
    span_id: str
    parent_span_id: Optional[str] = None
    trace_flags: str = "01"

    def to_traceparent(self) -> str:
        tid = self.trace_id.lower()
        sid = self.span_id.lower()
        if len(tid) == 32 and len(sid) == 16:
            return f"00-{tid}-{sid}-{self.trace_flags}"
        return ""


def parse_traceparent(header: Optional[str]) -> Optional[TraceContext]:
    if not header or not isinstance(header, str):
        return None
    match = _TRACEPARENT_RE.match(header.strip())
    if not match:
        return None
    _version, trace_id, span_id, flags = match.groups()
    if trace_id == "0" * 32 or span_id == "0" * 16:
        return None
    return TraceContext(
        trace_id=trace_id.lower(),
        span_id=generate_span_id(),
        parent_span_id=span_id.lower(),
        trace_flags=flags.lower(),
    )


_current_trace_ctx: contextvars.ContextVar[Optional[TraceContext]] = contextvars.ContextVar(
    "ghost_request_trace_context",
    default=None,
)


def get_current_context() -> Optional[TraceContext]:
    return _current_trace_ctx.get()


def set_current_context(ctx: Optional[TraceContext]) -> contextvars.Token:
    return _current_trace_ctx.set(ctx)


def reset_current_context(token: contextvars.Token) -> None:
    _current_trace_ctx.reset(token)
