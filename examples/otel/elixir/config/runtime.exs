import Config

# Official :opentelemetry_exporter sends OTLP/HTTP Protobuf (:http_protobuf) or gRPC (:grpc).
# GhostRequest accepts OTLP/HTTP JSON directly (Protobuf/gRPC return 415).
# Always route Elixir telemetry through the GhostRequest OpenTelemetry Collector (:4318).

config :opentelemetry,
  span_processor: :batch,
  traces_exporter: :otlp,
  text_map_propagators: [:trace_context, :baggage],
  resource: %{
    "service.name" => System.get_env("OTEL_SERVICE_NAME", "phoenix-api"),
    "service.namespace" => System.get_env("OTEL_SERVICE_NAMESPACE", "examples"),
    "service.version" => System.get_env("OTEL_SERVICE_VERSION", "1.0.0"),
    "service.instance.id" => System.get_env("OTEL_SERVICE_INSTANCE_ID", "elixir-local-1"),
    "deployment.environment.name" => System.get_env("OTEL_ENVIRONMENT", Atom.to_string(config_env())),
    "telemetry.sdk.language" => "elixir"
  }

config :opentelemetry_exporter,
  otlp_protocol: :http_protobuf,
  otlp_endpoint: System.get_env("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318")
