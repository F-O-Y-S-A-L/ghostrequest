use std::collections::HashMap;
use std::env;

use opentelemetry::global;
use opentelemetry::propagation::{Extractor, TextMapPropagator};
use opentelemetry::trace::{Span, SpanKind, Status, TraceContextExt, Tracer};
use opentelemetry::{Context, KeyValue};
use opentelemetry_otlp::{WithExportConfig, WithHttpConfig};
use opentelemetry_sdk::propagation::TraceContextPropagator;
use opentelemetry_sdk::trace::{SdkTracerProvider, SpanExporter, TracerProviderBuilder};
use opentelemetry_sdk::Resource;

pub struct HeaderMapExtractor<'a>(pub &'a HashMap<String, String>);

impl<'a> Extractor for HeaderMapExtractor<'a> {
    fn get(&self, key: &str) -> Option<&str> {
        self.0
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(key))
            .map(|(_, v)| v.as_str())
    }

    fn keys(&self) -> Vec<&str> {
        self.0.keys().map(|k| k.as_str()).collect()
    }
}

pub fn build_resource(service_name: &str, framework: &str) -> Resource {
    Resource::new(vec![
        KeyValue::new("service.name", service_name.to_string()),
        KeyValue::new(
            "service.namespace",
            env::var("OTEL_SERVICE_NAMESPACE").unwrap_or_else(|_| "examples".to_string()),
        ),
        KeyValue::new(
            "service.version",
            env::var("OTEL_SERVICE_VERSION").unwrap_or_else(|_| "1.0.0".to_string()),
        ),
        KeyValue::new(
            "service.instance.id",
            env::var("OTEL_SERVICE_INSTANCE_ID").unwrap_or_else(|_| "rust-local-1".to_string()),
        ),
        KeyValue::new(
            "deployment.environment.name",
            env::var("OTEL_ENVIRONMENT").unwrap_or_else(|_| "development".to_string()),
        ),
        KeyValue::new("telemetry.sdk.language", "rust"),
        KeyValue::new("framework", framework.to_string()),
    ])
}

/// Scrubs credentials, fragments, and sensitive query parameters before storing URLs on spans.
pub fn sanitize_url(raw: &str) -> String {
    let without_fragment = raw.split('#').next().unwrap_or(raw);
    let (base, query_opt) = match without_fragment.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (without_fragment, None),
    };

    let clean_base = if let Some((scheme, rest)) = base.split_once("://") {
        if let Some((_creds, host_and_path)) = rest.split_once('@') {
            format!("{scheme}://{host_and_path}")
        } else {
            base.to_string()
        }
    } else {
        base.to_string()
    };

    let Some(query) = query_opt else {
        return clean_base;
    };

    let redacted_pairs: Vec<String> = query
        .split('&')
        .map(|pair| {
            let Some((k, v)) = pair.split_once('=') else {
                return pair.to_string();
            };
            let lower = k.to_ascii_lowercase();
            let is_secret = matches!(
                lower.as_str(),
                "token"
                    | "api_key"
                    | "apikey"
                    | "key"
                    | "password"
                    | "secret"
                    | "access_token"
                    | "auth"
                    | "sig"
                    | "signature"
                    | "code"
            );
            if is_secret {
                format!("{k}=[REDACTED]")
            } else {
                format!("{k}={v}")
            }
        })
        .collect();

    format!("{clean_base}?{}", redacted_pairs.join("&"))
}

pub fn init_otlp_json_tracer(
    service_name: &str,
    framework: &str,
) -> Result<SdkTracerProvider, Box<dyn std::error::Error + Send + Sync>> {
    global::set_text_map_propagator(TraceContextPropagator::new());

    let endpoint = env::var("GHOST_REQUEST_OTLP_ENDPOINT")
        .or_else(|_| env::var("OTEL_EXPORTER_OTLP_ENDPOINT"))
        .unwrap_or_else(|_| "http://localhost:4318".to_string());
    let traces_url = if endpoint.ends_with("/v1/traces") {
        endpoint
    } else {
        format!("{}/v1/traces", endpoint.trim_end_matches('/'))
    };

    let mut headers = HashMap::new();
    if let Ok(api_key) = env::var("GHOST_REQUEST_API_KEY") {
        if !api_key.is_empty() {
            headers.insert("x-api-key".to_string(), api_key);
        }
    }

    let exporter = opentelemetry_otlp::SpanExporter::builder()
        .with_http()
        .with_endpoint(traces_url)
        .with_headers(headers)
        .build()?;

    let provider = opentelemetry_sdk::trace::TracerProvider::builder()
        .with_batch_exporter(exporter, opentelemetry_sdk::runtime::Tokio)
        .with_resource(build_resource(service_name, framework))
        .build();

    global::set_tracer_provider(provider.clone());
    Ok(provider)
}

pub fn build_simple_provider<E: SpanExporter + 'static>(
    exporter: E,
    service_name: &str,
    framework: &str,
) -> SdkTracerProvider {
    global::set_text_map_propagator(TraceContextPropagator::new());
    let provider: SdkTracerProvider = TracerProviderBuilder::default()
        .with_simple_exporter(exporter)
        .with_resource(build_resource(service_name, framework))
        .build();
    global::set_tracer_provider(provider.clone());
    provider
}

pub fn extract_w3c_context(headers: &HashMap<String, String>) -> Context {
    TraceContextPropagator::new().extract(&HeaderMapExtractor(headers))
}

pub fn trace_request<T>(
    tracer_name: &'static str,
    span_name: &str,
    method: &str,
    raw_url: &str,
    headers: &HashMap<String, String>,
    work: impl FnOnce(&Context) -> Result<T, String>,
) -> Result<(T, String), String> {
    let parent_cx = extract_w3c_context(headers);
    let tracer = global::tracer(tracer_name);
    let mut server_span = tracer
        .span_builder(span_name.to_string())
        .with_kind(SpanKind::Server)
        .with_attributes(vec![
            KeyValue::new("http.request.method", method.to_string()),
            KeyValue::new("url.full", sanitize_url(raw_url)),
        ])
        .start_with_context(&tracer, &parent_cx);

    let trace_id = server_span.span_context().trace_id().to_string();
    let request_cx = parent_cx.with_span(server_span);

    let result = work(&request_cx);
    let span_ref = request_cx.span();
    match &result {
        Ok(_) => {
            span_ref.set_attribute(KeyValue::new("http.response.status_code", 200_i64));
            span_ref.set_status(Status::Ok);
        }
        Err(msg) => {
            span_ref.set_attribute(KeyValue::new("http.response.status_code", 502_i64));
            span_ref.add_event(
                "exception",
                vec![KeyValue::new("exception.message", msg.clone())],
            );
            span_ref.set_status(Status::error(msg.clone()));
        }
    }
    span_ref.end();

    result.map(|val| (val, trace_id))
}
