import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  authApi,
  getAccessToken,
  setAccessToken,
} from '../services/apiClient.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('apiClient', () => {
  beforeEach(() => {
    setAccessToken(null);
  });

  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('manages in-memory access tokens without throwing', () => {
    expect(getAccessToken()).toBeNull();
    setAccessToken('access-tok-123');
    expect(getAccessToken()).toBe('access-tok-123');
    setAccessToken(null);
    expect(getAccessToken()).toBeNull();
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
    expect(url).toBe('/api/v1/auth/me');
    const headers = new Headers(init?.headers);
    expect(headers.get('X-Requested-With')).toBe('GhostRequest');
    expect(headers.get('Authorization')).toBe('Bearer jwt-token-abc');
    expect(init?.credentials).toBe('include');
  });

  it('joins array error messages from API error envelopes into ApiClientError', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          success: false,
          statusCode: 400,
          error: 'Bad Request',
          message: ['Email must be valid.', 'Password is too short.'],
          path: '/api/v1/auth/login',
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

  it('refreshes once on 401 and retries the original request with the new access token', async () => {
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
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/auth/refresh');
    const retryHeaders = new Headers(fetchMock.mock.calls[2][1]?.headers);
    expect(retryHeaders.get('Authorization')).toBe('Bearer fresh-token');
  });
});
