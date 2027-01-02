import type {
  SanitizedErrorInfo,
  SanitizedRequestInfo,
  SanitizedResponseInfo,
  SpanOtelContext,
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
    .replace(/grinv_[A-Za-z0-9_-]{12,}/g, '[REDACTED_INVITE_TOKEN]')
    .replace(
      /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g,
      '[REDACTED_JWT]',
    )
    .replace(
      /(?<![A-Za-z0-9_-])(?:sk_live_|sk_test_|sk-|ghp_|github_pat_|AIza)[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g,
      '[REDACTED_API_KEY]',
    )
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]')
    .replace(
      /((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|rediss):\/\/)([^:@/\s]+):([^@/\s]+)@/gi,
      '$1[REDACTED]:[REDACTED]@',
    )
    .replace(
      /((?:authorization|cookie|set-cookie|x-api-key|x-auth-token)\s*[:=]\s*)([^\r\n;]+)/gi,
      '$1[REDACTED]',
    )
    .replace(
      /(password|passwd|secret|token|api[_-]?key)=([^&\s]+)/gi,
      '$1=[REDACTED]',
    );

  if (sanitized.length > maxLength) {
    sanitized = `${sanitized.slice(0, maxLength)}...[truncated]`;
  }
  return sanitized;
}

export function sanitizeDbOperation(value: string, maxLength = 256): string {
  const scrubbed = redactStringSecrets(value.trim(), maxLength)
    .replace(/('(?:\\'|[^'])*'|"(?:\\"|[^"])*")/g, "'?'")
    .replace(/\b\d{4,}\b/g, '?');
  return scrubbed.slice(0, maxLength);
}

export function extractDestinationHost(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('/')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.host.toLowerCase().slice(0, 180);
  } catch {
    return null;
  }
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

    const pairs: string[] = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) || isSensitiveKey(key)) {
        const encodedKeyEq = new URLSearchParams([[key, '']]).toString();
        pairs.push(`${encodedKeyEq}${REDACTED}`);
      } else {
        pairs.push(new URLSearchParams([[key, value]]).toString());
      }
    }
    parsed.search = '';

    const base = isRelative ? parsed.pathname : parsed.toString();
    const output = pairs.length > 0 ? `${base}?${pairs.join('&')}` : base;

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

function pickCleanString(
  sources: Array<Record<string, unknown> | null | undefined>,
  keys: string[],
  maxLength = 160,
): string | null {
  for (const src of sources) {
    if (!src) continue;
    for (const key of keys) {
      const val = src[key];
      if (typeof val === 'string') {
        const trimmed = redactStringSecrets(val.trim(), maxLength);
        if (trimmed && trimmed !== REDACTED && !trimmed.includes('[REDACTED_')) {
          return trimmed.slice(0, maxLength);
        }
      }
    }
  }
  return null;
}

function pickCleanPort(
  sources: Array<Record<string, unknown> | null | undefined>,
  keys: string[],
): number | null {
  for (const src of sources) {
    if (!src) continue;
    for (const key of keys) {
      const val = src[key];
      const num = typeof val === 'number' ? val : typeof val === 'string' ? Number(val) : NaN;
      if (Number.isInteger(num) && num >= 1 && num <= 65535) {
        return num;
      }
    }
  }
  return null;
}

/**
 * Extracts verified OpenTelemetry semantic attributes into a dot-free, MongoDB-safe
 * structured context while redacting credentials, query secrets, and sensitive data.
 * Returns null if no recognized semantic attributes exist.
 */
export function extractAndSanitizeOtelContext(params: {
  resourceAttrs?: Record<string, unknown> | null;
  spanAttrs?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}): SpanOtelContext | null {
  const nestedOtel =
    params.metadata?.otelContext &&
    typeof params.metadata.otelContext === 'object' &&
    !Array.isArray(params.metadata.otelContext)
      ? (params.metadata.otelContext as Record<string, unknown>)
      : null;

  const spanSources = [params.spanAttrs, nestedOtel, params.metadata];
  const resSources = [params.resourceAttrs, nestedOtel, params.metadata];

  const rawUrl = pickCleanString(
    spanSources,
    ['url.full', 'http.url', 'httpUrl', 'targetUrl', 'url'],
    2048,
  );
  const safeUrl = rawUrl ? sanitizeUrl(rawUrl, 512) : null;

  const rawSourceType = pickCleanString(
    resSources,
    ['sourceType', 'ghost.source_type'],
    32,
  )?.toLowerCase();
  const sdkLanguage = pickCleanString(
    resSources,
    ['telemetry.sdk.language', 'sdkLanguage'],
    64,
  )?.toLowerCase() ?? null;
  const hasBrowserAttr = Boolean(
    pickCleanString(resSources, ['browser.platform', 'browser.name', 'browser.brands', 'user_agent.original'], 64) &&
      (sdkLanguage === 'webjs' || sdkLanguage === 'browser' || rawSourceType === 'browser'),
  );
  const sourceType: 'browser' | 'server' | null =
    rawSourceType === 'browser' || sdkLanguage === 'webjs' || hasBrowserAttr
      ? 'browser'
      : rawSourceType === 'server'
        ? 'server'
        : null;

  const missingFlag =
    nestedOtel?.missingServiceName === true ||
    params.metadata?.missingServiceName === true;

  const context: SpanOtelContext = {
    dbSystem: pickCleanString(spanSources, ['db.system', 'dbSystem', 'database'], 64),
    dbName: pickCleanString(spanSources, ['db.name', 'db.namespace', 'dbName'], 120),
    cacheSystem: pickCleanString(spanSources, ['cache.system', 'cacheSystem'], 64),
    messagingSystem: pickCleanString(spanSources, ['messaging.system', 'messagingSystem'], 64),
    messagingDestination: pickCleanString(
      spanSources,
      ['messaging.destination.name', 'messaging.destination', 'messagingDestination'],
      160,
    ),
    messagingOperation: pickCleanString(
      spanSources,
      ['messaging.operation.name', 'messaging.operation.type', 'messaging.operation', 'messagingOperation'],
      64,
    ),
    serverAddress: pickCleanString(spanSources, ['server.address', 'serverAddress'], 180),
    serverPort: pickCleanPort(spanSources, ['server.port', 'net.peer.port', 'serverPort']),
    netPeerName: pickCleanString(spanSources, ['net.peer.name', 'netPeerName'], 180),
    rpcSystem: pickCleanString(spanSources, ['rpc.system', 'rpcSystem'], 64),
    peerService: pickCleanString(spanSources, ['peer.service', 'peerService'], 120),
    httpUrl: safeUrl && safeUrl !== '[DISALLOWED_SCHEME]' ? safeUrl : null,
    graphqlOperationType: pickCleanString(
      spanSources,
      ['graphql.operation.type', 'graphqlOperationType'],
      32,
    ),
    sdkLanguage,
    sdkName: pickCleanString(resSources, ['telemetry.sdk.name', 'sdkName'], 120),
    runtimeName: pickCleanString(resSources, ['process.runtime.name', 'runtimeName'], 64),
    framework: pickCleanString(
      [...spanSources, ...resSources],
      ['framework', 'http.framework', 'web.framework', 'telemetry.framework'],
      64,
    ),
    sourceType,
    hostName: pickCleanString(resSources, ['host.name', 'hostName'], 160),
    containerId: pickCleanString(resSources, ['container.id', 'containerId'], 128),
    containerName: pickCleanString(resSources, ['container.name', 'containerName'], 160),
    containerRuntime: pickCleanString(resSources, ['container.runtime', 'containerRuntime'], 64),
    k8sCluster: pickCleanString(resSources, ['k8s.cluster.name', 'k8sCluster'], 120),
    k8sNamespace: pickCleanString(resSources, ['k8s.namespace.name', 'k8sNamespace'], 120),
    k8sPod: pickCleanString(resSources, ['k8s.pod.name', 'k8sPod'], 160),
    k8sDeployment: pickCleanString(resSources, ['k8s.deployment.name', 'k8sDeployment'], 160),
    k8sNode: pickCleanString(resSources, ['k8s.node.name', 'k8sNode'], 160),
    cloudProvider: pickCleanString(resSources, ['cloud.provider', 'cloudProvider'], 64),
    cloudRegion: pickCleanString(resSources, ['cloud.region', 'cloudRegion'], 64),
    cloudPlatform: pickCleanString(resSources, ['cloud.platform', 'cloudPlatform'], 64),
    webServer: pickCleanString(
      [...spanSources, ...resSources],
      ['http.server.name', 'webengine.name', 'webServer'],
      64,
    ),
    ...(missingFlag ? { missingServiceName: true } : {}),
  };

  const compact: SpanOtelContext = {};
  let hasAny = false;
  for (const [key, value] of Object.entries(context)) {
    if (value !== null && value !== undefined && value !== '') {
      (compact as Record<string, unknown>)[key] = value;
      hasAny = true;
    }
  }
  return hasAny ? compact : null;
}
