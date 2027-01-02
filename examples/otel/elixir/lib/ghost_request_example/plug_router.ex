defmodule GhostRequestElixirOtel.PlugRouter do
  use Plug.Router
  require OpenTelemetry.Tracer, as: Tracer

  @secret_query_keys ~w(token api_key apikey key password secret access_token auth sig signature code)

  plug :match
  plug :dispatch

  @doc "Scrubs credentials, fragments, and sensitive query parameters before recording URLs."
  def sanitize_url(raw_url) when is_binary(raw_url) do
    uri = URI.parse(raw_url)
    clean_query =
      case uri.query do
        nil ->
          nil

        q ->
          URI.decode_query(q)
          |> Enum.map(fn {k, v} ->
            if String.downcase(k) in @secret_query_keys, do: {k, "[REDACTED]"}, else: {k, v}
          end)
          |> URI.encode_query()
      end

    %URI{uri | userinfo: nil, fragment: nil, query: clean_query}
    |> URI.to_string()
  end

  defp extract_traceparent(conn) do
    :otel_propagator_text_map.extract(conn.req_headers)
  end

  get "/health" do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(200, Jason.encode!(%{status: "ok", framework: "plug"}))
  end

  get "/orders/:id" do
    extract_traceparent(conn)
    raw_url = "#{conn.request_path}#{if conn.query_string != "", do: "?" <> conn.query_string, else: ""}"
    clean_url = sanitize_url(raw_url)

    Tracer.with_span "GET /orders/:id", %{
      kind: :server,
      attributes: %{
        "http.request.method" => conn.method,
        "url.full" => clean_url,
        "framework" => "plug"
      }
    } do
      trace_id =
        Tracer.current_span_ctx()
        |> OpenTelemetry.Span.hex_trace_id()

      Tracer.with_span "orders.load", %{
        kind: :internal,
        attributes: %{"order.id" => id, "url.full" => clean_url}
      } do
        Tracer.add_event("cache.lookup", %{"cache.hit" => false})
        Tracer.set_status(:ok, "")
      end

      Tracer.set_attribute("http.response.status_code", 200)
      Tracer.set_status(:ok, "")

      conn
      |> put_resp_content_type("application/json")
      |> send_resp(
        200,
        Jason.encode!(%{
          orderId: id,
          traceId: trace_id,
          sanitizedUrl: clean_url,
          framework: "plug"
        })
      )
    end
  end

  get "/boom" do
    extract_traceparent(conn)

    Tracer.with_span "GET /boom", %{kind: :server, attributes: %{"http.request.method" => "GET"}} do
      err = RuntimeError.exception("Payment gateway timeout")
      Tracer.record_exception(err)
      Tracer.set_attribute("http.response.status_code", 502)
      Tracer.set_status(:error, Exception.message(err))

      conn
      |> put_resp_content_type("application/json")
      |> send_resp(502, Jason.encode!(%{error: Exception.message(err)}))
    end
  end

  match _ do
    send_resp(conn, 404, "not found")
  end
end
