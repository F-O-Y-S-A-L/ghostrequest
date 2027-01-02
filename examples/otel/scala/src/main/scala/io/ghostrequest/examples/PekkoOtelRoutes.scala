package io.ghostrequest.examples

import io.opentelemetry.api.OpenTelemetry
import io.opentelemetry.api.trace.{SpanKind, StatusCode}
import org.apache.pekko.http.scaladsl.model.{ContentTypes, HttpEntity, StatusCodes}
import org.apache.pekko.http.scaladsl.server.Directives._
import org.apache.pekko.http.scaladsl.server.Route

object PekkoOtelRoutes {
  def build(openTelemetry: OpenTelemetry): Route = {
    val tracer = openTelemetry.getTracer("pekko-http-api", "1.0.0")

    concat(
      path("health") {
        get {
          complete(HttpEntity(ContentTypes.`application/json`, """{"status":"ok","framework":"pekko-http"}"""))
        }
      },
      path("orders" / Segment) { orderId =>
        get {
          extractRequest { req =>
            val headers = req.headers.map(h => h.name() -> h.value()).toMap
            val rawUrl = req.uri.toString()
            val cleanUrl = ScalaOtelSupport.sanitizeUrl(rawUrl)

            val (_, traceId) = ScalaOtelSupport.traceHttpRequest(
              openTelemetry,
              "pekko-http-api",
              "GET /orders/{id}",
              req.method.value,
              rawUrl,
              headers
            ) { (cx, _) =>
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

            complete(
              HttpEntity(
                ContentTypes.`application/json`,
                s"""{"orderId":"$orderId","traceId":"$traceId","sanitizedUrl":"$cleanUrl","framework":"pekko-http"}"""
              )
            )
          }
        }
      },
      path("boom") {
        get {
          extractRequest { req =>
            val headers = req.headers.map(h => h.name() -> h.value()).toMap
            try {
              ScalaOtelSupport.traceHttpRequest(
                openTelemetry,
                "pekko-http-api",
                "GET /boom",
                "GET",
                req.uri.toString(),
                headers
              ) { (_, _) =>
                throw new RuntimeException("Payment gateway timeout")
              }
              complete(StatusCodes.OK, "ok")
            } catch {
              case ex: RuntimeException =>
                complete(
                  StatusCodes.BadGateway,
                  HttpEntity(ContentTypes.`application/json`, s"""{"error":"${ex.getMessage}"}""")
                )
            }
          }
        }
      }
    )
  }
}
