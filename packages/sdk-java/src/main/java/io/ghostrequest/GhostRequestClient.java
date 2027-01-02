package io.ghostrequest;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Zero-runtime-dependency GhostRequest Java 17 SDK exporting OTLP/HTTP JSON.
 * Works with Spring Boot, Quarkus, Micronaut, and standard java.net.http apps.
 */
public final class GhostRequestClient implements AutoCloseable {
    private static final Pattern TRACEPARENT_RE =
        Pattern.compile("^([0-9a-fA-F]{2})-([0-9a-fA-F]{32})-([0-9a-fA-F]{16})-([0-9a-fA-F]{2})$");
    private static final Set<String> SENSITIVE_KEYS = Set.of(
        "password", "passwd", "secret", "client_secret", "private_key",
        "token", "api_key", "apikey", "authorization", "cookie", "set_cookie",
        "x_api_key", "access_token", "refresh_token", "id_token",
        "session", "sessionid", "sig", "signature", "auth", "code"
    );

    private static boolean isSensitiveKey(String key) {
        if (key == null || key.isBlank()) return false;
        String norm = key.trim().toLowerCase(Locale.ROOT).replace('-', '_');
        return SENSITIVE_KEYS.contains(norm);
    }
    private static final SecureRandom RNG = new SecureRandom();
    private static final ThreadLocal<TraceContext> CURRENT = new ThreadLocal<>();

    private final Config config;
    private final HttpClient http;
    private final ConcurrentLinkedQueue<Map<String, Object>> queue = new ConcurrentLinkedQueue<>();
    private final ScheduledExecutorService scheduler;
    private volatile boolean closed = false;

    public record Config(
        String apiKey,
        String endpoint,
        String serviceName,
        String serviceNamespace,
        String serviceVersion,
        String serviceInstanceId,
        String environment,
        double sampleRate,
        int batchSize,
        int maxQueueSize,
        Duration flushInterval,
        Duration requestTimeout,
        int maxRetries
    ) {
        public static Config fromEnv() {
            String ep = firstNonEmpty(
                System.getenv("GHOST_REQUEST_ENDPOINT"),
                System.getenv("OTEL_EXPORTER_OTLP_ENDPOINT"),
                "https://ghostrequest-backend.vercel.app"
            );
            String svc = firstNonEmpty(
                System.getenv("GHOST_REQUEST_SERVICE_NAME"),
                System.getenv("OTEL_SERVICE_NAME"),
                "java-service"
            );
            double rate = 1.0;
            String rawRate = System.getenv("GHOST_REQUEST_SAMPLE_RATE");
            if (rawRate != null && !rawRate.isBlank()) {
                rate = Double.parseDouble(rawRate.trim());
            }
            return new Config(
                Optional.ofNullable(System.getenv("GHOST_REQUEST_API_KEY")).orElse("").trim(),
                ep.replaceAll("/+$", ""),
                svc,
                trimOrNull(System.getenv("GHOST_REQUEST_SERVICE_NAMESPACE")),
                trimOrNull(System.getenv("GHOST_REQUEST_SERVICE_VERSION")),
                trimOrNull(System.getenv("GHOST_REQUEST_SERVICE_INSTANCE_ID")),
                firstNonEmpty(System.getenv("GHOST_REQUEST_ENVIRONMENT"), null, "production").toLowerCase(Locale.ROOT),
                rate,
                50,
                1000,
                Duration.ofSeconds(5),
                Duration.ofSeconds(5),
                3
            );
        }
    }

    public record TraceContext(String traceId, String spanId, String parentSpanId, String traceFlags) {
        public String toTraceparent() {
            String flags = (traceFlags != null && traceFlags.length() == 2) ? traceFlags : "01";
            return "00-" + traceId + "-" + spanId + "-" + flags;
        }
    }

    public GhostRequestClient(Config config) {
        if (config.apiKey() == null || config.apiKey().isBlank()) {
            throw new IllegalArgumentException("GhostRequest apiKey is required");
        }
        if (config.sampleRate() < 0.0 || config.sampleRate() > 1.0) {
            throw new IllegalArgumentException("sampleRate must be between 0.0 and 1.0");
        }
        this.config = config;
        this.http = HttpClient.newBuilder().connectTimeout(config.requestTimeout()).build();
        this.scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "ghost-request-java-flusher");
            t.setDaemon(true);
            return t;
        });
        long ms = Math.max(100L, config.flushInterval().toMillis());
        this.scheduler.scheduleAtFixedRate(this::flushSafe, ms, ms, TimeUnit.MILLISECONDS);
    }

    public static Optional<TraceContext> parseTraceparent(String header) {
        if (header == null || header.isBlank()) return Optional.empty();
        Matcher m = TRACEPARENT_RE.matcher(header.trim());
        if (!m.matches()) return Optional.empty();
        String ver = m.group(1).toLowerCase(Locale.ROOT);
        String tid = m.group(2).toLowerCase(Locale.ROOT);
        String sid = m.group(3).toLowerCase(Locale.ROOT);
        String flags = m.group(4).toLowerCase(Locale.ROOT);
        if ("ff".equals(ver) || isAllZero(tid) || isAllZero(sid)) return Optional.empty();
        return Optional.of(new TraceContext(tid, randomHex(8), sid, flags));
    }

    public static String sanitizeUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) return "/";
        try {
            URI uri = URI.create(rawUrl);
            String query = uri.getRawQuery();
            String safeQuery = "";
            if (query != null && !query.isEmpty()) {
                List<String> pairs = new ArrayList<>();
                for (String pair : query.split("&")) {
                    String[] kv = pair.split("=", 2);
                    String k = kv[0];
                    if (isSensitiveKey(k)) {
                        pairs.add(k + "=[REDACTED]");
                    } else {
                        pairs.add(redactString(pair));
                    }
                }
                safeQuery = String.join("&", pairs);
            }
            String authority = uri.getHost() == null ? "" : (uri.getScheme() + "://" + uri.getHost() + (uri.getPort() > 0 ? ":" + uri.getPort() : ""));
            String path = (uri.getRawPath() == null || uri.getRawPath().isEmpty()) ? "/" : uri.getRawPath();
            return redactString(authority + path + (safeQuery.isEmpty() ? "" : "?" + safeQuery));
        } catch (IllegalArgumentException e) {
            return redactString(rawUrl);
        }
    }

    public static String redactString(String value) {
        if (value == null) return "";
        return value
            .replaceAll("(?i)Bearer\\s+[A-Za-z0-9._\\-~+/]+=*", "[REDACTED]")
            .replaceAll("\\bgr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}\\b", "[REDACTED]")
            .replaceAll("\\b(?:sk_live_|sk_test_|sk-|ghp_|AIza)[A-Za-z0-9_-]{12,}\\b", "[REDACTED]");
    }

    public Optional<String> getTraceparentHeader() {
        TraceContext ctx = CURRENT.get();
        return ctx == null ? Optional.empty() : Optional.of(ctx.toTraceparent());
    }

    public void recordSpan(
        String name,
        int spanKind,
        long startNanos,
        long endNanos,
        boolean error,
        String errorMessage,
        Map<String, Object> attributes
    ) {
        if (closed || !shouldSample()) return;
        TraceContext active = CURRENT.get();
        String traceId = active != null ? active.traceId() : randomHex(16);
        String spanId = active != null ? active.spanId() : randomHex(8);
        String parentSpanId = active != null ? active.parentSpanId() : null;

        Map<String, Object> span = new LinkedHashMap<>();
        span.put("traceId", traceId);
        span.put("spanId", spanId);
        if (parentSpanId != null) span.put("parentSpanId", parentSpanId);
        span.put("name", redactString(name));
        span.put("kind", spanKind);
        span.put("startTimeUnixNano", Long.toString(startNanos));
        span.put("endTimeUnixNano", Long.toString(Math.max(startNanos, endNanos)));

        Map<String, Object> mergedAttrs = new LinkedHashMap<>();
        mergedAttrs.put("telemetry.sdk.language", "java");
        if (attributes != null) mergedAttrs.putAll(attributes);
        span.put("attributes", encodeAttrs(mergedAttrs));

        if (error) {
            span.put("status", Map.of("code", 2, "message", redactString(errorMessage == null ? name : errorMessage)));
        }
        while (queue.size() >= config.maxQueueSize()) {
            queue.poll();
        }
        queue.add(span);
        if (queue.size() >= config.batchSize()) {
            flushSafe();
        }
    }

    public boolean flush() {
        List<Map<String, Object>> batch = new ArrayList<>();
        Map<String, Object> item;
        while ((item = queue.poll()) != null) {
            batch.add(item);
        }
        if (batch.isEmpty()) return true;

        Map<String, Object> resAttrs = new LinkedHashMap<>();
        resAttrs.put("service.name", config.serviceName());
        resAttrs.put("deployment.environment.name", config.environment());
        resAttrs.put("telemetry.sdk.language", "java");
        resAttrs.put("telemetry.sdk.name", "ghost-request-java");
        if (config.serviceNamespace() != null) resAttrs.put("service.namespace", config.serviceNamespace());
        if (config.serviceVersion() != null) resAttrs.put("service.version", config.serviceVersion());
        if (config.serviceInstanceId() != null) resAttrs.put("service.instance.id", config.serviceInstanceId());

        Map<String, Object> payload = Map.of(
            "resourceSpans", List.of(Map.of(
                "resource", Map.of("attributes", encodeAttrs(resAttrs)),
                "scopeSpans", List.of(Map.of(
                    "scope", Map.of("name", "ghost-request-java"),
                    "spans", batch
                ))
            ))
        );
        String json = toJson(payload);
        URI uri = URI.create(config.endpoint() + "/api/v1/otel/v1/traces");

        for (int attempt = 0; attempt <= config.maxRetries(); attempt++) {
            try {
                HttpRequest req = HttpRequest.newBuilder(uri)
                    .timeout(config.requestTimeout())
                    .header("Content-Type", "application/json")
                    .header("x-api-key", config.apiKey())
                    .POST(HttpRequest.BodyPublishers.ofString(json))
                    .build();
                HttpResponse<Void> res = http.send(req, HttpResponse.BodyHandlers.discarding());
                int code = res.statusCode();
                if (code >= 200 && code < 300) return true;
                if (code >= 400 && code < 500 && code != 429) return false;
            } catch (Exception ignored) {
                // Retry transient failures without crashing host application.
            }
            if (attempt < config.maxRetries()) {
                try { Thread.sleep((attempt + 1) * 150L); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); return false; }
            }
        }
        return false;
    }

    private void flushSafe() {
        try { flush(); } catch (Exception ignored) {}
    }

    @Override
    public void close() {
        closed = true;
        scheduler.shutdown();
        flushSafe();
    }

    private boolean shouldSample() {
        if (config.sampleRate() <= 0.0) return false;
        if (config.sampleRate() >= 1.0) return true;
        return RNG.nextDouble() < config.sampleRate();
    }

    private static Object sanitizeValue(Object value, int depth) {
        if (depth > 6) return "[TRUNCATED]";
        if (value == null) return null;
        if (value instanceof String s) return redactString(s);
        if (value instanceof Number || value instanceof Boolean) return value;
        if (value instanceof Map<?, ?> m) {
            Map<String, Object> cleaned = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : m.entrySet()) {
                String ek = String.valueOf(entry.getKey());
                cleaned.put(ek, isSensitiveKey(ek) ? "[REDACTED]" : sanitizeValue(entry.getValue(), depth + 1));
            }
            return cleaned;
        }
        if (value instanceof Collection<?> col) {
            List<Object> cleaned = new ArrayList<>();
            int count = 0;
            for (Object item : col) {
                if (count++ >= 50) break;
                cleaned.add(sanitizeValue(item, depth + 1));
            }
            return cleaned;
        }
        return redactString(String.valueOf(value));
    }

    private static List<Map<String, Object>> encodeAttrs(Map<String, Object> raw) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, Object> e : raw.entrySet()) {
            Object v = e.getValue();
            if (v == null) continue;
            String k = e.getKey();
            if (isSensitiveKey(k)) {
                out.add(Map.of("key", k, "value", Map.of("stringValue", "[REDACTED]")));
            } else if (v instanceof Number n) {
                out.add(Map.of("key", k, "value", Map.of("intValue", n.longValue())));
            } else if (v instanceof Boolean b) {
                out.add(Map.of("key", k, "value", Map.of("boolValue", b)));
            } else if (v instanceof Map<?, ?> || v instanceof Collection<?>) {
                Object sanitized = sanitizeValue(v, 0);
                out.add(Map.of("key", k, "value", Map.of("stringValue", redactString(toJson(sanitized)))));
            } else {
                out.add(Map.of("key", k, "value", Map.of("stringValue", redactString(String.valueOf(v)))));
            }
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private static String toJson(Object value) {
        if (value == null) return "null";
        if (value instanceof Boolean || value instanceof Number) return value.toString();
        if (value instanceof String s) return quote(s);
        if (value instanceof Map<?, ?> m) {
            StringBuilder sb = new StringBuilder("{");
            boolean first = true;
            for (Map.Entry<?, ?> e : m.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                sb.append(quote(String.valueOf(e.getKey()))).append(':').append(toJson(e.getValue()));
            }
            return sb.append('}').toString();
        }
        if (value instanceof Collection<?> col) {
            StringBuilder sb = new StringBuilder("[");
            boolean first = true;
            for (Object item : col) {
                if (!first) sb.append(',');
                first = false;
                sb.append(toJson(item));
            }
            return sb.append(']').toString();
        }
        return quote(String.valueOf(value));
    }

    private static String quote(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> sb.append(c < 0x20 ? String.format("\\u%04x", (int) c) : c);
            }
        }
        return sb.append('"').toString();
    }

    private static String randomHex(int bytes) {
        byte[] b = new byte[bytes];
        RNG.nextBytes(b);
        StringBuilder sb = new StringBuilder(bytes * 2);
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    private static boolean isAllZero(String s) {
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) != '0') return false;
        return true;
    }

    private static String trimOrNull(String v) {
        return (v == null || v.isBlank()) ? null : v.trim();
    }

    private static String firstNonEmpty(String a, String b, String fallback) {
        if (a != null && !a.isBlank()) return a.trim();
        if (b != null && !b.isBlank()) return b.trim();
        return fallback;
    }
}
