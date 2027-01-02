package io.ghostrequest.examples

import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.api.common.{AttributeKey, Attributes}
import io.opentelemetry.api.trace.{Span, SpanKind, StatusCode}
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator
import io.opentelemetry.context.Context
import io.opentelemetry.context.propagation.{ContextPropagators, TextMapGetter}
import io.opentelemetry.sdk.OpenTelemetrySdk
import io.opentelemetry.sdk.resources.Resource
import io.opentelemetry.sdk.trace.SdkTracerProvider
import io.opentelemetry.sdk.trace.export.{SimpleSpanProcessor, SpanExporter}

import java.net.URI
import scala.jdk.CollectionConverters._

object ScalaOtelSupport {
  private val SecretQueryRegex = "(?i)^(token|api_?key|key|password|secret|access_token|auth|sig|signature|code)$"

  def sanitizeUrl(rawUrl: String): String = {
    if (rawUrl == null || rawUrl.isEmpty) return ""
    try {
      val uri = new URI(rawUrl)
      val scheme = Option(uri.getScheme).map(_ + "://").getOrElse("")
      val host = Option(uri.getHost).getOrElse("")
      val port = if (uri.getPort != -1) s":${uri.getPort}" else ""
      val path = Option(uri.getRawPath).getOrElse("")
      val cleanQuery = Option(uri.getRawQuery).map { q =>
        q.split("&").map { pair =>
          val idx = pair.indexOf('=')
          if (idx == -1) pair
          else {
            val k = pair.substring(0, idx)
            if (k.matches(SecretQueryRegex)) s"$k=[REDACTED]" else pair
          }
        }.mkString("&")
      }.filter(_.nonEmpty).map("?" + _).getOrElse("")
      s"$scheme$host$port$path$cleanQuery"
    } catch {
      case _: Exception =>
        rawUrl.replaceAll("(?i)([?&](?:token|api_?key|password|secret|auth)=)[^&#]+", "$1[REDACTED]")
    }
  }

  def buildOpenTelemetry(
      exporter: SpanExporter,
      serviceName: String,
      framework: String,
      environment: String = sys.env.getOrElse("OTEL_ENVIRONMENT", "development")
  ): OpenTelemetrySdk = {
    val resource = Resource.getDefault.merge(
      Resource.create(
        Attributes.builder()
          .put(AttributeKey.stringKey("service.name"), serviceName)
          .put(AttributeKey.stringKey("service.namespace"), sys.env.getOrElse("OTEL_SERVICE_NAMESPACE", "examples"))
          .put(AttributeKey.stringKey("service.version"), sys.env.getOrElse("OTEL_SERVICE_VERSION", "1.0.0"))
          .put(AttributeKey.stringKey("service.instance.id"), sys.env.getOrElse("OTEL_SERVICE_INSTANCE_ID", "scala-local-1"))
          .put(AttributeKey.stringKey("deployment.environment.name"), environment)
          .put(AttributeKey.stringKey("telemetry.sdk.language"), "scala")
          .put(AttributeKey.stringKey("framework"), framework)
          .build()
      )
    )
    val tracerProvider = SdkTracerProvider.builder()
      .setResource(resource)
      .addSpanProcessor(SimpleSpanProcessor.create(exporter))
      .build()
    OpenTelemetrySdk.builder()
      .setTracerProvider(tracerProvider)
      .setPropagators(ContextPropagators.create(W3CTraceContextPropagator.getInstance()))
      .build()
  }

  private val mapGetter: TextMapGetter[Map[String, String]] = new TextMapGetter[Map[String, String]] {
    override def keys(carrier: Map[String, String]): java.lang.Iterable[String] =
      carrier.keys.asJava
    override def get(carrier: Map[String, String], key: String): String =
      carrier.find { case (k, _) => k.equalsIgnoreCase(key) }.map(_._2).orNull
  }

  def traceHttpRequest[T](
      openTelemetry: OpenTelemetry,
      tracerName: String,
      spanName: String,
      method: String,
      rawUrl: String,
      headers: Map[String, String]
  )(work: (Context, Span) => T): (T, String) = {
    val parentCx = openTelemetry.getPropagators.getTextMapPropagator.extract(Context.current(), headers, mapGetter)
    val tracer = openTelemetry.getTracer(tracerName, "1.0.0")
    val cleanUrl = sanitizeUrl(rawUrl)
    val serverSpan = tracer.spanBuilder(spanName)
      .setParent(parentCx)
      .setSpanKind(SpanKind.SERVER)
      .setAttribute("http.request.method", method)
      .setAttribute("url.full", cleanUrl)
      .startSpan()
    val requestCx = parentCx.`with`(serverSpan)
    val scope = requestCx.makeCurrent()
    try {
      val result = work(requestCx, serverSpan)
      serverSpan.setAttribute("http.response.status_code", 200L)
      serverSpan.setStatus(StatusCode.OK)
      (result, serverSpan.getSpanContext.getTraceId)
    } catch {
      case ex: Throwable =>
        serverSpan.recordException(ex)
        serverSpan.setAttribute("http.response.status_code", 502L)
        serverSpan.setStatus(StatusCode.ERROR, Option(ex.getMessage).getOrElse("Request failed"))
        throw ex
    } finally {
      scope.close()
      serverSpan.end()
    }
  }
}
