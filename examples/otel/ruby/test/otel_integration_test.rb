# frozen_string_literal: true

require 'minitest/autorun'
require 'rack/test'
require 'json'
require 'net/http'
require 'uri'
require 'opentelemetry/sdk'
require 'opentelemetry/exporter/otlp'

EXPORTER = OpenTelemetry::SDK::Trace::Export::InMemorySpanExporter.new
require_relative '../sinatra_app/app'

GhostRequestRubyExample.configure_otel!(exporter: EXPORTER, service_name: 'sinatra-ci-test')

class RubyOtelIntegrationTest < Minitest::Test
  include Rack::Test::Methods

  def app
    GhostRequestRubyExample::App
  end

  def setup
    EXPORTER.reset
  end

  def test_propagates_w3c_traceparent_creates_auto_and_manual_spans_and_redacts_secrets
    incoming_trace_id = '4bf92f3577b34da6a3ce929d0e0e4736'
    incoming_parent_id = '00f067aa0ba902b7'
    traceparent = "00-#{incoming_trace_id}-#{incoming_parent_id}-01"

    header 'traceparent', traceparent
    get '/orders/42?api_key=sk_live_secret_ruby_123&token=tok_leak&page=2'
    assert_equal 200, last_response.status

    body = JSON.parse(last_response.body)
    assert_equal incoming_trace_id, body['traceId']
    refute_includes body['sanitizedUrl'], 'sk_live_secret_ruby_123'
    refute_includes body['sanitizedUrl'], 'tok_leak'
    assert_includes body['sanitizedUrl'], 'page=2'

    spans = EXPORTER.finished_spans
    assert_operator spans.length, :>=, 2, 'Expected automatic HTTP span and manual child span'

    child = spans.find { |s| s.name == 'orders.load' }
    refute_nil child, 'Expected manual orders.load span'
    assert_equal incoming_trace_id, child.hex_trace_id
    assert_equal :internal, child.kind
    refute_includes child.attributes.to_json, 'sk_live_secret_ruby_123'
    assert_equal 'ruby', child.resource.attribute_enumerator.to_h['telemetry.sdk.language']
    assert_equal 'sinatra', child.resource.attribute_enumerator.to_h['framework']
    refute_nil child.resource.attribute_enumerator.to_h['deployment.environment.name']

    # Optional live export to GhostRequest when CI env vars are provided
    export_if_configured!(spans)
  end

  def test_records_exception_and_error_status
    get '/boom'
    assert_equal 502, last_response.status

    charge_span = EXPORTER.finished_spans.find { |s| s.name == 'orders.charge' }
    refute_nil charge_span
    assert_equal OpenTelemetry::Trace::Status::ERROR, charge_span.status.code
    assert_includes charge_span.status.description, 'Payment gateway timeout'
    assert(charge_span.events&.any? { |e| e.name == 'exception' })
  end

  private

  def export_if_configured!(spans)
    endpoint = ENV['GHOST_REQUEST_OTLP_ENDPOINT']
    api_key = ENV['GHOST_REQUEST_API_KEY']
    return if endpoint.nil? || endpoint.empty? || api_key.nil? || api_key.empty?

    payload = {
      resourceSpans: [
        {
          resource: {
            attributes: spans.first.resource.attribute_enumerator.map do |k, v|
              { key: k, value: { stringValue: v.to_s } }
            end
          },
          scopeSpans: [
            {
              scope: { name: 'ghost-request-ruby-ci' },
              spans: spans.map do |s|
                {
                  traceId: s.hex_trace_id,
                  spanId: s.hex_span_id,
                  parentSpanId: s.hex_parent_span_id,
                  name: s.name,
                  kind: 2,
                  startTimeUnixNano: s.start_timestamp.to_s,
                  endTimeUnixNano: s.end_timestamp.to_s,
                  status: { code: s.status.code == OpenTelemetry::Trace::Status::ERROR ? 2 : 1, message: s.status.description.to_s }
                }
              end
            }
          ]
        }
      ]
    }
    uri = URI.parse("#{endpoint.chomp('/')}/v1/traces")
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = (uri.scheme == 'https')
    req = Net::HTTP::Post.new(uri.request_uri)
    req['Content-Type'] = 'application/json'
    req['x-api-key'] = api_key
    req.body = payload.to_json
    res = http.request(req)
    assert_includes [200, 202], res.code.to_i
  end
end
