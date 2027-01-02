# PHP SDK (`ghost-request/sdk-php`)

**Target version**: `0.1.0-beta.1` · **PHP**: `>=8.1` (`ext-json`, `ext-curl`) · **Autoload**: PSR-4 `GhostRequest\` · **Status**: Source prepared; **not linted or executed locally** (PHP/Composer/PHPUnit are not installed in the AI Studio container; CI job `sdk-php` is configured in `.github/workflows/ci.yml`).

---

## 1. Overview

Zero-dependency PHP 8.1+ SDK exporting **OTLP/HTTP JSON** traces directly to `POST /api/v1/otel/v1/traces` using `ext-curl`, with W3C `traceparent` parsing, URL sanitization, recursive secret redaction, and bounded retries.

## 2. Requirements

- PHP `>= 8.1`
- `ext-json`
- `ext-curl`

## 3. Installation

### Once published to Packagist

```bash
composer require ghost-request/sdk-php:^0.1@beta
# or exact beta version:
composer require ghost-request/sdk-php:0.1.0-beta.1
```

### Local path repository (beta testing)

Add to your app's `composer.json`:

```json
{
  "repositories": [
    { "type": "path", "url": "../path/to/packages/sdk-php" }
  ],
  "require": {
    "ghost-request/sdk-php": "@dev"
  }
}
```

## 4. Environment Configuration

```bash
GHOST_REQUEST_API_KEY=gr_YOUR_PREFIX_YOUR_SECRET
GHOST_REQUEST_ENDPOINT=https://ghostrequest-backend.vercel.app
GHOST_REQUEST_SERVICE_NAME=php-api
GHOST_REQUEST_SERVICE_NAMESPACE=commerce
GHOST_REQUEST_SERVICE_VERSION=1.0.0
GHOST_REQUEST_SERVICE_INSTANCE_ID=web-01
GHOST_REQUEST_ENVIRONMENT=production
GHOST_REQUEST_SAMPLE_RATE=1.0
```

Also checks `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_SERVICE_NAME` as fallbacks.

## 5. Initialization

```php
<?php

declare(strict_types=1);

use GhostRequest\GhostRequestClient;

$client = GhostRequestClient::fromEnv();
```

## 6. Automatic vs. Manual Instrumentation

| Capability | Mode | API / Alternative |
| --- | --- | --- |
| Recording spans | Manual | `$client->recordSpan(...)` |
| Parsing incoming W3C `traceparent` | Helper | `GhostRequestClient::parseTraceparent(...)` |
| URL & secret sanitization | Helpers | `GhostRequestClient::sanitizeUrl(...)`, `redactString(...)` |
| Laravel / Symfony / CodeIgniter auto-instrumentation | PECL OpenTelemetry | Use PECL `opentelemetry` exporting to Collector or OTLP/HTTP JSON |

## 7. Quickstart Example

File: `index.php`

```php
<?php

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use GhostRequest\GhostRequestClient;

$client = GhostRequestClient::fromEnv();

$incoming = GhostRequestClient::parseTraceparent($_SERVER['HTTP_TRACEPARENT'] ?? null);
$safeUrl = GhostRequestClient::sanitizeUrl($_SERVER['REQUEST_URI'] ?? '/');

$startNs = (int) (microtime(true) * 1_000_000_000);
// ... handle request ...
$endNs = (int) (microtime(true) * 1_000_000_000);

$client->recordSpan(
    name: 'GET /orders',
    spanKind: 2, // SERVER
    startNanos: $startNs,
    endNanos: $endNs,
    traceId: $incoming['traceId'] ?? null,
    spanId: $incoming['spanId'] ?? null,
    parentSpanId: $incoming['parentSpanId'] ?? null,
    isError: false,
    attributes: [
        'http.request.method' => $_SERVER['REQUEST_METHOD'] ?? 'GET',
        'url.full' => $safeUrl,
        'http.response.status_code' => 200,
    ],
);

$client->flush();
```

> **Note**: Not linted or executed locally because PHP/Composer are not installed in this container.

## 8. Framework Integrations

Compatible with **Laravel**, **Symfony**, **CodeIgniter**, and plain PHP via middleware calling `recordSpan()` + `flush()`, or via PECL `opentelemetry` exporting through the bundled Collector. See [Other Frameworks](../integrations/other-frameworks.md).

## 9. Manual Spans

Exact signature in `packages/sdk-php/src/GhostRequestClient.php`:

```php
public function recordSpan(
    string $name,
    int $spanKind,
    int $startNanos,
    int $endNanos,
    ?string $traceId = null,
    ?string $spanId = null,
    ?string $parentSpanId = null,
    bool $isError = false,
    ?string $errorMessage = null,
    array $attributes = [],
): void
```

## 10. Context Propagation (W3C `traceparent`)

`GhostRequestClient::parseTraceparent(?string $header)` returns `['traceId', 'spanId', 'parentSpanId', 'traceFlags']` or `null`.

## 11. Structured Logging

`packages/sdk-php` exports **traces only**. Use Monolog + OpenTelemetry PHP logs exporter (via Collector or OTLP/HTTP JSON) for structured logs.

## 12. Error Capture

Pass `isError: true` and `errorMessage: $e->getMessage()` to `recordSpan()`.

## 13. Privacy & Redaction

- Normalizes keys (`str_replace('-', '_', strtolower(trim($key)))`) against all 21 sensitive keys (`x-api-key`, `x_api_key`, `set-cookie`, `set_cookie`, `authorization`, `password`, `token`, etc.).
- Scrubs `Bearer ...`, `gr_...`, `sk_live_`, `sk_test_`, `sk-`, `ghp_`, `AIza`.
- Recursively sanitizes nested arrays and objects (depth 6, max 50 entries).
- `sanitizeUrl()` redacts sensitive query parameters and inline secrets.

## 14. Configuration Reference

Source: `packages/sdk-php/src/GhostRequestClient.php`.

| Constructor Param | Type | Default | Env Fallback (`fromEnv()`) |
| --- | --- | --- | --- |
| `apiKey` | `string` | *(required)* | `GHOST_REQUEST_API_KEY` |
| `endpoint` | `string` | `'https://ghostrequest-backend.vercel.app'` | `GHOST_REQUEST_ENDPOINT`, `OTEL_EXPORTER_OTLP_ENDPOINT` |
| `serviceName` | `string` | `'php-service'` | `GHOST_REQUEST_SERVICE_NAME`, `OTEL_SERVICE_NAME` |
| `serviceNamespace` | `?string` | `null` | `GHOST_REQUEST_SERVICE_NAMESPACE` |
| `serviceVersion` | `?string` | `null` | `GHOST_REQUEST_SERVICE_VERSION` |
| `serviceInstanceId` | `?string` | `null` | `GHOST_REQUEST_SERVICE_INSTANCE_ID` |
| `environment` | `string` | `'production'` | `GHOST_REQUEST_ENVIRONMENT` |
| `sampleRate` | `float` | `1.0` | `GHOST_REQUEST_SAMPLE_RATE` |
| `batchSize` | `int` | `50` | — |
| `maxQueueSize` | `int` | `1000` | — |
| `timeoutSeconds` | `int` | `5` | — |
| `maxRetries` | `int` | `2` | — |

## 15. Flushing & Lifecycle

Always call `$client->flush()` at the end of the PHP request (or inside `register_shutdown_function(fn() => $client->flush())`) because PHP has no background flush thread.

## 16. Verifying Telemetry in Dashboard

Inspect `https://ghostrequest.vercel.app/#/traces` filtered by your project and `serviceName`.

## 17. Delivery Guarantees & Resource Bounds

- Bounded in-memory queue (`maxQueueSize`, default `1000`, drops oldest).
- Retries network/`429`/`5xx` up to `maxRetries` with linear backoff (`150ms * attempt`); permanent `4xx` responses return `false`.

## 18. Troubleshooting

- **`InvalidArgumentException: GhostRequest apiKey is required.`**: Set `GHOST_REQUEST_API_KEY`.
- **No spans appear**: Remember to call `$client->flush()` before the PHP request terminates.

## 19. Known Limitations

- Synchronous `curl` flush (no background worker thread).
- Traces only (no logs/metrics methods or built-in Laravel/Symfony service providers).
- Not yet linted/executed locally (CI pending); not yet published to Packagist.

## 20. Running SDK Tests (With PHP & Composer Installed)

```bash
cd packages/sdk-php
composer install
composer test
```

## 21. Related Docs

- [Other Frameworks](../integrations/other-frameworks.md) · [Multi-Language OTel Guide](../MULTI_LANGUAGE_INTEGRATIONS.md)
