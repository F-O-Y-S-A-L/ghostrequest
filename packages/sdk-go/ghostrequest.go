package ghostrequest

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// SpanKind follows the OpenTelemetry specification (0..5).
type SpanKind int

const (
	SpanKindUnspecified SpanKind = 0
	SpanKindInternal    SpanKind = 1
	SpanKindServer      SpanKind = 2
	SpanKindClient      SpanKind = 3
	SpanKindProducer    SpanKind = 4
	SpanKindConsumer    SpanKind = 5
)

var (
	traceparentRE = regexp.MustCompile(`^([0-9a-fA-F]{2})-([0-9a-fA-F]{32})-([0-9a-fA-F]{16})-([0-9a-fA-F]{2})$`)
	secretValRE   = []*regexp.Regexp{
		regexp.MustCompile(`(?i)Bearer\s+[A-Za-z0-9._\-~+/]+=*`),
		regexp.MustCompile(`\bgr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}\b`),
		regexp.MustCompile(`\b(?:sk_live_|sk_test_|sk-|ghp_|AIza)[A-Za-z0-9_-]{12,}\b`),
	}
	sensitiveKeys = map[string]struct{}{
		"password": {}, "passwd": {}, "secret": {}, "client_secret": {}, "private_key": {},
		"token": {}, "api_key": {}, "apikey": {}, "authorization": {}, "cookie": {},
		"set_cookie": {}, "x_api_key": {}, "access_token": {}, "refresh_token": {}, "id_token": {},
		"session": {}, "sessionid": {}, "sig": {}, "signature": {}, "auth": {}, "code": {},
	}
)

func isSensitiveKey(key string) bool {
	norm := strings.ReplaceAll(strings.ToLower(strings.TrimSpace(key)), "-", "_")
	_, ok := sensitiveKeys[norm]
	return ok
}

func sanitizeAttrValue(val any, depth int) any {
	if depth > 6 || val == nil {
		if depth > 6 {
			return "[TRUNCATED]"
		}
		return nil
	}
	switch tv := val.(type) {
	case string:
		return RedactString(tv)
	case int, int64, int32, uint, uint64, uint32, float64, float32, bool:
		return tv
	case map[string]any:
		cleaned := make(map[string]any, len(tv))
		for k, v := range tv {
			if isSensitiveKey(k) {
				cleaned[k] = "[REDACTED]"
			} else {
				cleaned[k] = sanitizeAttrValue(v, depth+1)
			}
		}
		return cleaned
	case []any:
		limit := len(tv)
		if limit > 50 {
			limit = 50
		}
		cleaned := make([]any, limit)
		for i := 0; i < limit; i++ {
			cleaned[i] = sanitizeAttrValue(tv[i], depth+1)
		}
		return cleaned
	default:
		return RedactString(fmt.Sprintf("%v", tv))
	}
}

// Config configures the GhostRequest Go SDK (exports OTLP/HTTP JSON).
type Config struct {
	APIKey            string
	Endpoint          string
	ServiceName       string
	ServiceNamespace  string
	ServiceVersion    string
	ServiceInstanceID string
	Environment       string
	SampleRate        float64
	BatchSize         int
	MaxQueueSize      int
	FlushInterval     time.Duration
	RequestTimeout    time.Duration
	MaxRetries        int
	Disabled          bool
	HTTPClient        *http.Client
}

// ConfigFromEnv builds Config using GHOST_REQUEST_* and OTEL_* env vars.
func ConfigFromEnv() Config {
	rate := 1.0
	if raw := strings.TrimSpace(os.Getenv("GHOST_REQUEST_SAMPLE_RATE")); raw != "" {
		if parsed, err := strconv.ParseFloat(raw, 64); err == nil {
			rate = parsed
		}
	}
	svc := firstNonEmpty(os.Getenv("GHOST_REQUEST_SERVICE_NAME"), os.Getenv("OTEL_SERVICE_NAME"), "go-service")
	env := firstNonEmpty(os.Getenv("GHOST_REQUEST_ENVIRONMENT"), os.Getenv("APP_ENV"), "production")
	ep := firstNonEmpty(os.Getenv("GHOST_REQUEST_ENDPOINT"), os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT"), "https://ghostrequest-backend.vercel.app")
	return Config{
		APIKey:            strings.TrimSpace(os.Getenv("GHOST_REQUEST_API_KEY")),
		Endpoint:          strings.TrimRight(ep, "/"),
		ServiceName:       svc,
		ServiceNamespace:  strings.TrimSpace(os.Getenv("GHOST_REQUEST_SERVICE_NAMESPACE")),
		ServiceVersion:    strings.TrimSpace(os.Getenv("GHOST_REQUEST_SERVICE_VERSION")),
		ServiceInstanceID: strings.TrimSpace(os.Getenv("GHOST_REQUEST_SERVICE_INSTANCE_ID")),
		Environment:       strings.ToLower(env),
		SampleRate:        rate,
		BatchSize:         50,
		MaxQueueSize:      1000,
		FlushInterval:     5 * time.Second,
		RequestTimeout:    5 * time.Second,
		MaxRetries:        3,
	}
}

func (c *Config) applyDefaults() error {
	if !c.Disabled && c.APIKey == "" {
		return errors.New("ghostrequest: APIKey is required when SDK is enabled")
	}
	if c.Endpoint == "" {
		c.Endpoint = "https://ghostrequest-backend.vercel.app"
	}
	c.Endpoint = strings.TrimRight(c.Endpoint, "/")
	if c.ServiceName == "" {
		c.ServiceName = "go-service"
	}
	if c.Environment == "" {
		c.Environment = "production"
	}
	if c.SampleRate < 0 || c.SampleRate > 1 {
		return errors.New("ghostrequest: SampleRate must be between 0 and 1")
	}
	if c.BatchSize <= 0 {
		c.BatchSize = 50
	}
	if c.MaxQueueSize <= 0 {
		c.MaxQueueSize = 1000
	}
	if c.FlushInterval <= 0 {
		c.FlushInterval = 5 * time.Second
	}
	if c.RequestTimeout <= 0 {
		c.RequestTimeout = 5 * time.Second
	}
	if c.MaxRetries < 0 {
		c.MaxRetries = 0
	}
	if c.HTTPClient == nil {
		c.HTTPClient = &http.Client{Timeout: c.RequestTimeout}
	}
	return nil
}

// TraceContext represents a W3C traceparent context.
type TraceContext struct {
	TraceID      string
	SpanID       string
	ParentSpanID string
	TraceFlags   string
}

// String formats the context as a W3C traceparent header.
func (tc TraceContext) String() string {
	flags := tc.TraceFlags
	if len(flags) != 2 {
		flags = "01"
	}
	return fmt.Sprintf("00-%s-%s-%s", strings.ToLower(tc.TraceID), strings.ToLower(tc.SpanID), strings.ToLower(flags))
}

// ParseTraceparent validates and parses a W3C traceparent header.
func ParseTraceparent(header string) (TraceContext, bool) {
	m := traceparentRE.FindStringSubmatch(strings.TrimSpace(header))
	if m == nil {
		return TraceContext{}, false
	}
	version, tid, sid, flags := strings.ToLower(m[1]), strings.ToLower(m[2]), strings.ToLower(m[3]), strings.ToLower(m[4])
	if version == "ff" || isAllZero(tid) || isAllZero(sid) {
		return TraceContext{}, false
	}
	return TraceContext{
		TraceID:      tid,
		SpanID:       randomHex(8),
		ParentSpanID: sid,
		TraceFlags:   flags,
	}, true
}

type ctxKey struct{}

// ContextWithTrace attaches a TraceContext to ctx.
func ContextWithTrace(ctx context.Context, tc TraceContext) context.Context {
	return context.WithValue(ctx, ctxKey{}, tc)
}

// TraceFromContext extracts TraceContext from ctx.
func TraceFromContext(ctx context.Context) (TraceContext, bool) {
	tc, ok := ctx.Value(ctxKey{}).(TraceContext)
	return tc, ok
}

// RedactString scrubs bearer tokens and common API key patterns.
func RedactString(value string) string {
	out := value
	for _, re := range secretValRE {
		out = re.ReplaceAllString(out, "[REDACTED]")
	}
	return out
}

// SanitizeURL removes credentials/fragments and redacts sensitive query parameters.
func SanitizeURL(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return "/"
	}
	u, err := url.Parse(raw)
	if err != nil {
		return RedactString(raw)
	}
	u.User = nil
	u.Fragment = ""
	if u.RawQuery != "" {
		q := u.Query()
		for k := range q {
			if isSensitiveKey(k) {
				q.Set(k, "[REDACTED]")
			} else {
				vals := q[k]
				for i, v := range vals {
					vals[i] = RedactString(v)
				}
				q[k] = vals
			}
		}
		u.RawQuery = q.Encode()
	}
	return RedactString(u.String())
}

// otlpKeyValue matches OTLP/HTTP JSON attribute encoding.
type otlpKeyValue struct {
	Key   string       `json:"key"`
	Value otlpAnyValue `json:"value"`
}

type otlpAnyValue struct {
	StringValue *string `json:"stringValue,omitempty"`
	IntValue    *int64  `json:"intValue,omitempty"`
	BoolValue   *bool   `json:"boolValue,omitempty"`
}

type otlpSpanEvent struct {
	Name         string         `json:"name"`
	TimeUnixNano string         `json:"timeUnixNano"`
	Attributes   []otlpKeyValue `json:"attributes,omitempty"`
}

type otlpSpan struct {
	TraceID           string          `json:"traceId"`
	SpanID            string          `json:"spanId"`
	ParentSpanID      string          `json:"parentSpanId,omitempty"`
	Name              string          `json:"name"`
	Kind              int             `json:"kind"`
	StartTimeUnixNano string          `json:"startTimeUnixNano"`
	EndTimeUnixNano   string          `json:"endTimeUnixNano"`
	Attributes        []otlpKeyValue  `json:"attributes,omitempty"`
	Events            []otlpSpanEvent `json:"events,omitempty"`
	Status            map[string]any  `json:"status,omitempty"`
}

// Span tracks an active telemetry span.
type Span struct {
	client     *Client
	ctx        TraceContext
	name       string
	kind       SpanKind
	start      time.Time
	attrs      map[string]any
	events     []otlpSpanEvent
	statusCode int // 0=unset, 1=ok, 2=error
	statusMsg  string
	ended      bool
	mu         sync.Mutex
}

// TraceContext returns the span's W3C TraceContext.
func (s *Span) TraceContext() TraceContext { return s.ctx }

// SetAttribute records a redacted attribute on the span.
func (s *Span) SetAttribute(key string, val any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended || key == "" {
		return
	}
	if isSensitiveKey(key) {
		s.attrs[key] = "[REDACTED]"
		return
	}
	s.attrs[key] = sanitizeAttrValue(val, 0)
}

// AddEvent appends a timestamped span event.
func (s *Span) AddEvent(name string, attrs map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended || name == "" {
		return
	}
	s.events = append(s.events, otlpSpanEvent{
		Name:         RedactString(name),
		TimeUnixNano: strconv.FormatInt(time.Now().UnixNano(), 10),
		Attributes:   encodeAttrs(attrs),
	})
}

// RecordError marks the span as error and records an OTel exception event.
func (s *Span) RecordError(err error) {
	if err == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended {
		return
	}
	s.statusCode = 2
	s.statusMsg = RedactString(err.Error())
	s.events = append(s.events, otlpSpanEvent{
		Name:         "exception",
		TimeUnixNano: strconv.FormatInt(time.Now().UnixNano(), 10),
		Attributes: encodeAttrs(map[string]any{
			"exception.type":    fmt.Sprintf("%T", err),
			"exception.message": s.statusMsg,
		}),
	})
}

// End finalizes and enqueues the span (idempotent).
func (s *Span) End() {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	s.ended = true
	now := time.Now()
	sp := otlpSpan{
		TraceID:           s.ctx.TraceID,
		SpanID:            s.ctx.SpanID,
		ParentSpanID:      s.ctx.ParentSpanID,
		Name:              RedactString(s.name),
		Kind:              int(s.kind),
		StartTimeUnixNano: strconv.FormatInt(s.start.UnixNano(), 10),
		EndTimeUnixNano:   strconv.FormatInt(now.UnixNano(), 10),
		Attributes:        encodeAttrs(s.attrs),
		Events:            s.events,
	}
	if s.statusCode > 0 {
		sp.Status = map[string]any{"code": s.statusCode}
		if s.statusMsg != "" {
			sp.Status["message"] = s.statusMsg
		}
	}
	s.mu.Unlock()
	s.client.enqueue(sp)
}

// Client manages span buffering, batching, retries, and graceful shutdown.
type Client struct {
	cfg     Config
	mu      sync.Mutex
	queue   []otlpSpan
	stopCh  chan struct{}
	doneCh  chan struct{}
	closed  bool
	dropped int64
}

// NewClient initializes and validates a GhostRequest client.
func NewClient(cfg Config) (*Client, error) {
	if err := cfg.applyDefaults(); err != nil {
		return nil, err
	}
	c := &Client{
		cfg:    cfg,
		queue:  make([]otlpSpan, 0, cfg.BatchSize),
		stopCh: make(chan struct{}),
		doneCh: make(chan struct{}),
	}
	if !cfg.Disabled {
		go c.flushLoop()
	} else {
		close(c.doneCh)
	}
	return c, nil
}

func (c *Client) shouldSample() bool {
	if c.cfg.Disabled || c.cfg.SampleRate <= 0 {
		return false
	}
	if c.cfg.SampleRate >= 1 {
		return true
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return true
	}
	return float64(n.Int64())/1_000_000.0 < c.cfg.SampleRate
}

// StartSpan begins a new span linked to any parent TraceContext in ctx.
func (c *Client) StartSpan(ctx context.Context, name string, kind SpanKind) (context.Context, *Span) {
	parent, hasParent := TraceFromContext(ctx)
	tc := TraceContext{
		TraceID: randomHex(16),
		SpanID:  randomHex(8),
		TraceFlags: "01",
	}
	if hasParent && parent.TraceID != "" {
		tc.TraceID = parent.TraceID
		tc.ParentSpanID = parent.SpanID
	}
	sp := &Span{
		client: c,
		ctx:    tc,
		name:   name,
		kind:   kind,
		start:  time.Now(),
		attrs:  map[string]any{"telemetry.sdk.language": "go"},
	}
	return ContextWithTrace(ctx, tc), sp
}

// InjectHeaders writes the W3C traceparent header from ctx into headers.
func InjectHeaders(ctx context.Context, headers http.Header) {
	if tc, ok := TraceFromContext(ctx); ok && headers != nil {
		headers.Set("traceparent", tc.String())
	}
}

// TraceDBQuery traces a database query CLIENT span.
func (c *Client) TraceDBQuery(ctx context.Context, dbSystem, op string, fn func(context.Context) error) error {
	childCtx, sp := c.StartSpan(ctx, op, SpanKindClient)
	sp.SetAttribute("db.system", dbSystem)
	sp.SetAttribute("db.operation", op)
	err := fn(childCtx)
	sp.RecordError(err)
	sp.End()
	return err
}

// TraceCacheOp traces a cache operation CLIENT span (e.g., redis, memcached).
func (c *Client) TraceCacheOp(ctx context.Context, cacheSystem, op string, fn func(context.Context) error) error {
	childCtx, sp := c.StartSpan(ctx, op, SpanKindClient)
	sp.SetAttribute("db.system", cacheSystem)
	sp.SetAttribute("cache.operation", op)
	err := fn(childCtx)
	sp.RecordError(err)
	sp.End()
	return err
}

// TraceMessaging traces a message broker PRODUCER or CONSUMER span.
func (c *Client) TraceMessaging(ctx context.Context, system, destination string, consumer bool, fn func(context.Context) error) error {
	kind := SpanKindProducer
	if consumer {
		kind = SpanKindConsumer
	}
	childCtx, sp := c.StartSpan(ctx, fmt.Sprintf("%s %s", system, destination), kind)
	sp.SetAttribute("messaging.system", system)
	sp.SetAttribute("messaging.destination.name", destination)
	err := fn(childCtx)
	sp.RecordError(err)
	sp.End()
	return err
}

// TraceHTTPCall traces an outgoing HTTP CLIENT request and propagates traceparent.
func (c *Client) TraceHTTPCall(ctx context.Context, req *http.Request) (*http.Response, error) {
	safeURL := SanitizeURL(req.URL.String())
	childCtx, sp := c.StartSpan(ctx, fmt.Sprintf("%s %s", req.Method, req.URL.Host), SpanKindClient)
	sp.SetAttribute("http.request.method", req.Method)
	sp.SetAttribute("url.full", safeURL)
	sp.SetAttribute("server.address", req.URL.Host)
	InjectHeaders(childCtx, req.Header)
	resp, err := c.cfg.HTTPClient.Do(req.WithContext(childCtx))
	if err != nil {
		sp.RecordError(err)
		sp.End()
		return nil, err
	}
	sp.SetAttribute("http.response.status_code", int64(resp.StatusCode))
	if resp.StatusCode >= 500 {
		sp.statusCode = 2
	}
	sp.End()
	return resp, nil
}

// HTTPMiddleware wraps a standard net/http handler.
func (c *Client) HTTPMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if incoming, ok := ParseTraceparent(r.Header.Get("traceparent")); ok {
			ctx = ContextWithTrace(ctx, incoming)
		}
		childCtx, sp := c.StartSpan(ctx, fmt.Sprintf("%s %s", r.Method, r.URL.Path), SpanKindServer)
		sp.SetAttribute("http.request.method", r.Method)
		sp.SetAttribute("http.route", r.URL.Path)
		sp.SetAttribute("url.full", SanitizeURL(r.URL.String()))
		w.Header().Set("x-ghost-trace-id", sp.TraceContext().TraceID)

		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		defer func() {
			sp.SetAttribute("http.response.status_code", int64(rec.status))
			if rec.status >= 500 {
				sp.statusCode = 2
			}
			sp.End()
		}()
		next.ServeHTTP(rec, r.WithContext(childCtx))
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (c *Client) enqueue(sp otlpSpan) {
	if !c.shouldSample() {
		return
	}
	var shouldFlush bool
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return
	}
	if len(c.queue) >= c.cfg.MaxQueueSize {
		c.queue = c.queue[1:]
		c.dropped++
	}
	c.queue = append(c.queue, sp)
	shouldFlush = len(c.queue) >= c.cfg.BatchSize
	c.mu.Unlock()
	if shouldFlush {
		go func() { _ = c.Flush(context.Background()) }()
	}
}

func (c *Client) flushLoop() {
	defer close(c.doneCh)
	ticker := time.NewTicker(c.cfg.FlushInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			_ = c.Flush(context.Background())
		case <-c.stopCh:
			_ = c.Flush(context.Background())
			return
		}
	}
}

// Flush sends all buffered spans to /api/v1/otel/v1/traces with bounded retries.
func (c *Client) Flush(ctx context.Context) error {
	c.mu.Lock()
	if len(c.queue) == 0 {
		c.mu.Unlock()
		return nil
	}
	batch := make([]otlpSpan, len(c.queue))
	copy(batch, c.queue)
	c.queue = c.queue[:0]
	c.mu.Unlock()

	if c.cfg.Disabled {
		return nil
	}

	resAttrs := map[string]any{
		"service.name":                c.cfg.ServiceName,
		"deployment.environment.name": c.cfg.Environment,
		"telemetry.sdk.language":      "go",
		"telemetry.sdk.name":          "ghost-request-go",
	}
	if c.cfg.ServiceNamespace != "" {
		resAttrs["service.namespace"] = c.cfg.ServiceNamespace
	}
	if c.cfg.ServiceVersion != "" {
		resAttrs["service.version"] = c.cfg.ServiceVersion
	}
	if c.cfg.ServiceInstanceID != "" {
		resAttrs["service.instance.id"] = c.cfg.ServiceInstanceID
	}

	payload := map[string]any{
		"resourceSpans": []map[string]any{
			{
				"resource":   map[string]any{"attributes": encodeAttrs(resAttrs)},
				"scopeSpans": []map[string]any{{"scope": map[string]any{"name": "ghost-request-go"}, "spans": batch}},
			},
		},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	endpoint := c.cfg.Endpoint + "/api/v1/otel/v1/traces"
	var lastErr error
	for attempt := 0; attempt <= c.cfg.MaxRetries; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-api-key", c.cfg.APIKey)

		resp, err := c.cfg.HTTPClient.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				return nil
			}
			lastErr = fmt.Errorf("ghostrequest: OTLP export failed with HTTP %d", resp.StatusCode)
			if resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != 429 {
				return lastErr
			}
		} else {
			lastErr = err
		}
		if attempt < c.cfg.MaxRetries {
			time.Sleep(time.Duration(attempt+1) * 150 * time.Millisecond)
		}
	}
	return lastErr
}

// Shutdown stops the background flusher and drains queued spans.
func (c *Client) Shutdown(ctx context.Context) error {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return nil
	}
	c.closed = true
	close(c.stopCh)
	c.mu.Unlock()

	select {
	case <-c.doneCh:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func encodeAttrs(attrs map[string]any) []otlpKeyValue {
	if len(attrs) == 0 {
		return nil
	}
	out := make([]otlpKeyValue, 0, len(attrs))
	for k, v := range attrs {
		if isSensitiveKey(k) {
			s := "[REDACTED]"
			out = append(out, otlpKeyValue{Key: k, Value: otlpAnyValue{StringValue: &s}})
			continue
		}
		switch tv := sanitizeAttrValue(v, 0).(type) {
		case nil:
			continue
		case string:
			s := tv
			out = append(out, otlpKeyValue{Key: k, Value: otlpAnyValue{StringValue: &s}})
		case int:
			i := int64(tv)
			out = append(out, otlpKeyValue{Key: k, Value: otlpAnyValue{IntValue: &i}})
		case int64:
			i := tv
			out = append(out, otlpKeyValue{Key: k, Value: otlpAnyValue{IntValue: &i}})
		case bool:
			b := tv
			out = append(out, otlpKeyValue{Key: k, Value: otlpAnyValue{BoolValue: &b}})
		case map[string]any, []any:
			b, err := json.Marshal(tv)
			var s string
			if err != nil {
				s = RedactString(fmt.Sprintf("%v", tv))
			} else {
				s = RedactString(string(b))
			}
			out = append(out, otlpKeyValue{Key: k, Value: otlpAnyValue{StringValue: &s}})
		default:
			s := RedactString(fmt.Sprintf("%v", tv))
			out = append(out, otlpKeyValue{Key: k, Value: otlpAnyValue{StringValue: &s}})
		}
	}
	return out
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func isAllZero(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] != '0' {
			return false
		}
	}
	return true
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	return ""
}
