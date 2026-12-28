/**
 * Centralized frontend environment configuration for Ghost Request.
 *
 * Rules:
 * - Reads API configuration exclusively from VITE_API_BASE_URL (read lazily so
 *   tests can inject/restore env values cleanly without module-reload leaks).
 * - Never falls back implicitly to localhost, production URLs, or window.location.origin.
 * - Normalizes trailing slashes and collapses duplicated /api/v1 prefixes.
 * - Allows root-relative paths (e.g. /api/v1) strictly when explicitly configured
 *   (e.g. Docker Compose / Nginx reverse proxy).
 */

export const API_PREFIX = '/api/v1';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function collapseDuplicatePrefix(path: string, prefix: string): string {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const repeatedPattern = new RegExp(`(${escaped})+(?=/|$)`, 'gi');
  return path.replace(repeatedPattern, prefix);
}

/**
 * Validates and normalizes a raw VITE_API_BASE_URL value.
 * Throws ConfigError when missing or invalid.
 */
export function normalizeApiBaseUrl(rawValue: string | undefined): string {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!trimmed) {
    throw new ConfigError(
      'VITE_API_BASE_URL is required. Set it to an absolute http(s) URL (e.g. http://localhost:4000/api/v1 or https://ghostrequest-backend.vercel.app/api/v1) or an explicit reverse-proxy path (e.g. /api/v1).',
    );
  }

  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new ConfigError(
      'VITE_API_BASE_URL must not contain query strings or hash fragments.',
    );
  }

  if (trimmed.startsWith('//')) {
    throw new ConfigError(
      'VITE_API_BASE_URL must not be a protocol-relative URL (starting with "//").',
    );
  }

  if (trimmed.startsWith('/')) {
    const cleaned = collapseDuplicatePrefix(trimmed.replace(/\/+$/, ''), API_PREFIX);
    if (!cleaned || cleaned === '/') {
      throw new ConfigError(
        'VITE_API_BASE_URL cannot be bare "/". Provide "/api/v1" or a full backend URL.',
      );
    }
    return cleaned;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ConfigError(
      `VITE_API_BASE_URL ("${trimmed}") must be a valid absolute http(s) URL or a root-relative path starting with "/".`,
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigError(
      `VITE_API_BASE_URL must use http:// or https:// protocol (received "${parsed.protocol}").`,
    );
  }

  const rawPath = parsed.pathname.replace(/\/+$/, '');
  const normalizedPath = rawPath
    ? collapseDuplicatePrefix(rawPath, API_PREFIX)
    : API_PREFIX;

  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Joins an API route path onto a normalized base URL without duplicating /api/v1.
 */
export function buildApiUrl(path: string, baseUrl: string): string {
  const normalizedBase = normalizeApiBaseUrl(baseUrl);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const dedupedPath =
    normalizedBase.toLowerCase().endsWith(API_PREFIX) &&
    (normalizedPath.toLowerCase() === API_PREFIX ||
      normalizedPath.toLowerCase().startsWith(`${API_PREFIX}/`))
      ? normalizedPath.slice(API_PREFIX.length) || '/'
      : normalizedPath;

  return `${normalizedBase}${dedupedPath}`;
}

/**
 * Resolves the backend origin (scheme + host + optional port) from a configured API base URL.
 * For explicit relative reverse-proxy paths (e.g. /api/v1), requires windowOrigin to be provided.
 * Never falls back to hardcoded localhost or production URLs.
 */
export function resolveApiOrigin(
  apiBaseUrl: string,
  windowOrigin?: string,
): string {
  const normalized = normalizeApiBaseUrl(apiBaseUrl);
  if (normalized.startsWith('http://') || normalized.startsWith('https://')) {
    return new URL(normalized).origin;
  }
  if (windowOrigin && windowOrigin !== 'null') {
    return windowOrigin.replace(/\/+$/, '');
  }
  throw new ConfigError(
    'Cannot resolve API origin from a relative VITE_API_BASE_URL without a browser window origin.',
  );
}

function readRawApiBaseUrl(): string | undefined {
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL !== undefined) {
    return import.meta.env.VITE_API_BASE_URL;
  }
  return undefined;
}

/**
 * Returns the validated, normalized API base URL from VITE_API_BASE_URL.
 * Throws ConfigError when missing or invalid.
 */
export function getApiBaseUrl(override?: string): string {
  return normalizeApiBaseUrl(override !== undefined ? override : readRawApiBaseUrl());
}

/**
 * Returns the backend origin from VITE_API_BASE_URL.
 * Throws ConfigError when missing, invalid, or unresolvable.
 */
export function getApiOrigin(override?: string, windowOrigin?: string): string {
  const baseUrl = getApiBaseUrl(override);
  const resolvedWindowOrigin =
    windowOrigin !== undefined
      ? windowOrigin
      : typeof window !== 'undefined'
        ? window.location.origin
        : undefined;
  return resolveApiOrigin(baseUrl, resolvedWindowOrigin);
}
