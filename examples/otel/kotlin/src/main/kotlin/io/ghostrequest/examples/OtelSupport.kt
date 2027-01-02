package io.ghostrequest.examples

import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.api.common.AttributeKey
import io.opentelemetry.api.common.Attributes
import io.opentelemetry.api.trace.Span
import io.opentelemetry.api.trace.SpanKind
import io.opentelemetry.api.trace.StatusCode
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator
import io.opentelemetry.context.Context
import io.opentelemetry.context.propagation.ContextPropagators
import io.opentelemetry.context.propagation.TextMapGetter
import io.opentelemetry.sdk.OpenTelemetrySdk
import io.opentelemetry.sdk.resources.Resource
import io.opentelemetry.sdk.trace.SdkTracerProvider
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor
import io.opentelemetry.sdk.trace.export.SpanExporter
import java.net.URI

object OtelSupport {
    private val SECRET_QUERY_KEYS = Regex("^(token|api_?key|key|password|secret|access_token|auth|sig|signature|code)$", RegexOption.IGNORE_CASE)

    fun sanitizeUrl(rawUrl: String): String {
        if (rawUrl.isBlank()) return ""
        return try {
            val uri = URI(rawUrl)
            val scheme = uri.scheme?.let { "$it://" } ?: ""
            val host = uri.host ?: ""
            val port = if (uri.port != -1) ":${uri.port}" else ""
            val path = uri.rawPath ?: ""
            val cleanQuery = uri.rawQuery?.split("&")?.joinToString("&") { pair ->
                val idx = pair.indexOf('=')
                if (idx == -1) pair
                else {
                    val key = pair.substring(0, idx)
                    if (SECRET_QUERY_KEYS.matches(key)) "$key=[REDACTED]" else pair
                }
            }
            val queryPart = if (!cleanQuery.isNullOrEmpty()) "?$cleanQuery" else ""
            "$scheme$host$port$path$queryPart"
        } catch (_: Exception) {
            rawUrl.replace(Regex("([?&](?:token|api_?key|password|secret|auth)=)[^&#]+", RegexOption.IGNORE_CASE), "$1[REDACTED]")
        }
    }

    fun buildOpenTelemetry(
        exporter: SpanExporter,
        serviceName: String,
        framework: String,
        environment: String = System.getenv("OTEL_ENVIRONMENT") ?: "development",
    ): OpenTelemetrySdk {
        val resource = Resource.getDefault().merge(
            Resource.create(
                Attributes.builder()
                    .put(AttributeKey.stringKey("service.name"), serviceName)
                    .put(AttributeKey.stringKey("service.namespace"), System.getenv("OTEL_SERVICE_NAMESPACE") ?: "examples")
                    .put(AttributeKey.stringKey("service.version"), System.getenv("OTEL_SERVICE_VERSION") ?: "1.0.0")
                    .put(AttributeKey.stringKey("service.instance.id"), System.getenv("OTEL_SERVICE_INSTANCE_ID") ?: "kotlin-local-1")
                    .put(AttributeKey.stringKey("deployment.environment.name"), environment)
                    .put(AttributeKey.stringKey("telemetry.sdk.language"), "kotlin")
                    .put(AttributeKey.stringKey("framework"), framework)
                    .build(),
            ),
        )
        val tracerProvider = SdkTracerProvider.builder()
            .setResource(resource)
            .addSpanProcessor(SimpleSpanProcessor.create(exporter))
            .build()
        return OpenTelemetrySdk.builder()
            .setTracerProvider(tracerProvider)
            .setPropagators(ContextPropagators.create(W3CTraceContextPropagator.getInstance()))
            .build()
    }

    private val mapGetter = object : TextMapGetter<Map<String, String>> {
        override fun keys(carrier: Map<String, String>): Iterable<String> = carrier.keys
        override fun get(carrier: Map<String, String>?, key: String): String? =
            carrier?.entries?.firstOrNull { it.key.equals(key, ignoreCase = true) }?.value
    }

    fun <T> traceHttpRequest(
        openTelemetry: OpenTelemetry,
        tracerName: String,
        spanName: String,
        method: String,
        rawUrl: String,
        headers: Map<String, String>,
        block: (Context, Span) -> T,
    ): Pair<T, String> {
        val parentCx = openTelemetry.propagators.textMapPropagator.extract(Context.current(), headers, mapGetter)
        val tracer = openTelemetry.getTracer(tracerName, "1.0.0")
        val cleanUrl = sanitizeUrl(rawUrl)
        val serverSpan = tracer.spanBuilder(spanName)
            .setParent(parentCx)
            .setSpanKind(SpanKind.SERVER)
            .setAttribute("http.request.method", method)
            .setAttribute("url.full", cleanUrl)
            .startSpan()
        val requestCx = parentCx.with(serverSpan)
        return try {
            val result = requestCx.makeCurrent().use {
                block(requestCx, serverSpan)
            }
            serverSpan.setAttribute("http.response.status_code", 200L)
            serverSpan.setStatus(StatusCode.OK)
            result to serverSpan.spanContext.traceId
        } catch (ex: Throwable) {
            serverSpan.recordException(ex)
            serverSpan.setAttribute("http.response.status_code", 502L)
            serverSpan.setStatus(StatusCode.ERROR, ex.message ?: "Request failed")
            throw ex
        } finally {
            serverSpan.end()
        }
    }
}
