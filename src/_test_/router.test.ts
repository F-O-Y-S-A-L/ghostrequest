import { describe, expect, it } from 'vitest';
import { parseHash } from '../hooks/useRouter.ts';

describe('parseHash router', () => {
  it('resolves empty, root, and /home hashes to the root route', () => {
    expect(parseHash('')).toEqual({ pattern: '/', path: '/', params: {}, query: {} });
    expect(parseHash('#')).toEqual({ pattern: '/', path: '/', params: {}, query: {} });
    expect(parseHash('#/')).toEqual({ pattern: '/', path: '/', params: {}, query: {} });
    expect(parseHash('#/home')).toEqual({ pattern: '/', path: '/', params: {}, query: {} });
  });

  it('parses static routes and preserves query parameters', () => {
    expect(parseHash('#/traces?status=error&env=production')).toEqual({
      pattern: '/traces',
      path: '/traces',
      params: {},
      query: { status: 'error', env: 'production' },
    });
    expect(parseHash('#/overview').pattern).toBe('/overview');
    expect(parseHash('#/errors').pattern).toBe('/errors');
    expect(parseHash('#/analytics').pattern).toBe('/analytics');
    expect(parseHash('#/alerts').pattern).toBe('/alerts');
    expect(parseHash('#/api-keys').pattern).toBe('/api-keys');
    expect(parseHash('#/docs?section=sdk').query).toEqual({ section: 'sdk' });
    expect(parseHash('#/auth/login').pattern).toBe('/auth/login');
    expect(parseHash('#/auth/register').pattern).toBe('/auth/register');
    expect(parseHash('#/auth/verify-email?email=a%40b.com&cooldown=60')).toEqual({
      pattern: '/auth/verify-email',
      path: '/auth/verify-email',
      params: {},
      query: { email: 'a@b.com', cooldown: '60' },
    });
    expect(parseHash('#/auth/reset-password?token=abc123')).toEqual({
      pattern: '/auth/reset-password',
      path: '/auth/reset-password',
      params: {},
      query: { token: 'abc123' },
    });
    expect(
      parseHash('#/account/pending-deletion?email=a%40b.com&scheduled=2026-07-01T00%3A00%3A00.000Z&revoked=2'),
    ).toEqual({
      pattern: '/account/pending-deletion',
      path: '/account/pending-deletion',
      params: {},
      query: {
        email: 'a@b.com',
        scheduled: '2026-07-01T00:00:00.000Z',
        revoked: '2',
      },
    });
    expect(parseHash('#/account/recover?token=rec_tok_123')).toEqual({
      pattern: '/account/recover',
      path: '/account/recover',
      params: {},
      query: { token: 'rec_tok_123' },
    });
  });

  it('extracts and URI-decodes dynamic route parameters', () => {
    expect(parseHash('#/traces/tr_abc%2F123?tab=spans')).toEqual({
      pattern: '/traces/:id',
      path: '/traces/tr_abc%2F123',
      params: { id: 'tr_abc/123' },
      query: { tab: 'spans' },
    });

    expect(parseHash('#/errors/err_group_42')).toEqual({
      pattern: '/errors/:id',
      path: '/errors/err_group_42',
      params: { id: 'err_group_42' },
      query: {},
    });

    expect(parseHash('#/projects/proj%20alpha')).toEqual({
      pattern: '/projects/:id',
      path: '/projects/proj%20alpha',
      params: { id: 'proj alpha' },
      query: {},
    });
  });

  it('normalizes hashes missing a leading slash and falls back on unknown routes', () => {
    expect(parseHash('projects').pattern).toBe('/projects');
    expect(parseHash('#/does-not-exist?ref=nav')).toEqual({
      pattern: '/',
      path: '/',
      params: {},
      query: { ref: 'nav' },
    });
  });
});
