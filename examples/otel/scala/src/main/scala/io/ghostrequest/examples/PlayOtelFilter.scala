package io.ghostrequest.examples

import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.api.trace.{SpanKind, StatusCode}
import play.api.mvc.{Filter, RequestHeader, Result}

import scala.concurrent.{ExecutionContext, Future}

/**
 * Play Framework HTTP tracing filter.
 * Register in your Play `Filters` class alongside the official `opentelemetry-javaagent`
 * or an explicit `OpenTelemetrySdk` instance exporting via the GhostRequest Collector.
 */
class PlayOtelFilter(openTelemetry: OpenTelemetry)(implicit ec: ExecutionContext) {
  private val tracer = openTelemetry.getTracer("play-api", "1.0.0")

  def trace(req: RequestHeader)(next: => Future[Result]): Future[Result] = {
    val headers = req.headers.headers.toMap
    val cleanUrl = ScalaOtelSupport.sanitizeUrl(req.uri)

    val (futureResult, _) = ScalaOtelSupport.traceHttpRequest(
      openTelemetry,
      "play-api",
      s"${req.method} ${req.path}",
      req.method,
      req.uri,
      headers
    ) { (cx, _) =>
      val child = tracer.spanBuilder("play.handler")
        .setParent(cx)
        .setSpanKind(SpanKind.INTERNAL)
        .setAttribute("url.full", cleanUrl)
        .startSpan()
      next.andThen { case _ =>
        child.setStatus(StatusCode.OK)
        child.end()
      }
    }
    futureResult
  }
}
