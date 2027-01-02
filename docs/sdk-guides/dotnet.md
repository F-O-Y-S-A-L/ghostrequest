# .NET SDK (`GhostRequest`)

**Version**: `0.1.0-beta.1` · **Target framework**: `net8.0` · **External dependencies**: zero · **Status**: Source prepared; **not compiled or executed locally** (.NET SDK is not installed in the AI Studio container; CI job `sdk-dotnet` is configured in `.github/workflows/ci.yml`).

> **Package ID note**: `PackageId` is `GhostRequest` (project file: `packages/sdk-dotnet/GhostRequest.Sdk.csproj`). Confirm live availability of `GhostRequest` on [nuget.org](https://www.nuget.org/packages/GhostRequest) before pushing.

---

## 1. Overview

Zero-dependency `.NET 8.0` SDK exporting **OTLP/HTTP JSON** traces directly to `POST /api/v1/otel/v1/traces` with W3C `traceparent` parsing, URL sanitization, recursive secret redaction, background `Timer` batching, retries, and `IAsyncDisposable` graceful shutdown.

## 2. Requirements

- `.NET 8.0` SDK/runtime (`net8.0`)

## 3. Installation

### Once published to NuGet

```bash
dotnet add package GhostRequest --prerelease
# or exact beta version:
dotnet add package GhostRequest --version 0.1.0-beta.1
```

### Local project reference (beta testing)

```bash
dotnet add reference ../path/to/packages/sdk-dotnet/GhostRequest.Sdk.csproj
```

## 4. Environment Configuration

```bash
GHOST_REQUEST_API_KEY=gr_YOUR_PREFIX_YOUR_SECRET
GHOST_REQUEST_ENDPOINT=https://ghostrequest-backend.vercel.app
GHOST_REQUEST_SERVICE_NAME=dotnet-api
GHOST_REQUEST_SERVICE_NAMESPACE=commerce
GHOST_REQUEST_SERVICE_VERSION=1.0.0
GHOST_REQUEST_SERVICE_INSTANCE_ID=pod-1
GHOST_REQUEST_ENVIRONMENT=production
GHOST_REQUEST_SAMPLE_RATE=1.0
```

Also recognizes `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_SERVICE_NAME` as fallbacks.

## 5. Initialization

```csharp
using GhostRequest;

await using var client = new GhostRequestClient(GhostRequestOptions.FromEnvironment());
```

## 6. Automatic vs. Manual Instrumentation

| Capability | Mode | API / Alternative |
| --- | --- | --- |
| Recording spans | Manual | `client.RecordSpan(...)` |
| W3C `traceparent` parsing | Helper | `GhostRequestClient.ParseTraceparent(header)` |
| URL & secret sanitization | Helpers | `GhostRequestClient.SanitizeUrl(url)`, `RedactString(val)` |
| ASP.NET Core / Worker auto-instrumentation | Official OTel .NET | `OpenTelemetry.Exporter.OpenTelemetryProtocol` → Collector or OTLP/HTTP JSON |

## 7. Quickstart Example

File: `Program.cs`

```csharp
using GhostRequest;

await using var client = new GhostRequestClient(GhostRequestOptions.FromEnvironment());

var start = DateTimeOffset.UtcNow;
var trace = GhostRequestClient.ParseTraceparent(incomingTraceparentHeader);
var safeUrl = GhostRequestClient.SanitizeUrl("https://api.example.com/orders?token=secret");
var end = DateTimeOffset.UtcNow;

client.RecordSpan(
    name: "GET /orders",
    spanKind: 2, // SERVER
    start: start,
    end: end,
    context: trace,
    isError: false,
    errorMessage: null,
    attributes: new Dictionary<string, object?>
    {
        ["http.request.method"] = "GET",
        ["http.response.status_code"] = 200,
        ["url.full"] = safeUrl,
    }
);

await client.FlushAsync();
```

> **Note**: Not compiled or executed locally because `dotnet` is not installed in this container.

## 8. Framework Integrations

Compatible with **ASP.NET Core**, **Minimal APIs**, and **Worker Services** (register `GhostRequestClient` as a singleton implementing `IAsyncDisposable`), or pair with official OpenTelemetry .NET SDK exporting to the bundled Collector. See [Other Frameworks](../integrations/other-frameworks.md).

## 9. Manual Spans

Exact signature in `packages/sdk-dotnet/GhostRequestClient.cs`:

```csharp
public void RecordSpan(
    string name,
    int spanKind,
    DateTimeOffset start,
    DateTimeOffset end,
    TraceContext? context = null,
    bool isError = false,
    string? errorMessage = null,
    IDictionary<string, object?>? attributes = null)
```

## 10. Context Propagation (W3C `traceparent`)

`GhostRequestClient.ParseTraceparent(string? header)` returns `TraceContext?` with `.ToTraceparent()`.

## 11. Structured Logging

`packages/sdk-dotnet` exports **traces only**. For .NET logs/metrics, use `OpenTelemetry.Exporter.OpenTelemetryProtocol` via OTLP/HTTP JSON or the bundled Collector.

## 12. Error Capture

Pass `isError: true` and `errorMessage` to `RecordSpan(...)` to set OTLP status `code: 2`.

## 13. Privacy & Redaction

- Normalizes keys (`Trim().ToLowerInvariant().Replace('-', '_')`) against all 21 sensitive keys.
- Scrubs `Bearer ...`, `gr_...`, `sk_live_`, `sk_test_`, `sk-`, `ghp_`, `AIza` across **all** attribute serialization paths (strings, dictionaries, enumerables, and fallback `ToString()`).
- Recursive sanitization capped at depth `6` and `50` items per enumerable.
- `SanitizeUrl()` redacts sensitive query parameters and removes `#fragment`.

## 14. Configuration Reference

Source: `packages/sdk-dotnet/GhostRequestClient.cs` (`GhostRequestOptions` record).

| Property | Type | Default | Env Fallback (`FromEnvironment()`) |
| --- | --- | --- | --- |
| `ApiKey` | `string` | `""` *(required)* | `GHOST_REQUEST_API_KEY` |
| `Endpoint` | `string` | `"https://ghostrequest-backend.vercel.app"` | `GHOST_REQUEST_ENDPOINT`, `OTEL_EXPORTER_OTLP_ENDPOINT` |
| `ServiceName` | `string` | `"dotnet-service"` | `GHOST_REQUEST_SERVICE_NAME`, `OTEL_SERVICE_NAME` |
| `ServiceNamespace` | `string?` | `null` | `GHOST_REQUEST_SERVICE_NAMESPACE` |
| `ServiceVersion` | `string?` | `null` | `GHOST_REQUEST_SERVICE_VERSION` |
| `ServiceInstanceId` | `string?` | `null` | `GHOST_REQUEST_SERVICE_INSTANCE_ID` |
| `Environment` | `string` | `"production"` | `GHOST_REQUEST_ENVIRONMENT` |
| `SampleRate` | `double` | `1.0` | `GHOST_REQUEST_SAMPLE_RATE` |
| `BatchSize` | `int` | `50` | — |
| `MaxQueueSize` | `int` | `1000` | — |
| `FlushInterval` | `TimeSpan` | `5s` | — |
| `RequestTimeout` | `TimeSpan` | `5s` | — |
| `MaxRetries` | `int` | `3` | — |

## 15. Flushing & Graceful Shutdown

- Background `System.Threading.Timer` flushes every `FlushInterval`.
- Call `await client.FlushAsync(ct)` manually or dispose with `await using` (`DisposeAsync()` stops the timer and drains queued spans).

## 16. Verifying Telemetry in Dashboard

Inspect `https://ghostrequest.vercel.app/#/traces` filtered by your project and `ServiceName`.

## 17. Delivery Guarantees & Resource Bounds

- Bounded `ConcurrentQueue` capped at `MaxQueueSize` (drops oldest).
- At-least-once HTTP export with retries on network errors, `429`, and `5xx`.

## 18. Troubleshooting

- **`ArgumentException: GhostRequest ApiKey is required.`**: Set `GHOST_REQUEST_API_KEY`.
- **`415 Unsupported Media Type`** (with official OTel .NET SDK): Set `OtlpExportProtocol.HttpProtobuf` through the Collector (the backend accepts `http/json` directly only).

## 19. Known Limitations

- Exports traces only (no logs/metrics API or built-in ASP.NET Core middleware package yet).
- Only `net8.0` is configured in `GhostRequest.Sdk.csproj`.
- Not yet compiled/executed locally (CI pending); NuGet publication pending.

## 20. Running SDK Tests (With .NET 8 SDK Installed)

```bash
cd packages/sdk-dotnet
dotnet test tests/GhostRequest.Sdk.Tests.csproj --verbosity normal
dotnet pack GhostRequest.Sdk.csproj -c Release -o ./artifacts
```

## 21. Related Docs

- [Other Frameworks](../integrations/other-frameworks.md) · [Multi-Language OTel Guide](../MULTI_LANGUAGE_INTEGRATIONS.md)
