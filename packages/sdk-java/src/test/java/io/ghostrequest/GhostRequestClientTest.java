package io.ghostrequest;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class GhostRequestClientTest {
    @Test
    void parsesAndValidatesTraceparent() {
        var parsed = GhostRequestClient.parseTraceparent(
            "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        );
        assertTrue(parsed.isPresent());
        assertEquals("4bf92f3577b34da6a3ce929d0e0e4736", parsed.get().traceId());
        assertEquals("00f067aa0ba902b7", parsed.get().parentSpanId());
        assertTrue(GhostRequestClient.parseTraceparent(
            "00-00000000000000000000000000000000-00f067aa0ba902b7-01"
        ).isEmpty());
    }

    @Test
    void redactsUrlSecrets() {
        String cleaned = GhostRequestClient.sanitizeUrl(
            "https://user:pass@api.example.com/v1/orders?token=secret&x-api-key=l1&x_api_key=l2&set-cookie=l3&set_cookie=l4&note=sk-abcdefghijklmno&page=1#frag"
        );
        for (String leaked : List.of("secret", "user:pass", "#frag", "l1", "l2", "l3", "l4", "abcdefghijkl")) {
            assertFalse(cleaned.contains(leaked));
        }
        assertTrue(cleaned.contains("page=1"));
        assertTrue(cleaned.contains("[REDACTED]"));
    }

    @Test
    void enforcesCrossSdkSecurityParity() throws Exception {
        List<String> samples = List.of(
            "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
            "gr_1234abcd_secret99",
            "sk_live_abcdefghijklmno",
            "sk_test_abcdefghijklmno",
            "sk-abcdefghijklmno",
            "ghp_1234567890abcdefghij",
            "AIzaSyD1234567890abcdefg"
        );
        for (String s : samples) {
            String cleaned = GhostRequestClient.redactString("value=" + s);
            assertTrue(cleaned.contains("[REDACTED]"));
            assertFalse(cleaned.contains("abcdefghijkl"));
            assertFalse(cleaned.contains("secret99"));
        }

        String benign = "risk-assessment-tool task-123456789012";
        assertEquals(benign, GhostRequestClient.redactString(benign));

        AtomicReference<String> captured = new AtomicReference<>("");
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/otel/v1/traces", exchange -> {
            byte[] body = exchange.getRequestBody().readAllBytes();
            captured.set(new String(body, StandardCharsets.UTF_8));
            exchange.sendResponseHeaders(202, -1);
            exchange.close();
        });
        server.start();
        try {
            String endpoint = "http://127.0.0.1:" + server.getAddress().getPort();
            GhostRequestClient.Config cfg = new GhostRequestClient.Config(
                "gr_test_java_key",
                endpoint,
                "java-parity",
                null,
                null,
                null,
                "production",
                1.0,
                50,
                100,
                Duration.ofSeconds(60),
                Duration.ofSeconds(5),
                0
            );
            Object customObj = new Object() {
                @Override
                public String toString() {
                    return "custom sk-abcdefghijklmno";
                }
            };
            try (GhostRequestClient client = new GhostRequestClient(cfg)) {
                client.recordSpan(
                    "parity.op",
                    1,
                    1_000_000L,
                    2_000_000L,
                    false,
                    null,
                    Map.of(
                        "x-api-key", "attr_secret_x1",
                        "x_api_key", "attr_secret_x2",
                        "set-cookie", "attr_secret_c1",
                        "set_cookie", "attr_secret_c2",
                        "environment", "production",
                        "label", "risk-assessment-tool",
                        "nested", Map.of(
                            "x-api-key", "nest_secret_x1",
                            "set_cookie", "nest_secret_c1",
                            "list", List.of("sk-abcdefghijklmno", 42, true, Map.of("token", "inner-leak"))
                        ),
                        "custom", customObj
                    )
                );
                assertTrue(client.flush());
            }
            String payload = captured.get();
            for (String leaked : List.of("attr_secret_x1", "attr_secret_x2", "attr_secret_c1", "attr_secret_c2", "nest_secret_x1", "nest_secret_c1", "abcdefghijkl", "inner-leak")) {
                assertFalse(payload.contains(leaked));
            }
            assertTrue(payload.contains("production"));
            assertTrue(payload.contains("risk-assessment-tool"));
        } finally {
            server.stop(0);
        }
    }
}

