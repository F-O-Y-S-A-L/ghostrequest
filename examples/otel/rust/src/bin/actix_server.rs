use std::collections::HashMap;

use actix_web::{get, web, App, HttpRequest, HttpResponse, HttpServer, Responder};
use opentelemetry::global;
use opentelemetry::trace::{Span, SpanKind, Status, Tracer};
use opentelemetry::KeyValue;
use serde_json::json;

use ghostrequest_rust_otel::{init_otlp_json_tracer, sanitize_url, trace_request};

fn collect_headers(req: &HttpRequest) -> HashMap<String, String> {
    req.headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|s| (k.to_string(), s.to_string())))
        .collect()
}

#[get("/health")]
async fn health() -> impl Responder {
    HttpResponse::Ok().json(json!({ "status": "ok", "framework": "actix-web" }))
}

#[get("/orders/{id}")]
async fn get_order(path: web::Path<String>, req: HttpRequest) -> impl Responder {
    let id = path.into_inner();
    let raw_url = req.uri().to_string();
    let clean_url = sanitize_url(&raw_url);
    let headers = collect_headers(&req);

    let outcome = trace_request(
        "actix-api",
        "GET /orders/{id}",
        "GET",
        &raw_url,
        &headers,
        |cx| {
            let tracer = global::tracer("actix-api");
            let mut child = tracer
                .span_builder("orders.load")
                .with_kind(SpanKind::Internal)
                .with_attributes(vec![
                    KeyValue::new("order.id", id.clone()),
                    KeyValue::new("url.full", clean_url.clone()),
                ])
                .start_with_context(&tracer, cx);
            child.set_status(Status::Ok);
            child.end();
            Ok(id.clone())
        },
    );

    match outcome {
        Ok((order_id, trace_id)) => HttpResponse::Ok().json(json!({
            "orderId": order_id,
            "traceId": trace_id,
            "sanitizedUrl": clean_url,
            "framework": "actix-web"
        })),
        Err(err) => HttpResponse::BadGateway().json(json!({ "error": err })),
    }
}

#[get("/boom")]
async fn boom(req: HttpRequest) -> impl Responder {
    let raw_url = req.uri().to_string();
    let headers = collect_headers(&req);

    let outcome: Result<((), String), String> =
        trace_request("actix-api", "GET /boom", "GET", &raw_url, &headers, |cx| {
            let tracer = global::tracer("actix-api");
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
        Ok(_) => HttpResponse::Ok().json(json!({ "ok": true })),
        Err(err) => HttpResponse::BadGateway().json(json!({ "error": err })),
    }
}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    let provider = init_otlp_json_tracer("actix-api", "actix-web")
        .expect("Failed to initialize OpenTelemetry OTLP/HTTP JSON exporter");

    let server = HttpServer::new(|| App::new().service(health).service(get_order).service(boom))
        .bind(("0.0.0.0", 3081))?
        .run();

    let res = server.await;
    let _ = provider.shutdown();
    res
}
