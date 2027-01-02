# GhostRequest .NET SDK (`GhostRequest`)

Zero-dependency `.NET 8.0` SDK exporting OTLP/HTTP JSON traces to Ghost Request with W3C `traceparent` propagation, URL sanitization, secret redaction, batching, and graceful `IAsyncDisposable` shutdown.

> **Full Guide**: [`docs/sdk-guides/dotnet.md`](../../docs/sdk-guides/dotnet.md)
>
> **Verification status**: Source prepared; **not compiled or executed in the AI Studio workspace** because the .NET SDK (`dotnet`) is not installed in this container. Wired to run `dotnet test` in `.github/workflows/ci.yml`.
>
> **Package ID note**: `PackageId` is configured as `GhostRequest` (project file remains `GhostRequest.Sdk.csproj` to preserve existing project references). Verify live availability of `GhostRequest` on [nuget.org](https://www.nuget.org/packages/GhostRequest) before pushing.

## Installation (Once Published to NuGet)

```bash
# Public beta release
dotnet add package GhostRequest --prerelease
# Or pin exact beta version:
dotnet add package GhostRequest --version 0.1.0-beta.1
```

## Quickstart

```csharp
using GhostRequest;

await using var client = new GhostRequestClient(GhostRequestOptions.FromEnvironment());

var trace = GhostRequestClient.ParseTraceparent(incomingTraceparentHeader);
var safeUrl = GhostRequestClient.SanitizeUrl(requestUrl);
```

## Target Framework

- `net8.0` (only target framework currently configured and tested in CI).

## Build, Test & Pack

```bash
dotnet test tests/GhostRequest.Sdk.Tests.csproj --verbosity normal
dotnet pack GhostRequest.Sdk.csproj -c Release -o ./artifacts
```
