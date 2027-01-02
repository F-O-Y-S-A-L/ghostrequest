name := "ghostrequest-scala-otel-example"
version := "0.1.0"
scalaVersion := "2.13.15"

val otelVersion = "1.43.0"
val pekkoVersion = "1.1.2"
val pekkoHttpVersion = "1.1.0"
val playVersion = "3.0.5"

libraryDependencies ++= Seq(
  "io.opentelemetry" % "opentelemetry-api" % otelVersion,
  "io.opentelemetry" % "opentelemetry-sdk" % otelVersion,
  "io.opentelemetry" % "opentelemetry-exporter-otlp" % otelVersion,
  "org.apache.pekko" %% "pekko-actor-typed" % pekkoVersion,
  "org.apache.pekko" %% "pekko-stream" % pekkoVersion,
  "org.apache.pekko" %% "pekko-http" % pekkoHttpVersion,
  "org.playframework" %% "play" % playVersion,
  "io.opentelemetry" % "opentelemetry-sdk-testing" % otelVersion % Test,
  "org.scalatest" %% "scalatest" % "3.2.19" % Test
)
