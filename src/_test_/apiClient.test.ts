import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  authApi,
  getAccessToken,
  getApiBaseUrl,
  resolveApiOrigin,
  setAccessToken,
} from '../services/apiClient.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TEST_ENV_CONFIGS = [
  {
    name: 'local backend (absolute URL)',
    rawEnv: 'http://localhost:4000/api/v1',
    expectedBase: 'http://localhost:4000/api/v1',
    expectedOrigin: 'http://localhost:4000',
  },
  {
    name: 'production backend (absolute URL)',
    rawEnv: 'https://ghostrequest-backend.vercel.app/api/v1',
    expectedBase: 'https://ghostrequest-backend.vercel.app/api/v1',
    expectedOrigin: 'https://ghostrequest-backend.vercel.app',
  },
  {
    name: 'reverse-proxy deployment (relative path)',
    rawEnv: '/api/v1',
    expectedBase: '/api/v1',
    expectedOrigin: 'http://proxy.test',
  },
] as const;

describe('apiClient', () => {
  beforeEach(() => {
    setAccessToken(null);
    vi.stubEnv('VITE_API_BASE_URL', TEST_ENV_CONFIGS[0].rawEnv);
  });

  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('manages in-memory access tokens without throwing', () => {
    expect(getAccessToken()).toBeNull();
    setAccessToken('access-tok-123');
    expect(getAccessToken()).toBe('access-tok-123');
    setAccessToken(null);
    expect(getAccessToken()).toBeNull();
  });

  it('fails clearly with ApiClientError when VITE_API_BASE_URL is missing and does not call fetch', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await expect(authApi.me()).rejects.toMatchObject({
      name: 'ApiClientError',
      statusCode: 0,
      isNetworkError: false,
      message: expect.stringMatching(/VITE_API_BASE_URL is required/i),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe.each(TEST_ENV_CONFIGS)('with $name', (envConfig) => {
    beforeEach(() => {
      vi.stubEnv('VITE_API_BASE_URL', envConfig.rawEnv);
    });

    it('attaches X-Requested-With and Authorization headers and unwraps response envelopes', async () => {
      setAccessToken('jwt-token-abc');
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse({
          success: true,
          data: {
            id: 'u1',
            name: 'Alex',
            email: 'alex@example.com',
            organization: 'Labs',
            role: 'Developer',
            lastLoginAt: null,
            createdAt: '2026-12-22T00:00:00.000Z',
            updatedAt: '2026-12-22T00:00:00.000Z',
          },
          timestamp: '2026-12-22T00:00:00.000Z',
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const me = await authApi.me();
      expect(me.email).toBe('alex@example.com');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`${getApiBaseUrl()}/auth/me`);
      expect(url).toBe(`${envConfig.expectedBase}/auth/me`);
      const headers = new Headers(init?.headers);
      expect(headers.get('X-Requested-With')).toBe('GhostRequest');
      expect(headers.get('Authorization')).toBe('Bearer jwt-token-abc');
      expect(init?.credentials).toBe('include');
    });

    it('refreshes once on 401 and retries against the configured base URL', async () => {
      setAccessToken('expired-token');
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({ success: false, statusCode: 401, message: 'Unauthorized' }, 401),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            success: true,
            data: {
              accessToken: 'fresh-token',
              user: {
                id: 'u1',
                name: 'Alex',
                email: 'alex@example.com',
                organization: 'Labs',
                role: 'Developer',
                lastLoginAt: null,
                createdAt: '2026-12-22T00:00:00.000Z',
                updatedAt: '2026-12-22T00:00:00.000Z',
              },
            },
            timestamp: '2026-12-22T00:00:00.000Z',
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            success: true,
            data: {
              id: 'u1',
              name: 'Alex',
              email: 'alex@example.com',
              organization: 'Labs',
              role: 'Developer',
              lastLoginAt: null,
              createdAt: '2026-12-22T00:00:00.000Z',
              updatedAt: '2026-12-22T00:00:00.000Z',
            },
            timestamp: '2026-12-22T00:00:00.000Z',
          }),
        );
      vi.stubGlobal('fetch', fetchMock);

      const me = await authApi.me();
      expect(me.id).toBe('u1');
      expect(getAccessToken()).toBe('fresh-token');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[1][0]).toBe(`${envConfig.expectedBase}/auth/refresh`);
      expect(fetchMock.mock.calls[2][0]).toBe(`${envConfig.expectedBase}/auth/me`);
      const retryHeaders = new Headers(fetchMock.mock.calls[2][1]?.headers);
      expect(retryHeaders.get('Authorization')).toBe('Bearer fresh-token');
    });

    it('passes optional mode query parameter on getOAuthUrl using the configured base URL', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({ success: true, data: { url: 'https://accounts.google.com/auth' } }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ success: true, data: { url: 'https://github.com/login/oauth/authorize' } }),
        );
      vi.stubGlobal('fetch', fetchMock);

      await authApi.getOAuthUrl('google', 'register');
      await authApi.getOAuthUrl('github');

      expect(fetchMock.mock.calls[0][0]).toBe(
        `${envConfig.expectedBase}/auth/oauth/google/url?mode=register`,
      );
      expect(fetchMock.mock.calls[0][1]?.credentials).toBe('include');
      expect(fetchMock.mock.calls[1][0]).toBe(
        `${envConfig.expectedBase}/auth/oauth/github/url`,
      );
    });

    it('resolves backend origin consistently for this environment', () => {
      expect(resolveApiOrigin(envConfig.rawEnv, envConfig.expectedOrigin)).toBe(
        envConfig.expectedOrigin,
      );
    });
  });

  it('joins array error messages from API error envelopes into ApiClientError', async () => {
    const base = getApiBaseUrl();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          statusCode: 400,
          error: 'Bad Request',
          message: ['Email must be valid.', 'Password is too short.'],
          path: `${base}/auth/login`,
          timestamp: '2026-12-22T00:00:00.000Z',
        },
        400,
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      authApi.login({ email: 'bad', password: '123' }),
    ).rejects.toMatchObject({
      name: 'ApiClientError',
      statusCode: 400,
      isNetworkError: false,
      message: 'Email must be valid. Password is too short.',
    });
  });

  it('flags network failures cleanly with ApiClientError.isNetworkError', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await authApi.me();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    expect((caught as ApiClientError).isNetworkError).toBe(true);
    expect((caught as ApiClientError).statusCode).toBe(0);
  });

  it('deduplicates concurrent refresh calls into one request and updates in-memory access token', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        data: {
          accessToken: 'oauth-access-token',
          user: {
            id: 'u-oauth',
            name: 'OAuth User',
            email: 'oauth@example.com',
            organization: 'Personal Workspace',
            role: 'Developer',
            emailVerified: true,
            authProviders: ['google'],
            lastLoginAt: '2026-12-27T00:00:00.000Z',
            createdAt: '2026-12-27T00:00:00.000Z',
            updatedAt: '2026-12-27T00:00:00.000Z',
          },
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const [r1, r2] = await Promise.all([authApi.refresh(), authApi.refresh()]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${getApiBaseUrl()}/auth/refresh`);
    expect(r1?.user.id).toBe('u-oauth');
    expect(r2?.user.id).toBe('u-oauth');
    expect(getAccessToken()).toBe('oauth-access-token');
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('include');
  });

  it('normalizes trailing slashes and duplicate /api/v1 prefixes from injected env values', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://ghostrequest-backend.vercel.app/api/v1/api/v1///');
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        data: { id: 'u1', email: 'alex@example.com' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await authApi.me();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://ghostrequest-backend.vercel.app/api/v1/auth/me',
    );
  });
});
