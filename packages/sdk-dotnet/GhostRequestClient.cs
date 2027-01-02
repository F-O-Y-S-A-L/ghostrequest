using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace GhostRequest;

public sealed record GhostRequestOptions
{
    public string ApiKey { get; init; } = "";
    public string Endpoint { get; init; } = "https://ghostrequest-backend.vercel.app";
    public string ServiceName { get; init; } = "dotnet-service";
    public string? ServiceNamespace { get; init; }
    public string? ServiceVersion { get; init; }
    public string? ServiceInstanceId { get; init; }
    public string Environment { get; init; } = "production";
    public double SampleRate { get; init; } = 1.0;
    public int BatchSize { get; init; } = 50;
    public int MaxQueueSize { get; init; } = 1000;
    public TimeSpan FlushInterval { get; init; } = TimeSpan.FromSeconds(5);
    public TimeSpan RequestTimeout { get; init; } = TimeSpan.FromSeconds(5);
    public int MaxRetries { get; init; } = 3;

public static GhostRequestOptions FromEnvironment() => new()
{
    ApiKey = System.Environment.GetEnvironmentVariable("GHOST_REQUEST_API_KEY")?.Trim() ?? "",
    Endpoint = (System.Environment.GetEnvironmentVariable("GHOST_REQUEST_ENDPOINT")
        ?? System.Environment.GetEnvironmentVariable("OTEL_EXPORTER_OTLP_ENDPOINT")
        ?? "https://ghostrequest-backend.vercel.app").TrimEnd('/'),
    ServiceName = System.Environment.GetEnvironmentVariable("GHOST_REQUEST_SERVICE_NAME")
        ?? System.Environment.GetEnvironmentVariable("OTEL_SERVICE_NAME")
        ?? "dotnet-service",
    ServiceNamespace = System.Environment.GetEnvironmentVariable("GHOST_REQUEST_SERVICE_NAMESPACE"),
    ServiceVersion = System.Environment.GetEnvironmentVariable("GHOST_REQUEST_SERVICE_VERSION"),
    ServiceInstanceId = System.Environment.GetEnvironmentVariable("GHOST_REQUEST_SERVICE_INSTANCE_ID"),
    Environment = (System.Environment.GetEnvironmentVariable("GHOST_REQUEST_ENVIRONMENT") ?? "production").ToLowerInvariant(),
    SampleRate = double.TryParse(System.Environment.GetEnvironmentVariable("GHOST_REQUEST_SAMPLE_RATE"), out var r) ? r : 1.0,
};
}

public sealed record TraceContext(string TraceId, string SpanId, string? ParentSpanId, string TraceFlags = "01")
{
    public string ToTraceparent() => $"00-{TraceId}-{SpanId}-{TraceFlags}";
}

public sealed class GhostRequestClient : IAsyncDisposable
{
    private static readonly Regex TraceparentRegex = new(
        @"^([0-9a-fA-F]{2})-([0-9a-fA-F]{32})-([0-9a-fA-F]{16})-([0-9a-fA-F]{2})$",
        RegexOptions.Compiled);
    private static readonly Regex SecretValueRegex = new(
        @"(Bearer\s+[A-Za-z0-9._\-~+/]+=*|\bgr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}\b|\b(?:sk_live_|sk_test_|sk-|ghp_|AIza)[A-Za-z0-9_-]{12,}\b)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly HashSet<string> SensitiveKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "password", "passwd", "secret", "client_secret", "private_key",
        "token", "api_key", "apikey", "authorization", "cookie", "set_cookie",
        "x_api_key", "access_token", "refresh_token", "id_token",
        "session", "sessionid", "sig", "signature", "auth", "code"
    };

    private static bool IsSensitiveKey(string? key)
    {
        if (string.IsNullOrWhiteSpace(key)) return false;
        var norm = key.Trim().ToLowerInvariant().Replace('-', '_');
        return SensitiveKeys.Contains(norm);
    }

    private static object? SanitizeValue(object? value, int depth = 0)
    {
        if (depth > 6) return "[TRUNCATED]";
        if (value is null) return null;
        if (value is string s) return RedactString(s);
        if (value is bool or int or long or short or byte or uint or ulong or double or float or decimal)
            return value;
        if (value is System.Collections.IDictionary dict)
        {
            var cleaned = new Dictionary<string, object?>();
            foreach (System.Collections.DictionaryEntry entry in dict)
            {
                var ek = entry.Key?.ToString() ?? "";
                cleaned[ek] = IsSensitiveKey(ek) ? "[REDACTED]" : SanitizeValue(entry.Value, depth + 1);
            }
            return cleaned;
        }
        if (value is System.Collections.IEnumerable seq)
        {
            var items = new List<object?>();
            var count = 0;
            foreach (var item in seq)
            {
                if (count++ >= 50) break;
                items.Add(SanitizeValue(item, depth + 1));
            }
            return items;
        }
        return RedactString(value.ToString());
    }

    private readonly GhostRequestOptions _options;
    private readonly HttpClient _http;
    private readonly ConcurrentQueue<Dictionary<string, object?>> _queue = new();
    private readonly Timer _timer;
    private volatile bool _closed;

    public GhostRequestClient(GhostRequestOptions options, HttpClient? httpClient = null)
    {
        if (string.IsNullOrWhiteSpace(options.ApiKey))
            throw new ArgumentException("GhostRequest ApiKey is required.", nameof(options));
        if (options.SampleRate is < 0.0 or > 1.0)
            throw new ArgumentOutOfRangeException(nameof(options), "SampleRate must be between 0.0 and 1.0.");

        _options = options;
        _http = httpClient ?? new HttpClient { Timeout = options.RequestTimeout };
        _timer = new Timer(_ => _ = FlushAsync(), null, options.FlushInterval, options.FlushInterval);
    }

    public static TraceContext? ParseTraceparent(string? header)
    {
        if (string.IsNullOrWhiteSpace(header)) return null;
        var match = TraceparentRegex.Match(header.Trim());
        if (!match.Success) return null;
        var version = match.Groups[1].Value.ToLowerInvariant();
        var tid = match.Groups[2].Value.ToLowerInvariant();
        var sid = match.Groups[3].Value.ToLowerInvariant();
        var flags = match.Groups[4].Value.ToLowerInvariant();
        if (version == "ff" || tid.All(c => c == '0') || sid.All(c => c == '0')) return null;
        return new TraceContext(tid, RandomHex(8), sid, flags);
    }

    public static string RedactString(string? input) =>
        string.IsNullOrEmpty(input) ? "" : SecretValueRegex.Replace(input, "[REDACTED]");

    public static string SanitizeUrl(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl)) return "/";
        if (!Uri.TryCreate(rawUrl, UriKind.RelativeOrAbsolute, out var uri))
            return RedactString(rawUrl);
        if (!uri.IsAbsoluteUri) return RedactString(rawUrl.Split('#')[0]);
        var queryPairs = new List<string>();
        if (!string.IsNullOrEmpty(uri.Query))
        {
            foreach (var part in uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                var kv = part.Split('=', 2);
                var k = kv[0];
                queryPairs.Add(IsSensitiveKey(k) ? $"{k}=[REDACTED]" : RedactString(part));
            }
        }
        var baseUrl = $"{uri.Scheme}://{uri.Authority}{uri.AbsolutePath}";
        return RedactString(queryPairs.Count > 0 ? $"{baseUrl}?{string.Join("&", queryPairs)}" : baseUrl);
    }

    public void RecordSpan(
        string name,
        int spanKind,
        DateTimeOffset start,
        DateTimeOffset end,
        TraceContext? context = null,
        bool isError = false,
        string? errorMessage = null,
        IDictionary<string, object?>? attributes = null)
    {
        if (_closed || !ShouldSample()) return;
        var ctx = context ?? new TraceContext(RandomHex(16), RandomHex(8), null);
        var attrs = new Dictionary<string, object?> { ["telemetry.sdk.language"] = "dotnet" };
        if (attributes != null)
        {
            foreach (var (k, v) in attributes)
            {
                attrs[k] = IsSensitiveKey(k) ? "[REDACTED]" : SanitizeValue(v, 0);
            }
        }

        var span = new Dictionary<string, object?>
        {
            ["traceId"] = ctx.TraceId,
            ["spanId"] = ctx.SpanId,
            ["name"] = RedactString(name),
            ["kind"] = spanKind,
            ["startTimeUnixNano"] = (start.ToUnixTimeMilliseconds() * 1_000_000L).ToString(),
            ["endTimeUnixNano"] = (Math.Max(start.ToUnixTimeMilliseconds(), end.ToUnixTimeMilliseconds()) * 1_000_000L).ToString(),
            ["attributes"] = EncodeAttrs(attrs),
        };
        if (!string.IsNullOrEmpty(ctx.ParentSpanId)) span["parentSpanId"] = ctx.ParentSpanId;
        if (isError)
            span["status"] = new Dictionary<string, object?> { ["code"] = 2, ["message"] = RedactString(errorMessage ?? name) };

        while (_queue.Count >= _options.MaxQueueSize) _queue.TryDequeue(out _);
        _queue.Enqueue(span);
        if (_queue.Count >= _options.BatchSize) _ = FlushAsync();
    }

    public async Task<bool> FlushAsync(CancellationToken ct = default)
    {
        var batch = new List<Dictionary<string, object?>>();
        while (_queue.TryDequeue(out var item)) batch.Add(item);
        if (batch.Count == 0) return true;

        var resAttrs = new Dictionary<string, object?>
        {
            ["service.name"] = _options.ServiceName,
            ["deployment.environment.name"] = _options.Environment,
            ["telemetry.sdk.language"] = "dotnet",
            ["telemetry.sdk.name"] = "ghost-request-dotnet",
        };
        if (!string.IsNullOrWhiteSpace(_options.ServiceNamespace)) resAttrs["service.namespace"] = _options.ServiceNamespace;
        if (!string.IsNullOrWhiteSpace(_options.ServiceVersion)) resAttrs["service.version"] = _options.ServiceVersion;
        if (!string.IsNullOrWhiteSpace(_options.ServiceInstanceId)) resAttrs["service.instance.id"] = _options.ServiceInstanceId;

        var payload = new
        {
            resourceSpans = new[]
            {
                new
                {
                    resource = new { attributes = EncodeAttrs(resAttrs) },
                    scopeSpans = new[] { new { scope = new { name = "ghost-request-dotnet" }, spans = batch } }
                }
            }
        };
        var json = JsonSerializer.Serialize(payload);
        var url = $"{_options.Endpoint.TrimEnd('/')}/api/v1/otel/v1/traces";

        for (var attempt = 0; attempt <= _options.MaxRetries; attempt++)
        {
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, url)
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json")
                };
                req.Headers.Add("x-api-key", _options.ApiKey);
                using var res = await _http.SendAsync(req, ct).ConfigureAwait(false);
                var code = (int)res.StatusCode;
                if (code is >= 200 and < 300) return true;
                if (code is >= 400 and < 500 && code != 429) return false;
            }
            catch
            {
                // Never crash instrumented application due to telemetry failure.
            }
            if (attempt < _options.MaxRetries)
                await Task.Delay(TimeSpan.FromMilliseconds(150 * (attempt + 1)), ct).ConfigureAwait(false);
        }
        return false;
    }

    public async ValueTask DisposeAsync()
    {
        _closed = true;
        await _timer.DisposeAsync().ConfigureAwait(false);
        await FlushAsync().ConfigureAwait(false);
    }

    private bool ShouldSample() =>
        _options.SampleRate >= 1.0 || (_options.SampleRate > 0.0 && Random.Shared.NextDouble() < _options.SampleRate);

    private static List<object> EncodeAttrs(IDictionary<string, object?> raw)
    {
        var list = new List<object>(raw.Count);
        foreach (var (k, v) in raw)
        {
            if (v is null) continue;
            if (IsSensitiveKey(k))
            {
                list.Add(new { key = k, value = new { stringValue = "[REDACTED]" } });
                continue;
            }
            var sanitized = SanitizeValue(v, 0);
            if (sanitized is null) continue;
            if (sanitized is int i) list.Add(new { key = k, value = new { intValue = i } });
            else if (sanitized is long l) list.Add(new { key = k, value = new { intValue = l } });
            else if (sanitized is bool b) list.Add(new { key = k, value = new { boolValue = b } });
            else if (sanitized is IDictionary<string, object?> || sanitized is List<object?>)
                list.Add(new { key = k, value = new { stringValue = RedactString(JsonSerializer.Serialize(sanitized)) } });
            else
                list.Add(new { key = k, value = new { stringValue = RedactString(sanitized.ToString()) } });
        }
        return list;
    }

    private static string RandomHex(int byteLen)
    {
        var buf = new byte[byteLen];
        RandomNumberGenerator.Fill(buf);
        return Convert.ToHexString(buf).ToLowerInvariant();
    }
}
