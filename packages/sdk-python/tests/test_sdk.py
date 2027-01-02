import sys
import unittest
from pathlib import Path

SRC = str(Path(__file__).resolve().parents[1] / "src")
if SRC not in sys.path:
    sys.path.insert(0, SRC)

from ghost_request import (  # noqa: E402
    GhostRequestClient,
    GhostRequestConfig,
    GhostRequestWSGIMiddleware,
    parse_traceparent,
    sanitize_metadata,
)
from ghost_request.transport import HttpTransport  # noqa: E402


class GhostRequestPythonSdkTests(unittest.TestCase):
    def test_config_validation_requires_api_key(self):
        with self.assertRaises(ValueError):
            GhostRequestConfig(api_key="").validate()

    def test_traceparent_parsing_and_rejection(self):
        valid = parse_traceparent(
            "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        )
        self.assertIsNotNone(valid)
        self.assertEqual(valid.trace_id, "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(valid.parent_span_id, "00f067aa0ba902b7")
        self.assertIsNone(parse_traceparent("invalid"))
        self.assertIsNone(
            parse_traceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01")
        )

    def test_redaction_strips_secrets_and_operator_keys(self):
        cleaned = sanitize_metadata(
            {
                "password": "super-secret-value",
                "authorization": "Bearer abc.def.ghi",
                "$ne": "injection",
                "nested": {"note": "key=gr_deadbeef_123456789012345678"},
                "safe": 42,
            }
        )
        self.assertEqual(cleaned["password"], "[REDACTED]")
        self.assertEqual(cleaned["authorization"], "[REDACTED]")
        self.assertNotIn("$ne", cleaned)
        self.assertEqual(cleaned["nested"]["note"], "key=[REDACTED]")
        self.assertEqual(cleaned["safe"], 42)

    def test_transport_retries_on_500_and_succeeds(self):
        calls = {"count": 0}

        def fake_post(_url, _body, headers, _timeout):
            self.assertEqual(headers["x-api-key"], "gr_test_key")
            calls["count"] += 1
            return (500, "err") if calls["count"] == 1 else (202, "{}")

        cfg = GhostRequestConfig(
            api_key="gr_test_key",
            retry_backoff_seconds=0.001,
            max_retries=2,
        )
        transport = HttpTransport(cfg, post_fn=fake_post)
        self.assertTrue(transport.send_events([{"eventId": "evt_1"}]))
        self.assertEqual(calls["count"], 2)

    def test_transport_does_not_retry_on_401(self):
        calls = {"count": 0}

        def fake_post(_url, _body, _headers, _timeout):
            calls["count"] += 1
            return (401, "unauthorized")

        cfg = GhostRequestConfig(
            api_key="gr_bad",
            retry_backoff_seconds=0.001,
            max_retries=3,
        )
        transport = HttpTransport(cfg, post_fn=fake_post)
        self.assertFalse(transport.send_events([{"eventId": "evt_1"}]))
        self.assertEqual(calls["count"], 1)

    def test_client_span_capture_exception_and_flush(self):
        sent_events = []
        sent_logs = []

        class StubTransport:
            def send_events(self, events):
                sent_events.extend(events)
                return True

            def send_logs(self, logs):
                sent_logs.extend(logs)
                return True

        cfg = GhostRequestConfig(
            api_key="gr_test_key",
            service_name="billing-py",
            environment="staging",
            flush_interval_seconds=60.0,
            batch_size=100,
        )
        client = GhostRequestClient(cfg, transport=StubTransport())

        with client.start_span("checkout.run", metadata={"token": "secret"}):
            client.capture_log("info", "Processing checkout")

        try:
            raise ValueError("Invalid invoice amount")
        except ValueError as err:
            client.capture_exception(err)

        client.shutdown()
        self.assertEqual(len(sent_events), 2)
        self.assertEqual(sent_events[0]["operationName"], "checkout.run")
        self.assertEqual(sent_events[0]["metadata"]["token"], "[REDACTED]")
        self.assertEqual(sent_events[1]["status"], "error")
        self.assertEqual(sent_events[1]["error"]["name"], "ValueError")
        self.assertEqual(len(sent_logs), 1)
        self.assertEqual(sent_logs[0]["traceId"], sent_events[0]["traceId"])

    def test_wsgi_middleware_captures_traceparent_and_status(self):
        sent_events = []

        class StubTransport:
            def send_events(self, events):
                sent_events.extend(events)
                return True

            def send_logs(self, _logs):
                return True

        client = GhostRequestClient(
            GhostRequestConfig(api_key="gr_test", flush_interval_seconds=60.0),
            transport=StubTransport(),
        )

        def simple_app(_environ, start_response):
            start_response("201 Created", [("Content-Type", "application/json")])
            return [b'{"ok":true}']

        mw = GhostRequestWSGIMiddleware(simple_app, client)
        mw(
            {
                "REQUEST_METHOD": "POST",
                "PATH_INFO": "/orders",
                "QUERY_STRING": "dryRun=1",
                "HTTP_TRACEPARENT": "00-11111111111111111111111111111111-2222222222222222-01",
            },
            lambda *_args: None,
        )
        client.shutdown()
        self.assertEqual(len(sent_events), 1)
        ev = sent_events[0]
        self.assertEqual(ev["traceId"], "11111111111111111111111111111111")
        self.assertEqual(ev["parentSpanId"], "2222222222222222")
        self.assertEqual(ev["response"]["statusCode"], 201)
        self.assertEqual(ev["request"]["method"], "POST")


if __name__ == "__main__":
    unittest.main()
