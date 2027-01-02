package io.ghostrequest.examples

import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.api.trace.SpanKind
import io.opentelemetry.api.trace.StatusCode
import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RestController

@RestController
class SpringOrdersController(private val openTelemetry: OpenTelemetry) {
    private val tracer = openTelemetry.getTracer("spring-kotlin-api", "1.0.0")

    @GetMapping("/health")
    fun health(): Map<String, String> = mapOf("status" to "ok", "framework" to "spring-boot-kotlin")

    @GetMapping("/orders/{id}")
    fun getOrder(@PathVariable id: String, request: HttpServletRequest): Map<String, String> {
        val headers = request.headerNames.toList().associateWith { request.getHeader(it) ?: "" }
        val rawUrl = buildString {
            append(request.requestURI)
            request.queryString?.let { append("?").append(it) }
        }
        val cleanUrl = OtelSupport.sanitizeUrl(rawUrl)

        val (_, traceId) = OtelSupport.traceHttpRequest(
            openTelemetry = openTelemetry,
            tracerName = "spring-kotlin-api",
            spanName = "GET /orders/{id}",
            method = request.method,
            rawUrl = rawUrl,
            headers = headers,
        ) { cx, _ ->
            val child = tracer.spanBuilder("orders.load")
                .setParent(cx)
                .setSpanKind(SpanKind.INTERNAL)
                .setAttribute("order.id", id)
                .setAttribute("url.full", cleanUrl)
                .startSpan()
            child.setStatus(StatusCode.OK)
            child.end()
            id
        }

        return mapOf(
            "orderId" to id,
            "traceId" to traceId,
            "sanitizedUrl" to cleanUrl,
            "framework" to "spring-boot-kotlin",
        )
    }

    @GetMapping("/boom")
    fun boom(request: HttpServletRequest): ResponseEntity<Map<String, String>> {
        val headers = request.headerNames.toList().associateWith { request.getHeader(it) ?: "" }
        return try {
            OtelSupport.traceHttpRequest(
                openTelemetry = openTelemetry,
                tracerName = "spring-kotlin-api",
                spanName = "GET /boom",
                method = "GET",
                rawUrl = request.requestURI,
                headers = headers,
            ) { _, _ ->
                throw RuntimeException("Payment gateway timeout")
            }
            ResponseEntity.ok(mapOf("ok" to "true"))
        } catch (ex: RuntimeException) {
            ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(mapOf("error" to (ex.message ?: "error")))
        }
    }
}
