use std::collections::HashMap;

use axum::extract::{Path, Request};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use opentelemetry::global;
use opentelemetry::trace::{Span, SpanKind, Status, Tracer};
use opentelemetry::KeyValue;
use serde_json::json;

use ghostrequest_rust_otel::{init_otlp_json_tracer, sanitize_url, trace_request};

pub fn build_axum_router() -> Router {
    Router::new()
        .route("/health", get(|| async { Json(json!({ "status": "ok", "framework": "axum" })) }))
        .route("/orders/:id", get(get_order))
        .route("/boom", get(boom))
}

fn collect_headers(req: &Request) -> HashMap<String, String> {
    req.headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|s| (k.to_string(), s.to_string())))
        .collect()
}

async fn get_order(Path(id): Path<String>, req: Request) -> impl IntoResponse {
    let raw_url = req.uri().to_string();
    let headers = collect_headers(&req);
    let clean_url = sanitize_url(&raw_url);

    let outcome = trace_request(
        "axum-api",
        "GET /orders/:id",
        "GET",
        &raw_url,
        &headers,
        |cx| {
            let tracer = global::tracer("axum-api");
            let mut child = tracer
                .span_builder("orders.load")
                .with_kind(SpanKind::Internal)
                .with_attributes(vec![
                    KeyValue::new("order.id", id.clone()),
                    KeyValue::new("url.full", clean_url.clone()),
                ])
                .start_with_context(&tracer, cx);
            child.add_event("cache.lookup", vec![KeyValue::new("cache.hit", false)]);
            child.set_status(Status::Ok);
            child.end();
            Ok(id.clone())
        },
    );

    match outcome {
        Ok((order_id, trace_id)) => (
            StatusCode::OK,
            Json(json!({
                "orderId": order_id,
                "traceId": trace_id,
                "sanitizedUrl": clean_url,
                "framework": "axum"
            })),
        ),
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": err })),
        ),
    }
}

async fn boom(req: Request) -> impl IntoResponse {
    let raw_url = req.uri().to_string();
    let headers = collect_headers(&req);

    let outcome: Result<((), String), String> =
        trace_request("axum-api", "GET /boom", "GET", &raw_url, &headers, |cx| {
            let tracer = global::tracer("axum-api");
            let mut child = tracer
                .span_builder("orders.charge")
                .with_kind(SpanKind::Internal)
                .start_with_context(&tracer, cx);
            let msg = "Payment gateway timeout".to_string();
            child.add_event("exception", vec![KeyValue::new("exception.message", msg.clone())]);
            child.set_status(Status::error(msg.clone()));
            child.end();
            Err(msg)
        });

    match outcome {
        Ok(_) => (StatusCode::OK, Json(json!({ "ok": true }))),
        Err(err) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": err }))),
    }
}

#[tokio::main]
async fn main() {
    let provider = init_otlp_json_tracer("axum-api", "axum")
        .expect("Failed to initialize OpenTelemetry OTLP/HTTP JSON exporter");

    let app = build_axum_router();
    let listener = tokio::net::TcpListener::bind("0.0.0.0:3080").await.unwrap();
    axum::serve(listener, app).await.unwrap();
    let _ = provider.shutdown();
}
