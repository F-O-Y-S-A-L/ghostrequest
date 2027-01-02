# Java SDK (`io.ghostrequest:ghost-request-sdk`)

**Version**: `0.1.0-beta.1` · **Java**: `17+` · **Runtime dependencies**: zero · **Status**: Source prepared; **not compiled or executed locally** (JDK/Maven/Gradle are not installed in the AI Studio container; CI job `sdk-java` is configured in `.github/workflows/ci.yml`).

> **Publication note**: `packages/sdk-java/pom.xml` currently contains placeholder comments for `<url>`, `<developers>`, and `<scm>` metadata required by Maven Central prior to publishing.

---

## 1. Overview

Zero-runtime-dependency Java 17+ SDK exporting **OTLP/HTTP JSON** spans directly to `POST /api/v1/otel/v1/traces` using `java.net.http.HttpClient`, with W3C `traceparent` parsing, URL sanitization, secret redaction, batching, retries, and `AutoCloseable` graceful shutdown.

## 2. Requirements

- JDK `17+`
- Zero third-party runtime dependencies

## 3. Installation

### Maven (`pom.xml`, once published to Maven Central)

```xml
<dependency>
  <groupId>io.ghostrequest</groupId>
  <artifactId>ghost-request-sdk</artifactId>
  <version>0.1.0-beta.1</version>
</dependency>
```

### Gradle Kotlin DSL (`build.gradle.kts`)

```kotlin
dependencies {
    implementation("io.ghostrequest:ghost-request-sdk:0.1.0-beta.1")
}
```

### Gradle Groovy (`build.gradle`)

```groovy
dependencies {
    implementation 'io.ghostrequest:ghost-request-sdk:0.1.0-beta.1'
}
```

### Local build install (beta)

```bash
mvn -f packages/sdk-java/pom.xml -B install
```

## 4. Environment Configuration

```bash
GHOST_REQUEST_API_KEY=gr_YOUR_PREFIX_YOUR_SECRET
GHOST_REQUEST_ENDPOINT=https://ghostrequest-backend.vercel.app
GHOST_REQUEST_SERVICE_NAME=billing-service
GHOST_REQUEST_SERVICE_NAMESPACE=finance
GHOST_REQUEST_SERVICE_VERSION=1.0.0
GHOST_REQUEST_SERVICE_INSTANCE_ID=pod-1
GHOST_REQUEST_ENVIRONMENT=production
GHOST_REQUEST_SAMPLE_RATE=1.0
```

Also recognizes `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_SERVICE_NAME` as fallbacks.

## 5. Initialization

```java
import io.ghostrequest.GhostRequestClient;

var config = GhostRequestClient.Config.fromEnv();
var client = new GhostRequestClient(config);
```

`GhostRequestClient` implements `AutoCloseable` — prefer `try (var client = ...)` in short-lived jobs or register a shutdown hook in web apps.

## 6. Automatic vs. Manual Instrumentation

| Capability | Mode | API / Alternative |
| --- | --- | --- |
| Manual span export | Direct API | `client.recordSpan(...)` |
| W3C `traceparent` parsing | Helper | `GhostRequestClient.parseTraceparent(header)` |
| URL sanitization & secret scrubbing | Helpers | `GhostRequestClient.sanitizeUrl(url)`, `redactString(val)` |
| Spring Boot / Quarkus / Micronaut auto-instrumentation | Official OTel Agent | `opentelemetry-javaagent` → Collector (or OTLP/HTTP JSON) |

## 7. Quickstart Example

File: `Quickstart.java`

```java
import io.ghostrequest.GhostRequestClient;
import java.util.Map;

public final class Quickstart {
    public static void main(String[] args) {
        long startNanos = System.currentTimeMillis() * 1_000_000L;
        try (var client = new GhostRequestClient(GhostRequestClient.Config.fromEnv())) {
            long endNanos = System.currentTimeMillis() * 1_000_000L;
            client.recordSpan(
                "GET /health-check",
                2, // SpanKind SERVER
                startNanos,
                Math.max(startNanos, endNanos),
                false,
                null,
                Map.of(
                    "http.request.method", "GET",
                    "http.response.status_code", 200,
                    "url.full", GhostRequestClient.sanitizeUrl("https://api.example.com/health-check?token=secret")
                )
            );
            client.flush();
        }
    }
}
```

> **Note**: Not compiled or executed locally because JDK/Maven are not installed in this container.

## 8. Framework Integrations

For full automatic HTTP/DB/framework instrumentation in **Spring Boot**, **Quarkus**, **Micronaut**, **Ktor**, or **Play**, run the official OpenTelemetry Java agent (`opentelemetry-javaagent`) exporting to the bundled Collector or directly via `OTEL_EXPORTER_OTLP_PROTOCOL=http/json`. See [Other Frameworks](../integrations/other-frameworks.md).

## 9. Manual Spans

```java
client.recordSpan(
    String name,
    int spanKind,       // OTel SpanKind: 0..5 (2=SERVER, 3=CLIENT, 4=PRODUCER, 5=CONSUMER)
    long startNanos,
    long endNanos,
    boolean error,
    String errorMessage,
    Map<String, Object> attributes
);
```

## 10. Context Propagation (W3C `traceparent`)

```java
var ctx = GhostRequestClient.parseTraceparent(incomingTraceparentHeader);
var outgoing = client.getTraceparentHeader(); // Optional<String> from ThreadLocal
```

## 11. Structured Logging

`packages/sdk-java` exports **traces only**. For Java logs/metrics, use the official OpenTelemetry Java SDK or Collector.

## 12. Error Capture

Pass `error = true` and `errorMessage` to `recordSpan(...)` to emit OTLP status `code: 2`.

## 13. Privacy & Redaction

- Normalizes keys (`trim().toLowerCase().replace('-', '_')`) against the 21 standard sensitive keys (`password`, `passwd`, `secret`, `client_secret`, `private_key`, `token`, `api_key`, `apikey`, `authorization`, `cookie`, `set_cookie`, `x_api_key`, `access_token`, `refresh_token`, `id_token`, `session`, `sessionid`, `sig`, `signature`, `auth`, `code`).
- Scrubs `Bearer ...`, `gr_...`, `sk_live_`, `sk_test_`, `sk-`, `ghp_`, `AIza`.
- Recursively sanitizes nested `Map` and `Collection` values (depth 6, max 50 items) in `encodeAttrs`.

## 14. Configuration Reference

Source: `packages/sdk-java/src/main/java/io/ghostrequest/GhostRequestClient.java` (`GhostRequestClient.Config` record).

| Record Field | Type | Default (`fromEnv()`) | Env Var |
| --- | --- | --- | --- |
| `apiKey` | `String` | `""` *(required)* | `GHOST_REQUEST_API_KEY` |
| `endpoint` | `String` | `"https://ghostrequest-backend.vercel.app"` | `GHOST_REQUEST_ENDPOINT`, `OTEL_EXPORTER_OTLP_ENDPOINT` |
| `serviceName` | `String` | `"java-service"` | `GHOST_REQUEST_SERVICE_NAME`, `OTEL_SERVICE_NAME` |
| `serviceNamespace` | `String` | `null` | `GHOST_REQUEST_SERVICE_NAMESPACE` |
| `serviceVersion` | `String` | `null` | `GHOST_REQUEST_SERVICE_VERSION` |
| `serviceInstanceId` | `String` | `null` | `GHOST_REQUEST_SERVICE_INSTANCE_ID` |
| `environment` | `String` | `"production"` | `GHOST_REQUEST_ENVIRONMENT` |
| `sampleRate` | `double` | `1.0` | `GHOST_REQUEST_SAMPLE_RATE` |
| `batchSize` | `int` | `50` | — |
| `maxQueueSize` | `int` | `1000` | — |
| `flushInterval` | `Duration` | `Duration.ofSeconds(5)` | — |
| `requestTimeout` | `Duration` | `Duration.ofSeconds(5)` | — |
| `maxRetries` | `int` | `3` | — |

## 15. Flushing & Graceful Shutdown

- Background daemon `ScheduledExecutorService` flushes every `flushInterval`.
- Call `client.flush()` manually or `client.close()` (via try-with-resources or `Runtime.getRuntime().addShutdownHook(...)`).

## 16. Verifying Telemetry in Dashboard

Inspect `https://ghostrequest.vercel.app/#/traces` filtered by your project and `serviceName`.

## 17. Delivery Guarantees & Resource Bounds

- Bounded `ConcurrentLinkedQueue` capped at `maxQueueSize` (drops oldest).
- Retries network errors, `429`, and `5xx` up to `maxRetries`; permanent `4xx` responses return `false`.

## 18. Troubleshooting

- **`IllegalArgumentException: GhostRequest apiKey is required`**: Set `GHOST_REQUEST_API_KEY`.
- **`415 Unsupported Media Type`** (when using `opentelemetry-javaagent`): Set `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` or route through the bundled Collector.

## 19. Known Limitations

- Exports traces only (no built-in servlet filter or log/metric exporter).
- `ThreadLocal` context helper (`CURRENT`) is read by `recordSpan()` / `getTraceparentHeader()` but does not expose a public setter in the current class revision — pass `traceId`/`parentSpanId` manually or use `opentelemetry-javaagent` for full async context propagation.
- Not yet compiled/executed locally; Maven Central `<url>`, `<developers>`, `<scm>` placeholders pending.

## 20. Running SDK Tests (With JDK & Maven Installed)

```bash
cd packages/sdk-java
mvn -B test
mvn -B package
```

## 21. Related Docs

- [Other Frameworks](../integrations/other-frameworks.md) · [Kotlin & Scala OTel Examples](../../examples/otel/README.md)
