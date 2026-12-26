import type {
  SanitizedErrorInfo,
  SanitizedRequestInfo,
  SanitizedResponseInfo,
} from './schemas/span.schema.js';

const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_PATTERNS = [
  'authorization',
  'cookie',
  'set-cookie',
  'password',
  'passwd',
  'secret',
  'token',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'api_key',
  'apikey',
  'x-api-key',
  'client_secret',
  'private_key',
  'credential',
  'session',
  'bearer',
  'ssn',
  'credit_card',
  'card_number',
  'cvv',
  'requestbody',
  'responsebody',
  'body',
  'headers',
];

const EXACT_SENSITIVE_KEYS = new Set(['env', 'dotenv', 'process_env']);

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'password',
  'passwd',
  'sig',
  'signature',
  'auth',
  'code',
  'session',
  'sessionid',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (EXACT_SENSITIVE_KEYS.has(lower)) return true;
  return SENSITIVE_KEY_PATTERNS.some(
    (pattern) => lower === pattern || lower.includes(pattern),
  );
}

export function redactStringSecrets(value: string, maxLength: number): string {
  let sanitized = value
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/gr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}/g, '[REDACTED_API_KEY]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    .replace(/\b(?:sk_live_|sk_test_|ghp_|AIza)[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_API_KEY]')
    .replace(
      /(password|passwd|secret|token|api[_-]?key)=([^&\s]+)/gi,
      '$1=[REDACTED]',
    );

  if (sanitized.length > maxLength) {
    sanitized = `${sanitized.slice(0, maxLength)}...[truncated]`;
  }
  return sanitized;
}

export function sanitizeUrl(rawUrl: string, maxLength = 2048): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '/';

  const isRelative = trimmed.startsWith('/');
  try {
    const parsed = isRelative
      ? new URL(trimmed, 'http://placeholder.local')
      : new URL(trimmed);

    if (!isRelative && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '[DISALLOWED_SCHEME]';
    }

    // Never retain URL credentials or fragments.
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';

    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) || isSensitiveKey(key)) {
        parsed.searchParams.set(key, REDACTED);
      }
    }

    const output = isRelative
      ? `${parsed.pathname}${parsed.search}`
      : parsed.toString();

    return redactStringSecrets(output, maxLength);
  } catch {
    return redactStringSecrets(trimmed.split('#')[0], maxLength);
  }
}

export function sanitizeMetadata(
  input: Record<string, unknown> | undefined | null,
  maxBytes = 16384,
): Record<string, unknown> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }

  const sanitizeValue = (value: unknown, depth: number): unknown => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'boolean' || typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string') {
      return redactStringSecrets(value, 512);
    }
    if (depth >= 4) {
      return '[MAX_DEPTH]';
    }
    if (Array.isArray(value)) {
      return value.slice(0, 25).map((item) => sanitizeValue(item, depth + 1));
    }
    if (typeof value === 'object') {
      const out: Record<string, unknown> = {};
      let count = 0;
      for (const [rawKey, val] of Object.entries(value as Record<string, unknown>)) {
        if (count >= 50) break;
        if (
          FORBIDDEN_KEYS.has(rawKey) ||
          rawKey.startsWith('$') ||
          rawKey.includes('.')
        ) {
          continue;
        }
        const key = rawKey.slice(0, 80);
        out[key] = isSensitiveKey(key) ? REDACTED : sanitizeValue(val, depth + 1);
        count += 1;
      }
      return out;
    }
    return String(value).slice(0, 128);
  };

  const sanitized = sanitizeValue(input, 0) as Record<string, unknown>;
  const serialized = JSON.stringify(sanitized);
  if (Buffer.byteLength(serialized, 'utf8') <= maxBytes) {
    return sanitized;
  }

  // Fallback: keep top-level primitive entries until budget is reached.
  const trimmed: Record<string, unknown> = {};
  let usedBytes = 2;
  for (const [key, val] of Object.entries(sanitized)) {
    const entrySize = Buffer.byteLength(JSON.stringify({ [key]: val }), 'utf8');
    if (usedBytes + entrySize > maxBytes - 40) {
      trimmed._truncated = true;
      break;
    }
    trimmed[key] = val;
    usedBytes += entrySize;
  }
  return trimmed;
}

export function sanitizeRequest(
  req: { method: string; route: string; url: string } | undefined | null,
): SanitizedRequestInfo | null {
  if (!req) return null;
  return {
    method: req.method.toUpperCase().trim().slice(0, 16),
    route: redactStringSecrets(req.route.trim(), 512),
    url: sanitizeUrl(req.url),
  };
}

export function sanitizeResponse(
  res: {
    statusCode: number;
    duration: number;
    outcome: SanitizedResponseInfo['outcome'];
  } | undefined | null,
): SanitizedResponseInfo | null {
  if (!res) return null;
  return {
    statusCode: res.statusCode,
    duration: res.duration,
    outcome: res.outcome,
  };
}

export function sanitizeError(
  err: { name: string; message: string; stackTrace?: string } | undefined | null,
  maxStackTraceChars = 4096,
): SanitizedErrorInfo | null {
  if (!err) return null;
  const out: SanitizedErrorInfo = {
    name: err.name.trim().slice(0, 128),
    message: redactStringSecrets(err.message.trim(), 1024),
  };
  if (typeof err.stackTrace === 'string' && err.stackTrace.length > 0) {
    out.stackTrace = redactStringSecrets(err.stackTrace, maxStackTraceChars);
  }
  return out;
}
