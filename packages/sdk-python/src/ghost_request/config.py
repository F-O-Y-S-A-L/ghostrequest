"""Ghost Request Python SDK configuration."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional


DEFAULT_ENDPOINT = "https://ghostrequest-backend.vercel.app"
SCHEMA_VERSION = "1.0"


def _optional_env(name: str) -> Optional[str]:
    val = os.getenv(name)
    if val is None:
        return None
    stripped = val.strip()
    return stripped if stripped else None


@dataclass
class GhostRequestConfig:
    api_key: str
    service_name: str = "python-service"
    service_namespace: Optional[str] = None
    service_version: Optional[str] = None
    service_instance_id: Optional[str] = None
    environment: str = "production"
    endpoint: str = DEFAULT_ENDPOINT
    sample_rate: float = 1.0
    batch_size: int = 20
    flush_interval_seconds: float = 5.0
    max_queue_size: int = 500
    request_timeout_seconds: float = 5.0
    max_retries: int = 2
    retry_backoff_seconds: float = 0.25
    debug: bool = False
    disabled: bool = False
    extra_redact_keys: List[str] = field(default_factory=list)
    before_send: Optional[Callable[[Dict[str, object]], Optional[Dict[str, object]]]] = None

    @classmethod
    def from_env(
        cls,
        *,
        api_key: Optional[str] = None,
        service_name: Optional[str] = None,
        service_namespace: Optional[str] = None,
        service_version: Optional[str] = None,
        service_instance_id: Optional[str] = None,
        environment: Optional[str] = None,
        endpoint: Optional[str] = None,
        sample_rate: Optional[float] = None,
        **kwargs: object,
    ) -> "GhostRequestConfig":
        raw_rate = _optional_env("GHOST_REQUEST_SAMPLE_RATE")
        parsed_rate = float(raw_rate) if raw_rate is not None else 1.0
        return cls(
            api_key=api_key if api_key is not None else (_optional_env("GHOST_REQUEST_API_KEY") or ""),
            service_name=service_name
            or _optional_env("GHOST_REQUEST_SERVICE_NAME")
            or _optional_env("OTEL_SERVICE_NAME")
            or "python-service",
            service_namespace=service_namespace
            if service_namespace is not None
            else _optional_env("GHOST_REQUEST_SERVICE_NAMESPACE"),
            service_version=service_version
            if service_version is not None
            else _optional_env("GHOST_REQUEST_SERVICE_VERSION"),
            service_instance_id=service_instance_id
            if service_instance_id is not None
            else _optional_env("GHOST_REQUEST_SERVICE_INSTANCE_ID"),
            environment=environment
            or _optional_env("GHOST_REQUEST_ENVIRONMENT")
            or _optional_env("ENV")
            or "production",
            endpoint=endpoint or _optional_env("GHOST_REQUEST_ENDPOINT") or DEFAULT_ENDPOINT,
            sample_rate=sample_rate if sample_rate is not None else parsed_rate,
            **kwargs,  # type: ignore[arg-type]
        )

    def normalized_endpoint(self) -> str:
        return self.endpoint.rstrip("/")

    def validate(self) -> None:
        if not self.disabled and (not self.api_key or not self.api_key.strip()):
            raise ValueError("GhostRequestConfig.api_key is required when SDK is enabled.")
        if not (0.0 <= float(self.sample_rate) <= 1.0):
            raise ValueError("sample_rate must be between 0.0 and 1.0.")
        if self.batch_size < 1:
            raise ValueError("batch_size must be >= 1.")
        if self.flush_interval_seconds <= 0:
            raise ValueError("flush_interval_seconds must be > 0.")
        if self.request_timeout_seconds <= 0:
            raise ValueError("request_timeout_seconds must be > 0.")
        if self.max_retries < 0:
            raise ValueError("max_retries must be >= 0.")
