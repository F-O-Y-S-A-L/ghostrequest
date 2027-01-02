"""Sensitive field and secret redaction utilities matching the Ghost Request v1.0 contract."""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, Set
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

REDACTED = "[REDACTED]"

DEFAULT_REDACT_KEYS: Set[str] = {
    "password",
    "passwd",
    "pwd",
    "secret",
    "token",
    "apikey",
    "api_key",
    "x-api-key",
    "x_api_key",
    "authorization",
    "cookie",
    "set-cookie",
    "set_cookie",
    "access_token",
    "refresh_token",
    "id_token",
    "session",
    "sessionid",
    "private_key",
    "client_secret",
    "credit_card",
    "card_number",
    "cvv",
    "ssn",
}

DEFAULT_REDACT_QUERY_PARAMS: Set[str] = DEFAULT_REDACT_KEYS | {
    "auth",
    "code",
    "key",
    "sig",
    "signature",
    "x_amz_signature",
    "x_amz_security_token",
    "x_amz_credential",
    "x_goog_signature",
}

_SECRET_VALUE_PATTERNS = [
    re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE),
    re.compile(r"\bgr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}\b"),
    re.compile(r"\b(?:sk_live_|sk_test_|sk-)[A-Za-z0-9_-]{12,}\b"),
    re.compile(r"\bghp_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{20,}\b"),
]


def redact_string(value: str, max_len: int = 2048) -> str:
    result = value
    for pattern in _SECRET_VALUE_PATTERNS:
        result = pattern.sub(REDACTED, result)
    if len(result) > max_len:
        result = result[:max_len]
    return result


def _is_sensitive_key(key: str, extra_keys: Set[str], base_keys: Set[str] = DEFAULT_REDACT_KEYS) -> bool:
    lowered = key.strip().lower()
    if lowered in base_keys or lowered in extra_keys:
        return True
    normalized = lowered.replace("-", "_")
    return normalized in base_keys or normalized in extra_keys


def sanitize_url(
    raw_url: str,
    extra_keys: Iterable[str] = (),
    max_len: int = 2048,
) -> str:
    """Strips URL credentials/fragments and redacts sensitive query parameters."""
    if not raw_url:
        return "/"
    extra_set = {k.strip().lower() for k in extra_keys}
    try:
        parts = urlsplit(str(raw_url))
    except ValueError:
        return redact_string(str(raw_url), max_len)

    netloc = parts.netloc
    if "@" in netloc:
        netloc = netloc.rsplit("@", 1)[1]

    safe_query = ""
    if parts.query:
        redacted_pairs = []
        for k, v in parse_qsl(parts.query, keep_blank_values=True):
            if _is_sensitive_key(k, extra_set, DEFAULT_REDACT_QUERY_PARAMS):
                redacted_pairs.append((k, REDACTED))
            else:
                redacted_pairs.append((k, redact_string(v, 256)))
        safe_query = urlencode(redacted_pairs, doseq=True)

    cleaned = urlunsplit((parts.scheme, netloc, parts.path or "/", safe_query, ""))
    return redact_string(cleaned, max_len)


def sanitize_metadata(
    data: Any,
    extra_keys: Iterable[str] = (),
    depth: int = 0,
) -> Any:
    if depth > 6:
        return "[TRUNCATED]"
    extra_set = {k.strip().lower() for k in extra_keys}
    if isinstance(data, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in data.items():
            key_str = str(k)
            if key_str.startswith("$") or "." in key_str:
                continue
            if _is_sensitive_key(key_str, extra_set):
                cleaned[key_str] = REDACTED
            else:
                cleaned[key_str] = sanitize_metadata(v, extra_set, depth + 1)
        return cleaned
    if isinstance(data, list):
        return [sanitize_metadata(item, extra_set, depth + 1) for item in data[:50]]
    if isinstance(data, str):
        return redact_string(data)
    if isinstance(data, (int, float, bool)) or data is None:
        return data
    return redact_string(str(data))
