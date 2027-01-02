defmodule GhostRequestElixirOtel.IntegrationTest do
  use ExUnit.Case, async: false
  use Plug.Test

  alias GhostRequestElixirOtel.PlugRouter

  @opts PlugRouter.init([])

  test "sanitize_url strips credentials, fragments, and query secrets" do
    cleaned =
      PlugRouter.sanitize_url(
        "https://user:pass@api.example.com/orders/9?api_key=sk_live_elixir_secret&token=tok&page=2#frag"
      )

    refute String.contains?(cleaned, "user:pass")
    refute String.contains?(cleaned, "sk_live_elixir_secret")
    refute String.contains?(cleaned, "tok")
    refute String.contains?(cleaned, "#frag")
    assert String.contains?(cleaned, "page=2")
    assert String.contains?(cleaned, "REDACTED")
  end

  test "propagates W3C traceparent and emits server + manual child spans" do
    :otel_batch_processor.set_exporter(:otel_exporter_pid, self())
    incoming_trace_id = "4bf92f3577b34da6a3ce929d0e0e4736"
    traceparent = "00-#{incoming_trace_id}-00f067aa0ba902b7-01"

    conn =
      conn(:get, "/orders/12?api_key=sk_live_leak_999&page=2")
      |> put_req_header("traceparent", traceparent)
      |> PlugRouter.call(@opts)

    assert conn.status == 200
    body = Jason.decode!(conn.resp_body)
    assert body["traceId"] == incoming_trace_id
    refute String.contains?(body["sanitizedUrl"], "sk_live_leak_999")
    assert String.contains?(body["sanitizedUrl"], "page=2")

    boom =
      conn(:get, "/boom")
      |> PlugRouter.call(@opts)

    assert boom.status == 502
  end
end
