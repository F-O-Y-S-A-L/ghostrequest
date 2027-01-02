package io.ghostrequest.examples

import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.call
import io.ktor.server.request.httpMethod
import io.ktor.server.request.uri
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.api.trace.SpanKind
import io.opentelemetry.api.trace.StatusCode

fun Application.configureGhostRequestKtor(openTelemetry: OpenTelemetry) {
    val tracer = openTelemetry.getTracer("ktor-api", "1.0.0")

    routing {
        get("/health") {
            call.respondText("""{"status":"ok","framework":"ktor"}""", ContentType.Application.Json)
        }

        get("/orders/{id}") {
            val orderId = call.parameters["id"] ?: "unknown"
            val headers = call.request.headers.entries().associate { it.key to (it.value.firstOrNull() ?: "") }
            val rawUrl = call.request.uri
            val cleanUrl = OtelSupport.sanitizeUrl(rawUrl)

            val (_, traceId) = OtelSupport.traceHttpRequest(
                openTelemetry = openTelemetry,
                tracerName = "ktor-api",
                spanName = "GET /orders/{id}",
                method = call.request.httpMethod.value,
                rawUrl = rawUrl,
                headers = headers,
            ) { cx, _ ->
                val child = tracer.spanBuilder("orders.load")
                    .setParent(cx)
                    .setSpanKind(SpanKind.INTERNAL)
                    .setAttribute("order.id", orderId)
                    .setAttribute("url.full", cleanUrl)
                    .startSpan()
                child.setStatus(StatusCode.OK)
                child.end()
                orderId
            }

            call.respondText(
                """{"orderId":"$orderId","traceId":"$traceId","sanitizedUrl":"$cleanUrl","framework":"ktor"}""",
                ContentType.Application.Json,
            )
        }

        get("/boom") {
            val headers = call.request.headers.entries().associate { it.key to (it.value.firstOrNull() ?: "") }
            try {
                OtelSupport.traceHttpRequest(
                    openTelemetry = openTelemetry,
                    tracerName = "ktor-api",
                    spanName = "GET /boom",
                    method = "GET",
                    rawUrl = call.request.uri,
                    headers = headers,
                ) { _, _ ->
                    throw RuntimeException("Payment gateway timeout")
                }
            } catch (ex: RuntimeException) {
                call.respondText(
                    """{"error":"${ex.message}"}""",
                    ContentType.Application.Json,
                    HttpStatusCode.BadGateway,
                )
            }
        }
    }
}
