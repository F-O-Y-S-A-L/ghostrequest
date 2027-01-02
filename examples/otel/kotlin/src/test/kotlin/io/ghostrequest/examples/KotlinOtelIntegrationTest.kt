package io.ghostrequest.examples

import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import io.opentelemetry.api.trace.SpanKind
import io.opentelemetry.api.trace.StatusCode
import io.opentelemetry.sdk.testing.exporter.InMemorySpanExporter
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class KotlinOtelIntegrationTest {
    @Test
    fun `ktor propagates W3C traceparent, creates manual span, redacts secrets, and records errors`() = testApplication {
        val exporter = InMemorySpanExporter.create()
        val otel = OtelSupport.buildOpenTelemetry(exporter, "ktor-ci-test", "ktor")

        application {
            configureGhostRequestKtor(otel)
        }

        val incomingTraceId = "4bf92f3577b34da6a3ce929d0e0e4736"
        val res = client.get("/orders/99?api_key=sk_live_kotlin_secret&page=4") {
            header("traceparent", "00-$incomingTraceId-00f067aa0ba902b7-01")
        }
        assertEquals(HttpStatusCode.OK, res.status)
        val body = res.bodyAsText()
        assertTrue(body.contains(incomingTraceId))
        assertFalse(body.contains("sk_live_kotlin_secret"))
        assertTrue(body.contains("page=4"))

        val errRes = client.get("/boom")
        assertEquals(HttpStatusCode.BadGateway, errRes.status)

        val spans = exporter.finishedSpanItems
        val serverSpan = spans.firstOrNull { it.name == "GET /orders/{id}" }
        assertNotNull(serverSpan)
        assertEquals(incomingTraceId, serverSpan!!.traceId)
        assertEquals(SpanKind.SERVER, serverSpan.kind)
        assertFalse(serverSpan.attributes.toString().contains("sk_live_kotlin_secret"))

        val childSpan = spans.firstOrNull { it.name == "orders.load" }
        assertNotNull(childSpan)
        assertEquals(incomingTraceId, childSpan!!.traceId)
        assertEquals(SpanKind.INTERNAL, childSpan.kind)

        val boomSpan = spans.firstOrNull { it.name == "GET /boom" }
        assertNotNull(boomSpan)
        assertEquals(StatusCode.ERROR, boomSpan!!.status.statusCode)
        assertTrue(boomSpan.events.any { it.name == "exception" })
    }
}
