<?php

declare(strict_types=1);

namespace GhostRequest;

/**
 * Zero-dependency GhostRequest PHP 8.1+ SDK exporting OTLP/HTTP JSON.
 * Compatible with Laravel, Symfony, CodeIgniter, and plain PHP services.
 */
final class GhostRequestClient
{
    private const SENSITIVE_KEYS = [
        'password', 'passwd', 'secret', 'client_secret', 'private_key',
        'token', 'api_key', 'apikey', 'authorization', 'cookie', 'set_cookie',
        'x_api_key', 'access_token', 'refresh_token', 'id_token',
        'session', 'sessionid', 'sig', 'signature', 'auth', 'code',
    ];

    private static function isSensitiveKey(string $key): bool
    {
        $norm = str_replace('-', '_', strtolower(trim($key)));
        return in_array($norm, self::SENSITIVE_KEYS, true);
    }

    private static function sanitizeValue(mixed $value, int $depth = 0): mixed
    {
        if ($depth > 6) {
            return '[TRUNCATED]';
        }
        if ($value === null || is_int($value) || is_float($value) || is_bool($value)) {
            return $value;
        }
        if (is_string($value)) {
            return self::redactString($value);
        }
        if (is_array($value)) {
            $cleaned = [];
            $count = 0;
            foreach ($value as $k => $v) {
                if ($count++ >= 50) {
                    break;
                }
                if (is_string($k) && self::isSensitiveKey($k)) {
                    $cleaned[$k] = '[REDACTED]';
                } else {
                    $cleaned[$k] = self::sanitizeValue($v, $depth + 1);
                }
            }
            return $cleaned;
        }
        if (is_object($value)) {
            if ($value instanceof \Stringable || method_exists($value, '__toString')) {
                return self::redactString((string) $value);
            }
            $vars = get_object_vars($value);
            return self::sanitizeValue($vars, $depth + 1);
        }
        return self::redactString((string) $value);
    }

    /** @var array<int, array<string, mixed>> */
    private array $queue = [];

    public function __construct(
        private readonly string $apiKey,
        private readonly string $endpoint = 'https://ghostrequest-backend.vercel.app',
        private readonly string $serviceName = 'php-service',
        private readonly ?string $serviceNamespace = null,
        private readonly ?string $serviceVersion = null,
        private readonly ?string $serviceInstanceId = null,
        private readonly string $environment = 'production',
        private readonly float $sampleRate = 1.0,
        private readonly int $batchSize = 50,
        private readonly int $maxQueueSize = 1000,
        private readonly int $timeoutSeconds = 5,
        private readonly int $maxRetries = 2,
    ) {
        if (trim($this->apiKey) === '') {
            throw new \InvalidArgumentException('GhostRequest apiKey is required.');
        }
        if ($this->sampleRate < 0.0 || $this->sampleRate > 1.0) {
            throw new \InvalidArgumentException('sampleRate must be between 0.0 and 1.0.');
        }
    }

    public static function fromEnv(): self
    {
        $rateRaw = getenv('GHOST_REQUEST_SAMPLE_RATE');
        return new self(
            apiKey: (string) (getenv('GHOST_REQUEST_API_KEY') ?: ''),
            endpoint: rtrim((string) (getenv('GHOST_REQUEST_ENDPOINT') ?: getenv('OTEL_EXPORTER_OTLP_ENDPOINT') ?: 'https://ghostrequest-backend.vercel.app'), '/'),
            serviceName: (string) (getenv('GHOST_REQUEST_SERVICE_NAME') ?: getenv('OTEL_SERVICE_NAME') ?: 'php-service'),
            serviceNamespace: ($ns = getenv('GHOST_REQUEST_SERVICE_NAMESPACE')) ? trim($ns) : null,
            serviceVersion: ($v = getenv('GHOST_REQUEST_SERVICE_VERSION')) ? trim($v) : null,
            serviceInstanceId: ($i = getenv('GHOST_REQUEST_SERVICE_INSTANCE_ID')) ? trim($i) : null,
            environment: strtolower((string) (getenv('GHOST_REQUEST_ENVIRONMENT') ?: 'production')),
            sampleRate: ($rateRaw !== false && $rateRaw !== '') ? (float) $rateRaw : 1.0,
        );
    }

    /** @return array{traceId: string, spanId: string, parentSpanId: string, traceFlags: string}|null */
    public static function parseTraceparent(?string $header): ?array
    {
        if ($header === null || trim($header) === '') {
            return null;
        }
        if (!preg_match('/^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i', trim($header), $m)) {
            return null;
        }
        $ver = strtolower($m[1]);
        $tid = strtolower($m[2]);
        $sid = strtolower($m[3]);
        $flags = strtolower($m[4]);
        if ($ver === 'ff' || preg_match('/^0+$/', $tid) || preg_match('/^0+$/', $sid)) {
            return null;
        }
        return [
            'traceId' => $tid,
            'spanId' => bin2hex(random_bytes(8)),
            'parentSpanId' => $sid,
            'traceFlags' => $flags,
        ];
    }

    public static function redactString(string $value): string
    {
        $patterns = [
            '/Bearer\s+[A-Za-z0-9._\-~+\/]+=*/i',
            '/\bgr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}\b/',
            '/\b(?:sk_live_|sk_test_|sk-|ghp_|AIza)[A-Za-z0-9_-]{12,}\b/',
        ];
        return (string) preg_replace($patterns, '[REDACTED]', $value);
    }

    public static function sanitizeUrl(string $rawUrl): string
    {
        if (trim($rawUrl) === '') {
            return '/';
        }
        $parts = parse_url($rawUrl);
        if ($parts === false) {
            return self::redactString($rawUrl);
        }
        $scheme = isset($parts['scheme']) ? $parts['scheme'] . '://' : '';
        $host = $parts['host'] ?? '';
        $port = isset($parts['port']) ? ':' . $parts['port'] : '';
        $path = $parts['path'] ?? '/';
        $query = '';
        if (!empty($parts['query'])) {
            parse_str($parts['query'], $params);
            foreach ($params as $k => $v) {
                if (self::isSensitiveKey((string) $k)) {
                    $params[$k] = '[REDACTED]';
                } elseif (is_string($v)) {
                    $params[$k] = self::redactString($v);
                } elseif (is_array($v)) {
                    $params[$k] = self::sanitizeValue($v, 1);
                }
            }
            $query = '?' . http_build_query($params);
        }
        return self::redactString($scheme . $host . $port . $path . $query);
    }

    /** @param array<string, mixed> $attributes */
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
    ): void {
        if ($this->sampleRate <= 0.0 || ($this->sampleRate < 1.0 && (mt_rand() / mt_getrandmax()) >= $this->sampleRate)) {
            return;
        }
        $attrs = array_merge(['telemetry.sdk.language' => 'php'], $attributes);
        $span = [
            'traceId' => $traceId ?? bin2hex(random_bytes(16)),
            'spanId' => $spanId ?? bin2hex(random_bytes(8)),
            'name' => self::redactString($name),
            'kind' => $spanKind,
            'startTimeUnixNano' => (string) $startNanos,
            'endTimeUnixNano' => (string) max($startNanos, $endNanos),
            'attributes' => self::encodeAttrs($attrs),
        ];
        if ($parentSpanId !== null && $parentSpanId !== '') {
            $span['parentSpanId'] = $parentSpanId;
        }
        if ($isError) {
            $span['status'] = [
                'code' => 2,
                'message' => self::redactString($errorMessage ?? $name),
            ];
        }
        if (count($this->queue) >= $this->maxQueueSize) {
            array_shift($this->queue);
        }
        $this->queue[] = $span;
        if (count($this->queue) >= $this->batchSize) {
            $this->flush();
        }
    }

    public function flush(): bool
    {
        if (empty($this->queue)) {
            return true;
        }
        $batch = $this->queue;
        $this->queue = [];

        $resAttrs = [
            'service.name' => $this->serviceName,
            'deployment.environment.name' => $this->environment,
            'telemetry.sdk.language' => 'php',
            'telemetry.sdk.name' => 'ghost-request-php',
        ];
        if ($this->serviceNamespace !== null) $resAttrs['service.namespace'] = $this->serviceNamespace;
        if ($this->serviceVersion !== null) $resAttrs['service.version'] = $this->serviceVersion;
        if ($this->serviceInstanceId !== null) $resAttrs['service.instance.id'] = $this->serviceInstanceId;

        $body = json_encode([
            'resourceSpans' => [[
                'resource' => ['attributes' => self::encodeAttrs($resAttrs)],
                'scopeSpans' => [['scope' => ['name' => 'ghost-request-php'], 'spans' => $batch]],
            ]],
        ]);
        if ($body === false) {
            return false;
        }

        $url = rtrim($this->endpoint, '/') . '/api/v1/otel/v1/traces';
        for ($attempt = 0; $attempt <= $this->maxRetries; $attempt++) {
            $ch = curl_init($url);
            if ($ch === false) {
                return false;
            }
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $body,
                CURLOPT_HTTPHEADER => [
                    'Content-Type: application/json',
                    'x-api-key: ' . $this->apiKey,
                ],
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => $this->timeoutSeconds,
            ]);
            curl_exec($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if ($status >= 200 && $status < 300) {
                return true;
            }
            if ($status >= 400 && $status < 500 && $status !== 429) {
                return false;
            }
            if ($attempt < $this->maxRetries) {
                usleep(150_000 * ($attempt + 1));
            }
        }
        return false;
    }

    /**
     * @param array<string, mixed> $raw
     * @return array<int, array<string, mixed>>
     */
    private static function encodeAttrs(array $raw): array
    {
        $out = [];
        foreach ($raw as $k => $v) {
            if ($v === null) continue;
            $keyStr = (string) $k;
            if (self::isSensitiveKey($keyStr)) {
                $out[] = ['key' => $keyStr, 'value' => ['stringValue' => '[REDACTED]']];
            } elseif (is_int($v)) {
                $out[] = ['key' => $keyStr, 'value' => ['intValue' => $v]];
            } elseif (is_bool($v)) {
                $out[] = ['key' => $keyStr, 'value' => ['boolValue' => $v]];
            } elseif (is_array($v) || is_object($v)) {
                $sanitized = self::sanitizeValue($v, 0);
                $encoded = is_string($sanitized) ? $sanitized : (json_encode($sanitized) ?: '[UNSERIALIZABLE]');
                $out[] = ['key' => $keyStr, 'value' => ['stringValue' => self::redactString($encoded)]];
            } else {
                $out[] = ['key' => $keyStr, 'value' => ['stringValue' => self::redactString((string) $v)]];
            }
        }
        return $out;
    }
}
