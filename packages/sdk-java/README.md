# GhostRequest Java SDK (`io.ghostrequest:ghost-request-sdk`)

Zero-runtime-dependency Java `17+` SDK exporting OTLP/HTTP JSON traces to Ghost Request. Compatible with Spring Boot, Quarkus, Micronaut, and standard `java.net.http` applications.

> **Full Guide**: [`docs/sdk-guides/java.md`](../../docs/sdk-guides/java.md)
>
> **Verification status**: Source prepared; **not compiled or executed in the AI Studio workspace** because JDK / Maven / Gradle are not installed in this container. Wired to run `mvn -B test` in `.github/workflows/ci.yml`.

## Installation (Once Published to Maven Central)

### Maven (`pom.xml`)

```xml
<dependency>
  <groupId>io.ghostrequest</groupId>
  <artifactId>ghost-request-sdk</artifactId>
  <version>0.1.0-beta.1</version>
</dependency>
```

### Gradle (Kotlin DSL — `build.gradle.kts`)

```kotlin
dependencies {
    implementation("io.ghostrequest:ghost-request-sdk:0.1.0-beta.1")
}
```

### Gradle (Groovy — `build.gradle`)

```groovy
dependencies {
    implementation 'io.ghostrequest:ghost-request-sdk:0.1.0-beta.1'
}
```

## Quickstart

```java
import io.ghostrequest.GhostRequestClient;

try (var client = new GhostRequestClient(GhostRequestClient.Config.fromEnv())) {
    var ctx = GhostRequestClient.parseTraceparent(incomingTraceparentHeader);
    String safeUrl = GhostRequestClient.sanitizeUrl(requestUri);
    // Record spans and flush automatically on close()
}
```

## Build & Test

```bash
mvn -B test
mvn -B package
```
