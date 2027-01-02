package io.ghostrequest.examples

import io.opentelemetry.api.trace.{SpanKind, StatusCode}
import io.opentelemetry.sdk.testing.exporter.InMemorySpanExporter
import org.scalatest.funsuite.AnyFunSuite

class ScalaOtelIntegrationSpec extends AnyFunSuite {
  test("propagates W3C traceparent, creates manual child span, redacts secrets, and records errors") {
    val exporter = InMemorySpanExporter.create()
    val otel = ScalaOtelSupport.buildOpenTelemetry(exporter, "scala-ci-test", "pekko-http")
    val tracer = otel.getTracer("scala-ci-test", "1.0.0")

    val incomingTraceId = "4bf92f3577b34da6a3ce929d0e0e4736"
    val headers = Map("traceparent" -> s"00-$incomingTraceId-00f067aa0ba902b7-01")

    val (result, returnedTraceId) = ScalaOtelSupport.traceHttpRequest(
      otel,
      "scala-ci-test",
      "GET /orders/{id}",
      "GET",
      "/orders/55?api_key=sk_live_scala_secret&page=5",
      headers
    ) { (cx, _) =>
      val child = tracer.spanBuilder("orders.load")
        .setParent(cx)
        .setSpanKind(SpanKind.INTERNAL)
        .setAttribute("order.id", "55")
        .startSpan()
      child.setStatus(StatusCode.OK)
      child.end()
      "ok"
    }

    assert(result == "ok")
    assert(returnedTraceId == incomingTraceId)

    intercept[RuntimeException] {
      ScalaOtelSupport.traceHttpRequest(
        otel,
        "scala-ci-test",
        "GET /boom",
        "GET",
        "/boom",
        headers
      ) { (_, _) =>
        throw new RuntimeException("Payment gateway timeout")
      }
    }

    val spans = exporter.getFinishedSpanItems
    assert(spans.size() == 3)
    val serverSpan = spans.stream().filter(_.getName == "GET /orders/{id}").findFirst().orElseThrow()
    assert(serverSpan.getTraceId == incomingTraceId)
    assert(serverSpan.getKind == SpanKind.SERVER)
    assert(!serverSpan.getAttributes.toString.contains("sk_live_scala_secret"))

    val boomSpan = spans.stream().filter(_.getName == "GET /boom").findFirst().orElseThrow()
    assert(boomSpan.getStatus.getStatusCode == StatusCode.ERROR)
    assert(boomSpan.getEvents.stream().anyMatch(_.getName == "exception"))
  }
}
