package ghostrequest

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestParseTraceparentValidation(t *testing.T) {
	tc, ok := ParseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")
	if !ok || tc.TraceID != "4bf92f3577b34da6a3ce929d0e0e4736" || tc.ParentSpanID != "00f067aa0ba902b7" {
		t.Fatalf("unexpected parsed context: %+v ok=%v", tc, ok)
	}
	if _, ok := ParseTraceparent("ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"); ok {
		t.Fatal("expected invalid version ff to be rejected")
	}
	if _, ok := ParseTraceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01"); ok {
		t.Fatal("expected all-zero trace id to be rejected")
	}
}

func TestSanitizeURLAndRedaction(t *testing.T) {
	cleaned := SanitizeURL("https://user:pass@api.example.com/v1/items?token=secret&page=2#frag")
	if strings.Contains(cleaned, "user:pass") || strings.Contains(cleaned, "secret") || strings.Contains(cleaned, "#frag") {
		t.Fatalf("secret leaked in sanitized URL: %s", cleaned)
	}
	if !strings.Contains(cleaned, "page=2") {
		t.Fatalf("non-sensitive param dropped: %s", cleaned)
	}
}

func TestMiddlewareAndOTLPExport(t *testing.T) {
	var mu sync.Mutex
	var capturedBody []byte
	var capturedKey string

	collector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		capturedKey = r.Header.Get("x-api-key")
		capturedBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusAccepted)
	}))
	defer collector.Close()

	client, err := NewClient(Config{
		APIKey:           "gr_test_go_key",
		Endpoint:         collector.URL,
		ServiceName:      "go-orders",
		ServiceNamespace: "commerce",
		Environment:      "staging",
		SampleRate:       1.0,
		FlushInterval:    time.Minute,
	})
	if err != nil {
		t.Fatalf("NewClient failed: %v", err)
	}

	handler := client.HTTPMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = client.TraceDBQuery(r.Context(), "postgresql", "SELECT orders", func(_ context.Context) error { return nil })
		w.WriteHeader(http.StatusCreated)
	}))

	req := httptest.NewRequest(http.MethodPost, "http://svc.local/orders?api_key=leak", nil)
	req.Header.Set("traceparent", "00-11112222333344445555666677778888-aaaabbbbccccdddd-01")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if err := client.Shutdown(context.Background()); err != nil {
		t.Fatalf("Shutdown failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if capturedKey != "gr_test_go_key" {
		t.Fatalf("expected x-api-key header, got %q", capturedKey)
	}
	if strings.Contains(string(capturedBody), "leak") {
		t.Fatalf("secret leaked in OTLP payload: %s", string(capturedBody))
	}
	var parsed map[string]any
	if err := json.Unmarshal(capturedBody, &parsed); err != nil {
		t.Fatalf("invalid OTLP JSON: %v", err)
	}
}

type secretStringer struct{}

func (secretStringer) String() string { return "custom sk-abcdefghijklmno" }

func TestSecurityParityRedaction(t *testing.T) {
	samples := []string{
		"Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
		"gr_1234abcd_secret99",
		"sk_live_abcdefghijklmno",
		"sk_test_abcdefghijklmno",
		"sk-abcdefghijklmno",
		"ghp_1234567890abcdefghij",
		"AIzaSyD1234567890abcdefg",
	}
	for _, s := range samples {
		cleaned := RedactString("value=" + s)
		if !strings.Contains(cleaned, "[REDACTED]") || strings.Contains(cleaned, "abcdefghijkl") || strings.Contains(cleaned, "secret99") {
			t.Fatal("expected secret pattern to be redacted")
		}
	}

	benign := "risk-assessment-tool task-123456789012"
	if got := RedactString(benign); got != benign {
		t.Fatalf("unexpected over-redaction: %q", got)
	}

	cleanedURL := SanitizeURL("https://user:pass@api.example.com/v1/items?x-api-key=l1&x_api_key=l2&set-cookie=l3&set_cookie=l4&note=sk-abcdefghijklmno&ok=yes#frag")
	for _, leaked := range []string{"user:pass", "l1", "l2", "l3", "l4", "abcdefghijkl", "#frag"} {
		if strings.Contains(cleanedURL, leaked) {
			t.Fatal("sensitive URL component was not redacted")
		}
	}
	if !strings.Contains(cleanedURL, "ok=yes") {
		t.Fatal("expected non-sensitive query param to be preserved")
	}

	attrs := encodeAttrs(map[string]any{
		"x-api-key":   "attr_secret_x1",
		"x_api_key":   "attr_secret_x2",
		"set-cookie":  "attr_secret_c1",
		"set_cookie":  "attr_secret_c2",
		"environment": "production",
		"label":       "risk-assessment-tool",
		"nested": map[string]any{
			"x-api-key":  "nest_secret_x1",
			"set_cookie": "nest_secret_c1",
			"list":       []any{"sk-abcdefghijklmno", 42, true, map[string]any{"token": "inner-leak"}},
		},
		"custom": secretStringer{},
	})
	rawJSON, err := json.Marshal(attrs)
	if err != nil {
		t.Fatalf("failed to marshal encoded attrs: %v", err)
	}
	encoded := string(rawJSON)
	for _, leaked := range []string{"attr_secret_x1", "attr_secret_x2", "attr_secret_c1", "attr_secret_c2", "nest_secret_x1", "nest_secret_c1", "abcdefghijkl", "inner-leak"} {
		if strings.Contains(encoded, leaked) {
			t.Fatal("sensitive attribute value leaked in encodeAttrs")
		}
	}
	if !strings.Contains(encoded, `"production"`) || !strings.Contains(encoded, `"risk-assessment-tool"`) {
		t.Fatal("expected non-sensitive metadata to be preserved")
	}

	var mu sync.Mutex
	var body []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()

	client, err := NewClient(Config{
		APIKey:        "gr_test_go_key",
		Endpoint:      srv.URL,
		ServiceName:   "go-parity",
		Environment:   "production",
		SampleRate:    1.0,
		FlushInterval: time.Minute,
	})
	if err != nil {
		t.Fatalf("NewClient failed: %v", err)
	}
	_, sp := client.StartSpan(context.Background(), "parity.op", SpanKindInternal)
	sp.SetAttribute("x-api-key", "span_secret_x1")
	sp.SetAttribute("x_api_key", "span_secret_x2")
	sp.SetAttribute("set-cookie", "span_secret_c1")
	sp.SetAttribute("set_cookie", "span_secret_c2")
	sp.SetAttribute("custom", secretStringer{})
	sp.SetAttribute("nested", map[string]any{"token": "span_secret_nest"})
	sp.AddEvent("ev", map[string]any{"x_api_key": "ev_secret_x1", "set-cookie": "ev_secret_c1", "note": "sk-abcdefghijklmno"})
	sp.End()
	if err := client.Shutdown(context.Background()); err != nil {
		t.Fatalf("Shutdown failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	payload := string(body)
	for _, leaked := range []string{"span_secret_x1", "span_secret_x2", "span_secret_c1", "span_secret_c2", "span_secret_nest", "ev_secret_x1", "ev_secret_c1", "abcdefghijkl"} {
		if strings.Contains(payload, leaked) {
			t.Fatal("sensitive span attribute or event value leaked")
		}
	}
	if !strings.Contains(payload, `"production"`) {
		t.Fatal("expected environment metadata to be preserved")
	}
}

