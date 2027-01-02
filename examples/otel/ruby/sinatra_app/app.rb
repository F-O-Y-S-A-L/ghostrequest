# frozen_string_literal: true

require 'json'
require 'securerandom'
require 'socket'
require 'uri'
require 'sinatra/base'
require 'opentelemetry/sdk'
require 'opentelemetry/exporter/otlp'
require 'opentelemetry/instrumentation/rack'
require 'opentelemetry/instrumentation/sinatra'
require 'opentelemetry/instrumentation/net_http'

module GhostRequestRubyExample
  SECRET_QUERY_KEY = /\A(token|api_?key|key|password|secret|access_token|auth|sig|signature|code)\z/i

  def self.sanitize_url(raw_url)
    return '' if raw_url.nil? || raw_url.empty?

    uri = URI.parse(raw_url)
    uri.user = nil
    uri.password = nil
    uri.fragment = nil
    if uri.query
      pairs = URI.decode_www_form(uri.query).map do |k, v|
        SECRET_QUERY_KEY.match?(k) ? [k, '[REDACTED]'] : [k, v]
      end
      uri.query = URI.encode_www_form(pairs)
    end
    uri.to_s
  rescue URI::InvalidURIError
    raw_url.gsub(/([?&](?:token|api_?key|password|secret|auth)=)[^&#]+/i, '\1[REDACTED]')
  end

  def self.configure_otel!(exporter: nil, service_name: nil)
    resolved_service = service_name || ENV.fetch('OTEL_SERVICE_NAME', 'sinatra-api')
    OpenTelemetry::SDK.configure do |c|
      c.service_name = resolved_service
      c.resource = OpenTelemetry::SDK::Resources::Resource.create(
        'service.name' => resolved_service,
        'service.namespace' => ENV.fetch('OTEL_SERVICE_NAMESPACE', 'examples'),
        'service.version' => ENV.fetch('OTEL_SERVICE_VERSION', '1.0.0'),
        'service.instance.id' => ENV.fetch('OTEL_SERVICE_INSTANCE_ID', "#{Socket.gethostname}-#{SecureRandom.hex(3)}"),
        'deployment.environment.name' => ENV.fetch('OTEL_ENVIRONMENT', ENV.fetch('RACK_ENV', 'development')),
        'telemetry.sdk.language' => 'ruby',
        'framework' => 'sinatra'
      )
      c.propagators = [OpenTelemetry::Trace::Propagation::TraceContext.text_map_propagator]
      c.use 'OpenTelemetry::Instrumentation::Rack', { record_frontend_span: false }
      c.use 'OpenTelemetry::Instrumentation::Sinatra'
      c.use 'OpenTelemetry::Instrumentation::Net::HTTP'
      if exporter
        c.add_span_processor(OpenTelemetry::SDK::Trace::Export::SimpleSpanProcessor.new(exporter))
      end
    end
  end

  class App < Sinatra::Base
    configure do
      set :show_exceptions, false
      set :raise_errors, false
    end

    TRACER = OpenTelemetry.tracer_provider.tracer('sinatra-api', '1.0.0')

    get '/health' do
      content_type :json
      { status: 'ok', framework: 'sinatra' }.to_json
    end

    get '/orders/:id' do
      content_type :json
      sanitized = GhostRequestRubyExample.sanitize_url(request.url)

      TRACER.in_span(
        'orders.load',
        attributes: {
          'order.id' => params['id'],
          'url.full' => sanitized
        },
        kind: :internal
      ) do |span|
        span.add_event('cache.lookup', attributes: { 'cache.hit' => false })
        {
          orderId: params['id'],
          traceId: span.context.hex_trace_id,
          spanId: span.context.hex_span_id,
          sanitizedUrl: sanitized
        }.to_json
      end
    end

    get '/boom' do
      content_type :json
      begin
        TRACER.in_span('orders.charge', kind: :internal) do |span|
          err = StandardError.new('Payment gateway timeout')
          span.record_exception(err)
          span.status = OpenTelemetry::Trace::Status.error(err.message)
          raise err
        end
      rescue StandardError => e
        status 502
        { error: e.message }.to_json
      end
    end
  end
end

if __FILE__ == $PROGRAM_NAME
  GhostRequestRubyExample.configure_otel!
  GhostRequestRubyExample::App.run!(bind: '0.0.0.0', port: Integer(ENV.fetch('PORT', '4567')))
end
