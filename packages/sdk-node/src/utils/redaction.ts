import type { RedactionConfig } from '../types.js';

const DEFAULT_SENSITIVE_KEYS = [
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
];

const EXACT_SENSITIVE_KEYS = new Set(['env', 'dotenv', 'process_env']);

const DEFAULT_SENSITIVE_QUERY_PARAMS = [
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
];

export interface RedactionRules {
  keys: string[];
  queryParams: Set<string>;
  replacement: string;
}

export function buildRedactionRules(config?: RedactionConfig): RedactionRules {
  const extraKeys = (config?.additionalKeys ?? []).map((k) => k.toLowerCase());
  const extraParams = (config?.additionalQueryParams ?? []).map((k) =>
    k.toLowerCase(),
  );
  return {
    keys: [...DEFAULT_SENSITIVE_KEYS, ...extraKeys],
    queryParams: new Set([...DEFAULT_SENSITIVE_QUERY_PARAMS, ...extraParams]),
    replacement: config?.replacement ?? '[REDACTED]',
  };
}

export function isSensitiveKey(key: string, rules: RedactionRules): boolean {
  const lower = key.toLowerCase();
  const normalized = lower.replace(/-/g, '_');
  if (EXACT_SENSITIVE_KEYS.has(lower) || EXACT_SENSITIVE_KEYS.has(normalized)) return true;
  return rules.keys.some((pattern) => {
    const normPattern = pattern.replace(/-/g, '_');
    return (
      lower === pattern ||
      lower.includes(pattern) ||
      normalized === normPattern ||
      normalized.includes(normPattern)
    );
  });
}

export function redactText(
  input: string,
  rules: RedactionRules,
  maxLength: number,
  apiKeyToScrub?: string,
): string {
  let out = input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, `Bearer ${rules.replacement}`)
    .replace(/gr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}/g, rules.replacement)
    .replace(
      /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g,
      rules.replacement,
    )
    .replace(
      /(?<![A-Za-z0-9_-])(?:sk_live_|sk_test_|sk-|ghp_|AIza)[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g,
      rules.replacement,
    )
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, rules.replacement)
    .replace(
      /((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|rediss):\/\/)([^:@/\s]+):([^@/\s]+)@/gi,
      `$1${rules.replacement}:${rules.replacement}@`,
    )
    .replace(
      /(password|passwd|secret|token|api[_-]?key)=([^&\s]+)/gi,
      `$1=${rules.replacement}`,
    );

  if (apiKeyToScrub && apiKeyToScrub.length > 4) {
    out = out.split(apiKeyToScrub).join(rules.replacement);
  }

  if (out.length > maxLength) {
    out = `${out.slice(0, maxLength)}...[truncated]`;
  }
  return out;
}

export function redactHeaders(
  headers: Record<string, string | string[] | undefined>,
  rules: RedactionRules,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [rawKey, val] of Object.entries(headers)) {
    if (val === undefined) continue;
    const key = rawKey.toLowerCase();
    if (isSensitiveKey(key, rules)) {
      sanitized[key] = rules.replacement;
    } else {
      const joined = Array.isArray(val) ? val.join(', ') : val;
      sanitized[key] = redactText(joined, rules, 256);
    }
  }
  return sanitized;
}

export function sanitizeUrl(
  rawUrl: string,
  rules: RedactionRules,
  options?: { includeQueryParams?: boolean; maxLength?: number },
): string {
  const includeQuery = options?.includeQueryParams ?? false;
  const maxLength = options?.maxLength ?? 2048;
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

    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';

    let search = '';
    if (includeQuery) {
      const pairs: string[] = [];
      for (const [key, value] of parsed.searchParams.entries()) {
        const lowerKey = key.toLowerCase();
        const normKey = lowerKey.replace(/-/g, '_');
        if (
          rules.queryParams.has(lowerKey) ||
          rules.queryParams.has(normKey) ||
          isSensitiveKey(key, rules)
        ) {
          const encodedKeyEq = new URLSearchParams([[key, '']]).toString();
          pairs.push(`${encodedKeyEq}${rules.replacement}`);
        } else {
          pairs.push(new URLSearchParams([[key, value]]).toString());
        }
      }
      if (pairs.length > 0) {
        search = `?${pairs.join('&')}`;
      }
    }
    parsed.search = '';

    const base = isRelative ? parsed.pathname : parsed.toString();
    const result = `${base}${search}`;

    return redactText(result, rules, maxLength);
  } catch {
    const withoutFragment = trimmed.split('#')[0];
    const stripped = includeQuery ? withoutFragment : withoutFragment.split('?')[0];
    return redactText(stripped, rules, maxLength);
  }
}
