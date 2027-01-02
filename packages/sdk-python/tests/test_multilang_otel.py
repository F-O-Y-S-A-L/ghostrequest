import asyncio
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

SRC = str(Path(__file__).resolve().parents[1] / "src")
if SRC not in sys.path:
    sys.path.insert(0, SRC)

from ghost_request import (  # noqa: E402
    GhostRequestASGIMiddleware,
    GhostRequestClient,
    GhostRequestConfig,
    GhostRequestWSGIMiddleware,
    redact_string,
    sanitize_metadata,
    sanitize_url,
)


class _StubTransport:
    def __init__(self):
        self.events = []
        self.logs = []

    def send_events(self, events):
        self.events.extend(events)
        return True

    def send_logs(self, logs):
        self.logs.extend(logs)
        return True


class GhostRequestPythonMultilangTests(unittest.TestCase):
    def test_from_env_and_identity_fields(self):
        with mock.patch.dict(
            os.environ,
            {
                "GHOST_REQUEST_API_KEY": "gr_env_key_12345",
                "GHOST_REQUEST_SERVICE_NAME": "django-orders",
                "GHOST_REQUEST_SERVICE_NAMESPACE": "commerce",
                "GHOST_REQUEST_SERVICE_VERSION": "1.8.0",
                "GHOST_REQUEST_SERVICE_INSTANCE_ID": "orders-pod-1",
                "GHOST_REQUEST_ENVIRONMENT": "staging",
                "GHOST_REQUEST_SAMPLE_RATE": "1.0",
            },
            clear=False,
        ):
            cfg = GhostRequestConfig.from_env(flush_interval_seconds=60.0)
            cfg.validate()
            self.assertEqual(cfg.service_name, "django-orders")
            self.assertEqual(cfg.service_namespace, "commerce")
            self.assertEqual(cfg.service_version, "1.8.0")
            self.assertEqual(cfg.service_instance_id, "orders-pod-1")
            self.assertEqual(cfg.environment, "staging")

    def test_invalid_sample_rate_rejected(self):
        with self.assertRaises(ValueError):
            GhostRequestConfig(api_key="gr_test", sample_rate=1.5).validate()

    def test_sample_rate_zero_drops_events(self):
        transport = _StubTransport()
        client = GhostRequestClient(
            GhostRequestConfig(api_key="gr_test", sample_rate=0.0, flush_interval_seconds=60.0),
            transport=transport,
        )
        client.record_event("should.drop")
        client.shutdown()
        self.assertEqual(len(transport.events), 0)

    def test_sanitize_url_strips_credentials_and_query_secrets(self):
        cleaned = sanitize_url(
            "https://user:pass@api.example.com/v1/auth?token=abc&api_key=xyz&page=2#frag"
        )
        self.assertNotIn("user:pass", cleaned)
        self.assertNotIn("abc", cleaned)
        self.assertNotIn("xyz", cleaned)
        self.assertNotIn("#frag", cleaned)
        self.assertIn("page=2", cleaned)
        self.assertIn("REDACTED", cleaned)

    def test_wsgi_and_asgi_middlewares_redact_query_secrets_and_set_span_kind(self):
        transport = _StubTransport()
        client = GhostRequestClient(
            GhostRequestConfig(
                api_key="gr_test",
                service_name="fastapi-billing",
                service_namespace="finance",
                flush_interval_seconds=60.0,
            ),
            transport=transport,
        )

        def wsgi_app(_environ, start_response):
            start_response("200 OK", [])
            return [b"ok"]

        GhostRequestWSGIMiddleware(wsgi_app, client)(
            {
                "REQUEST_METHOD": "GET",
                "PATH_INFO": "/cb",
                "QUERY_STRING": "code=supersecretcode&ok=1",
                "HTTP_TRACEPARENT": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
            },
            lambda *_args: None,
        )

        async def asgi_app(_scope, _receive, send):
            await send({"type": "http.response.start", "status": 202, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})

        async def run_asgi():
            mw = GhostRequestASGIMiddleware(asgi_app, client)
            await mw(
                {
                    "type": "http",
                    "method": "POST",
                    "path": "/webhooks/stripe",
                    "query_string": b"sig=topsecret&env=prod",
                    "headers": [
                        (b"traceparent", b"00-11112222333344445555666677778888-aaaabbbbccccdddd-01")
                    ],
                },
                lambda: None,
                lambda _msg: asyncio.sleep(0),
            )

        asyncio.run(run_asgi())
        client.shutdown()
        self.assertEqual(len(transport.events), 2)
        wsgi_ev, asgi_ev = transport.events
        self.assertEqual(wsgi_ev["spanKind"], 2)
        self.assertEqual(wsgi_ev["serviceNamespace"], "finance")
        self.assertNotIn("supersecretcode", wsgi_ev["request"]["url"])
        self.assertEqual(asgi_ev["spanKind"], 2)
        self.assertNotIn("topsecret", asgi_ev["request"]["url"])
        self.assertEqual(asgi_ev["traceId"], "11112222333344445555666677778888")

    def test_db_cache_http_messaging_helpers_and_traceparent_injection(self):
        transport = _StubTransport()
        client = GhostRequestClient(
            GhostRequestConfig(
                api_key="gr_test",
                service_name="python-worker",
                service_version="2.0.0",
                flush_interval_seconds=60.0,
            ),
            transport=transport,
        )
        headers = {}
        with client.start_span("job.process", span_kind=1):
            headers = client.inject_trace_headers({"x-custom": "1"})
            with client.trace_db_query("SELECT orders", db_system="postgresql", collection="orders"):
                pass
            with client.trace_cache_op("GET session", cache_system="redis", server_address="redis:6379"):
                pass
            with client.trace_http_call("GET", "https://api.stripe.com/v1/charges?api_key=secret"):
                pass
            with client.trace_messaging(
                "publish order.paid",
                messaging_system="kafka",
                destination="order.paid",
                direction="producer",
            ):
                pass

        client.shutdown()
        self.assertIn("traceparent", headers)
        self.assertRegex(headers["traceparent"], r"^00-[0-9a-f]{32}-[0-9a-f]{16}-01$")
        by_type = {ev["eventType"]: ev for ev in transport.events}
        self.assertEqual(by_type["db.query"]["spanKind"], 3)
        self.assertEqual(by_type["cache.op"]["spanKind"], 3)
        self.assertEqual(by_type["http.client"]["spanKind"], 3)
        self.assertNotIn("secret", by_type["http.client"]["request"]["url"])
        self.assertEqual(by_type["messaging"]["spanKind"], 4)

    def test_redaction_parity_provider_prefixes_and_header_keys(self):
        samples = [
            "stripe=sk_live_abcdefghijklmno",
            "stripe=sk_test_abcdefghijklmno",
            "openai=sk-abcdefghijklmno",
            "ghost=gr_1234abcd_secret99",
            "gh=ghp_1234567890abcdefghij",
            "google=AIzaSyD1234567890abcdefg",
            "auth=Bearer eyJhbGciOiJIUzI1NiJ9.abc.def",
        ]
        for sample in samples:
            cleaned = redact_string(sample)
            self.assertIn("[REDACTED]", cleaned)
            self.assertNotIn("abcdefghijkl", cleaned)
            self.assertNotIn("secret99", cleaned)

        self.assertEqual(
            redact_string("risk-assessment-tool task-123456789012"),
            "risk-assessment-tool task-123456789012",
        )

        safe_url = sanitize_url(
            "https://user:pass@api.example.com/v1?x-api-key=leak1&x_api_key=leak1b&set-cookie=leak2&set_cookie=leak2b&note=sk-abcdefghijklmno&ok=yes#frag"
        )
        for leaked in ("user:pass", "leak1", "leak1b", "leak2", "leak2b", "abcdefghijkl", "#frag"):
            self.assertNotIn(leaked, safe_url)
        self.assertIn("ok=yes", safe_url)

        class _CustomSecret:
            def __str__(self):
                return "secret sk-abcdefghijklmno"

        safe_meta = sanitize_metadata(
            {
                "x-api-key": "leak_header",
                "x_api_key": "leak_snake",
                "set-cookie": "leak_cookie",
                "set_cookie": "leak_cookie_snake",
                "environment": "production",
                "label": "risk-assessment-tool",
                "note": "using sk_live_1234567890abcdef",
                "nested": {
                    "x-api-key": "nested_leak_1",
                    "set_cookie": "nested_leak_2",
                    "items": ["sk-abcdefghijklmno", 42, True, {"token": "inner_leak"}],
                },
                "custom": _CustomSecret(),
            }
        )
        self.assertEqual(safe_meta["x-api-key"], "[REDACTED]")
        self.assertEqual(safe_meta["x_api_key"], "[REDACTED]")
        self.assertEqual(safe_meta["set-cookie"], "[REDACTED]")
        self.assertEqual(safe_meta["set_cookie"], "[REDACTED]")
        self.assertEqual(safe_meta["environment"], "production")
        self.assertEqual(safe_meta["label"], "risk-assessment-tool")
        self.assertNotIn("1234567890abcdef", safe_meta["note"])
        self.assertEqual(safe_meta["nested"]["x-api-key"], "[REDACTED]")
        self.assertEqual(safe_meta["nested"]["set_cookie"], "[REDACTED]")
        self.assertNotIn("abcdefghijkl", str(safe_meta))
        self.assertNotIn("inner_leak", str(safe_meta))



if __name__ == "__main__":
    unittest.main()
