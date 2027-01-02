# GhostRequest PHP SDK (`ghost-request/sdk-php`)

Zero-dependency PHP `8.1+` SDK exporting OTLP/HTTP JSON traces to Ghost Request. Compatible with Laravel, Symfony, CodeIgniter, and plain PHP services.

> **Full Guide**: [`docs/sdk-guides/php.md`](../../docs/sdk-guides/php.md)
>
> **Verification status**: Source prepared; **not linted or executed in the AI Studio workspace** because PHP / Composer / PHPUnit are not installed in this container. Wired to run `php -l` and `phpunit` in `.github/workflows/ci.yml`.

## Installation (Once Published to Packagist)

```bash
# Public beta release
composer require ghost-request/sdk-php:^0.1@beta
# Or exact beta version:
composer require ghost-request/sdk-php:0.1.0-beta.1
```

## Quickstart

```php
<?php

declare(strict_types=1);

use GhostRequest\GhostRequestClient;

$client = GhostRequestClient::fromEnv();
$trace = GhostRequestClient::parseTraceparent($_SERVER['HTTP_TRACEPARENT'] ?? null);
$safeUrl = GhostRequestClient::sanitizeUrl($_SERVER['REQUEST_URI'] ?? '/');
```

## Requirements

- PHP `>= 8.1`
- `ext-json`
- `ext-curl`

## Run Tests

```bash
composer install
composer test
```
