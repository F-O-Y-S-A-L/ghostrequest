# Changelog — ghost-request (Python SDK)

All notable changes follow [Semantic Versioning](https://semver.org/) and [PEP 440](https://peps.python.org/pep-0440/).

## 0.1.0b1 — Public Beta (2027-01-01)

### Added
- Zero-dependency Python 3.9+ SDK (`ghost_request`) using only the Python standard library.
- `GhostRequestClient`, `GhostRequestConfig`, `start_span()`, `capture_log()`, `capture_exception()`, `flush()`, and `shutdown()`.
- WSGI (`GhostRequestWSGIMiddleware` for Django/Flask/Gunicorn) and ASGI (`GhostRequestASGIMiddleware` for FastAPI/Starlette/Uvicorn) middleware with W3C `traceparent` propagation.
- Secret redaction (`redact_string`, `sanitize_metadata`, `sanitize_url`).
- PEP 561 `py.typed` typing marker and PyPI-ready `pyproject.toml` metadata.
