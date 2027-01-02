use std::collections::HashMap;

use ghostrequest_rust_otel::{build_simple_provider, sanitize_url, trace_request};
use opentelemetry::global;
use opentelemetry::trace::{Span, SpanKind, Status, Tracer};
use opentelemetry::KeyValue;
use opentelemetry_sdk::testing::trace::InMemorySpanExporter;

#[test]
fn scrubs_sensitive_query_params_and_credentials() {
    let cleaned = sanitize_url(
        "https://user:pass@api.example.com/orders/7?api_key=sk_live_rust_secret&token=tok99&page=3#frag",
    );
    assert!(!cleaned.contains("user:pass"));
    assert!(!cleaned.contains("sk_live_rust_secret"));
    assert!(!cleaned.contains("tok99"));
    assert!(!cleaned.contains("#frag"));
    assert!(cleaned.contains("page=3"));
    assert!(cleaned.contains("[REDACTED]"));
}

#[test]
fn propagates_w3c_traceparent_and_records_errors_with_resource_attributes() {
    let exporter = InMemorySpanExporter::default();
    let provider = build_simple_provider(exporter.clone(), "rust-ci-test", "axum");

    let incoming_trace_id = "4bf92f3577b34da6a3ce929d0e0e4736";
    let mut headers = HashMap::new();
    headers.insert(
        "traceparent".to_string(),
        format!("00-{incoming_trace_id}-00f067aa0ba902b7-01"),
    );

    let (value, returned_trace_id) = trace_request(
        "rust-ci-test",
        "GET /orders/:id",
        "GET",
        "/orders/7?api_key=sk_live_leak_123&page=1",
        &headers,
        |cx| {
            let tracer = global::tracer("rust-ci-test");
            let mut child = tracer
                .span_builder("orders.load")
                .with_kind(SpanKind::Internal)
                .with_attributes(vec![KeyValue::new("order.id", "7")])
                .start_with_context(&tracer, cx);
            child.set_status(Status::Ok);
            child.end();
            Ok("ok")
        },
    )
    .expect("trace_request should succeed");

    assert_eq!(value, "ok");
    assert_eq!(returned_trace_id, incoming_trace_id);

    let err_result: Result<((), String), String> = trace_request(
        "rust-ci-test",
        "GET /boom",
        "GET",
        "/boom",
        &headers,
        |_cx| Err("Payment gateway timeout".to_string()),
    );
    assert!(err_result.is_err());

    let _ = provider.force_flush();
    let finished = exporter.get_finished_spans().expect("get_finished_spans");
    assert!(finished.len() >= 3);

    let server_span = finished
        .iter()
        .find(|s| s.name == "GET /orders/:id")
        .expect("server span");
    assert_eq!(server_span.span_context.trace_id().to_string(), incoming_trace_id);
    assert_eq!(server_span.span_kind, SpanKind::Server);

    let attrs_debug = format!("{:?}", server_span.attributes);
    assert!(!attrs_debug.contains("sk_live_leak_123"));

    let boom_span = finished
        .iter()
        .find(|s| s.name == "GET /boom")
        .expect("boom span");
    assert!(matches!(boom_span.status, Status::Error { .. }));

    let _ = provider.shutdown();
}
