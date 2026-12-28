import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConfigError,
  buildApiUrl,
  getApiBaseUrl,
  getApiOrigin,
  normalizeApiBaseUrl,
  resolveApiOrigin,
} from '../config/env.ts';

describe('frontend centralized env config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects missing or whitespace-only VITE_API_BASE_URL with ConfigError', () => {
    expect(() => normalizeApiBaseUrl(undefined)).toThrow(ConfigError);
    expect(() => normalizeApiBaseUrl('')).toThrow(ConfigError);
    expect(() => normalizeApiBaseUrl('   ')).toThrow(ConfigError);

    vi.stubEnv('VITE_API_BASE_URL', '');
    expect(() => getApiBaseUrl()).toThrow(/VITE_API_BASE_URL is required/i);
  });

  it('rejects invalid URLs, unsupported schemes, protocol-relative URLs, bare slash, and query/hash fragments', () => {
    const invalidValues = [
      'not-a-url',
      'api/v1',
      'localhost:4000/api/v1',
      'ftp://ghostrequest-backend.vercel.app/api/v1',
      'javascript:alert(1)',
      '//evil.example/api/v1',
      '/',
      '///',
      'http://localhost:4000/api/v1?foo=bar',
      'https://ghostrequest-backend.vercel.app/api/v1#hash',
      '/api/v1?debug=1',
    ];

    for (const value of invalidValues) {
      expect(() => normalizeApiBaseUrl(value)).toThrow(ConfigError);
    }
  });

  it('normalizes trailing slashes, bare origins, and duplicated /api/v1 prefixes', () => {
    expect(normalizeApiBaseUrl('http://localhost:4000')).toBe('http://localhost:4000/api/v1');
    expect(normalizeApiBaseUrl('http://localhost:4000/')).toBe('http://localhost:4000/api/v1');
    expect(normalizeApiBaseUrl('http://localhost:4000/api/v1///')).toBe(
      'http://localhost:4000/api/v1',
    );
    expect(normalizeApiBaseUrl('http://localhost:4000/api/v1/api/v1/')).toBe(
      'http://localhost:4000/api/v1',
    );
    expect(normalizeApiBaseUrl('https://ghostrequest-backend.vercel.app')).toBe(
      'https://ghostrequest-backend.vercel.app/api/v1',
    );
    expect(normalizeApiBaseUrl('https://ghostrequest-backend.vercel.app/api/v1/api/v1')).toBe(
      'https://ghostrequest-backend.vercel.app/api/v1',
    );
    expect(normalizeApiBaseUrl('/api/v1')).toBe('/api/v1');
    expect(normalizeApiBaseUrl('/api/v1///')).toBe('/api/v1');
    expect(normalizeApiBaseUrl('/api/v1/api/v1/')).toBe('/api/v1');
  });

  it('joins API routes cleanly without duplicating /api/v1', () => {
    const configs = [
      'http://localhost:4000/api/v1',
      'https://ghostrequest-backend.vercel.app/api/v1',
      '/api/v1',
    ];

    for (const base of configs) {
      expect(buildApiUrl('/auth/me', base)).toBe(`${base}/auth/me`);
      expect(buildApiUrl('auth/me', base)).toBe(`${base}/auth/me`);
      expect(buildApiUrl('/api/v1/auth/me', base)).toBe(`${base}/auth/me`);
      expect(buildApiUrl('/api/v1/projects', `${base}/`)).toBe(`${base}/projects`);
    }
  });

  it('resolves backend origin from absolute URLs and requires windowOrigin for relative proxy paths', () => {
    expect(
      resolveApiOrigin(
        'https://ghostrequest-backend.vercel.app/api/v1',
        'https://ghostrequest.vercel.app',
      ),
    ).toBe('https://ghostrequest-backend.vercel.app');

    expect(resolveApiOrigin('http://localhost:4000/api/v1', 'http://localhost:3000')).toBe(
      'http://localhost:4000',
    );

    expect(resolveApiOrigin('/api/v1', 'http://localhost:3000')).toBe('http://localhost:3000');

    // Never silently falls back to hardcoded localhost:4000 when windowOrigin is absent.
    expect(() => resolveApiOrigin('/api/v1', undefined)).toThrow(ConfigError);
    expect(() => resolveApiOrigin('/api/v1', 'null')).toThrow(ConfigError);
  });

  it('reads dynamically injected VITE_API_BASE_URL without leaking across tests', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:4000/api/v1/');
    expect(getApiBaseUrl()).toBe('http://localhost:4000/api/v1');
    expect(getApiOrigin()).toBe('http://localhost:4000');

    vi.stubEnv('VITE_API_BASE_URL', 'https://ghostrequest-backend.vercel.app/api/v1/api/v1/');
    expect(getApiBaseUrl()).toBe('https://ghostrequest-backend.vercel.app/api/v1');
    expect(getApiOrigin()).toBe('https://ghostrequest-backend.vercel.app');
  });
});
