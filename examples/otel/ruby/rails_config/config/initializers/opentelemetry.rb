# frozen_string_literal: true

# Copy to: config/initializers/opentelemetry.rb in your Rails application.
#
# Gemfile additions:
#   gem 'opentelemetry-sdk'
#   gem 'opentelemetry-exporter-otlp'
#   gem 'opentelemetry-instrumentation-all'
#
# Transport note:
#   The official Ruby `opentelemetry-exporter-otlp` gem exports OTLP/HTTP Protobuf.
#   Point OTEL_EXPORTER_OTLP_ENDPOINT at the GhostRequest OpenTelemetry Collector
#   (e.g. http://localhost:4318), which translates to OTLP/HTTP JSON and adds x-api-key.

require 'opentelemetry/sdk'
require 'opentelemetry/exporter/otlp'
require 'opentelemetry/instrumentation/all'
require 'opentelemetry/semantic_conventions'
require 'securerandom'
require 'uri'

module GhostRequestOtel
  SECRET_QUERY_KEYS = /\A(token|api_?key|key|password|secret|access_token|auth|sig|signature|code)\z/i

  def self.sanitize_url(raw_url)
    return '' if raw_url.nil? || raw_url.empty?

    uri = URI.parse(raw_url)
    uri.user = nil
    uri.password = nil
    uri.fragment = nil
    if uri.query
      pairs = URI.decode_www_form(uri.query).map do |k, v|
        SECRET_QUERY_KEYS.match?(k) ? [k, '[REDACTED]'] : [k, v]
      end
      uri.query = URI.encode_www_form(pairs)
    end
    uri.to_s
  rescue URI::InvalidURIError
    raw_url.gsub(/([?&](?:token|api_?key|password|secret|auth)=)[^&#]+/i, '\1[REDACTED]')
  end
end

OpenTelemetry::SDK.configure do |c|
  c.service_name = ENV.fetch('OTEL_SERVICE_NAME', 'rails-api')
  c.resource = OpenTelemetry::SDK::Resources::Resource.create(
    'service.name' => ENV.fetch('OTEL_SERVICE_NAME', 'rails-api'),
    'service.namespace' => ENV.fetch('OTEL_SERVICE_NAMESPACE', 'core'),
    'service.version' => ENV.fetch('OTEL_SERVICE_VERSION', '1.0.0'),
    'service.instance.id' => ENV.fetch('OTEL_SERVICE_INSTANCE_ID', "#{Socket.gethostname}-#{SecureRandom.hex(4)}"),
    'deployment.environment.name' => ENV.fetch('OTEL_ENVIRONMENT', ENV.fetch('RAILS_ENV', 'production')),
    'telemetry.sdk.language' => 'ruby',
    'framework' => 'rails'
  )

  # Official W3C Trace Context propagation (extracts & injects `traceparent` / `tracestate`)
  c.propagators = [
    OpenTelemetry::Trace::Propagation::TraceContext.text_map_propagator,
    OpenTelemetry::Baggage::Propagation.text_map_propagator
  ]

  # Official auto-instrumentation for Rails, ActionPack, ActiveRecord, Rack, Net::HTTP, etc.
  c.use_all({
    'OpenTelemetry::Instrumentation::Rack' => {
      record_frontend_span: false,
      untraced_endpoints: ['/health', '/up']
    }
  })
end

# Manual span & error recording example inside a Rails controller:
#
#   tracer = OpenTelemetry.tracer_provider.tracer('rails-api', '1.0.0')
#   tracer.in_span('checkout.charge', attributes: { 'order.id' => order.id }) do |span|
#     PaymentGateway.charge!(order)
#   rescue => e
#     span.record_exception(e)
#     span.status = OpenTelemetry::Trace::Status.error(e.message)
#     raise
#   end
