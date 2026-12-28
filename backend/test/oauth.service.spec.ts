import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { OAuthService } from '../src/modules/auth/oauth.service.js';
import { OAuthState } from '../src/modules/auth/schemas/oauth-state.schema.js';

interface StoredState {
  stateHash: string;
  provider: 'google' | 'github';
  nonceHash: string;
  codeVerifier: string;
  expiresAt: Date;
}

describe('OAuthService', () => {
  let stateStore: StoredState[];
  let configValues: Record<string, unknown>;

  const createService = async () => {
    const model = {
      create: jest.fn(async (input: StoredState) => {
        stateStore.push(input);
        return input;
      }),
      findOneAndDelete: jest.fn((filter: { stateHash: string }) => ({
        exec: async () => {
          const idx = stateStore.findIndex((s) => s.stateHash === filter.stateHash);
          if (idx === -1) return null;
          const [removed] = stateStore.splice(idx, 1);
          return removed;
        },
      })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OAuthService,
        { provide: getModelToken(OAuthState.name), useValue: model },
        { provide: ConfigService, useValue: { getOrThrow: () => configValues } },
      ],
    }).compile();

    return moduleRef.get(OAuthService);
  };

  beforeEach(() => {
    stateStore = [];
    configValues = {
      appUrl: 'https://ghostrequest.vercel.app',
      oauthCallbackUrl: 'https://ghostrequest-backend.vercel.app/auth/callback',
      cookieSecure: true,
      googleClientId: 'google-client-id',
      googleClientSecret: 'google-client-secret',
      githubClientId: 'github-client-id',
      githubClientSecret: 'github-client-secret',
    };
  });

  it('builds Google OAuth URL with PKCE S256 and backend callback URI', async () => {
    const service = await createService();
    const { url, nonce } = await service.createAuthorizationUrl('google');
    const parsed = new URL(url);

    expect(parsed.origin).toBe('https://accounts.google.com');
    expect(parsed.searchParams.get('client_id')).toBe('google-client-id');
    expect(parsed.searchParams.get('redirect_uri')).toBe(
      'https://ghostrequest-backend.vercel.app/auth/callback',
    );
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('code_challenge')).toBeTruthy();

    const state = parsed.searchParams.get('state')!;
    expect(state).toBeTruthy();
    expect(nonce).toBeTruthy();

    // Reject mismatched cookie nonce (and state is single-use)
    expect(await service.consumeState(state, 'wrong-nonce')).toBeNull();
    expect(await service.consumeState(state, nonce)).toBeNull();
  });

  it('builds GitHub OAuth URL and consumes valid state exactly once', async () => {
    const service = await createService();
    const { url, nonce } = await service.createAuthorizationUrl('github');
    const parsed = new URL(url);

    expect(parsed.origin).toBe('https://github.com');
    expect(parsed.searchParams.get('redirect_uri')).toBe(
      'https://ghostrequest-backend.vercel.app/auth/callback',
    );
    expect(parsed.searchParams.get('scope')).toBe('read:user user:email');

    const state = parsed.searchParams.get('state')!;
    const consumed = await service.consumeState(state, nonce);
    expect(consumed?.provider).toBe('github');
    expect(consumed?.codeVerifier).toBeTruthy();

    // Second use rejected (replay prevention)
    expect(await service.consumeState(state, nonce)).toBeNull();
  });

  it('fails cleanly when provider credentials are missing', async () => {
    configValues.oauthCallbackUrl = undefined;
    configValues.googleClientId = undefined;
    configValues.googleClientSecret = undefined;
    configValues.githubClientId = undefined;
    configValues.githubClientSecret = undefined;

    const service = await createService();
    expect(service.getProviderStatus()).toEqual({
      google: false,
      github: false,
      callbackUrl: 'https://ghostrequest.vercel.app/auth/callback',
      oauthCallbackUrlConfigured: false,
      callbackSource: 'APP_URL',
    });

    await expect(service.createAuthorizationUrl('google')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(service.createAuthorizationUrl('github')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('uses oauthCallbackUrl instead of appUrl for both authorization URL and Google token exchange', async () => {
    configValues.appUrl = 'https://ghostrequest.vercel.app';
    configValues.oauthCallbackUrl = 'https://ghostrequest-backend.vercel.app/auth/callback';

    const service = await createService();
    expect(service.getProviderStatus()).toEqual({
      google: true,
      github: true,
      callbackUrl: 'https://ghostrequest-backend.vercel.app/auth/callback',
      oauthCallbackUrlConfigured: true,
      callbackSource: 'OAUTH_CALLBACK_URL',
    });

    const { url } = await service.createAuthorizationUrl('google');
    expect(new URL(url).searchParams.get('redirect_uri')).toBe(
      'https://ghostrequest-backend.vercel.app/auth/callback',
    );

    const originalFetch = global.fetch;
    const mockFetch = jest.fn<typeof fetch>();
    global.fetch = mockFetch;
    try {
      mockFetch
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'tok-cb' }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              sub: 'google-cb-sub',
              email: 'cb@example.com',
              email_verified: true,
              name: 'CB User',
            }),
            { status: 200 },
          ),
        );

      await service.exchangeCodeForProfile('google', 'auth-code', 'pkce-verifier');

      const tokenCallBody = mockFetch.mock.calls[0][1]?.body as URLSearchParams;
      expect(tokenCallBody.get('redirect_uri')).toBe(
        'https://ghostrequest-backend.vercel.app/auth/callback',
      );
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('never duplicates /auth/callback across localhost, production, trailing slashes, and pre-suffixed APP_URL', async () => {
    const cases: Array<{ appUrl: string; oauthCallbackUrl?: string; expected: string }> = [
      {
        appUrl: 'http://localhost:3000',
        oauthCallbackUrl: 'http://localhost:4000/auth/callback',
        expected: 'http://localhost:4000/auth/callback',
      },
      {
        appUrl: 'http://localhost:3000/',
        oauthCallbackUrl: 'http://localhost:4000/auth/callback///',
        expected: 'http://localhost:4000/auth/callback',
      },
      {
        appUrl: 'http://localhost:4000/auth/callback',
        oauthCallbackUrl: undefined,
        expected: 'http://localhost:4000/auth/callback',
      },
      {
        appUrl: 'http://localhost:4000/auth/callback/',
        oauthCallbackUrl: undefined,
        expected: 'http://localhost:4000/auth/callback',
      },
      {
        appUrl: 'https://ghostrequest.vercel.app',
        oauthCallbackUrl: 'https://ghostrequest-backend.vercel.app/auth/callback/auth/callback/',
        expected: 'https://ghostrequest-backend.vercel.app/auth/callback',
      },
      {
        appUrl: 'https://ghostrequest-backend.vercel.app/auth/callback/auth/callback',
        oauthCallbackUrl: undefined,
        expected: 'https://ghostrequest-backend.vercel.app/auth/callback',
      },
    ];

    for (const testCase of cases) {
      configValues.appUrl = testCase.appUrl;
      configValues.oauthCallbackUrl = testCase.oauthCallbackUrl;
      const service = await createService();

      expect(service.getCallbackRedirectUri()).toBe(testCase.expected);
      const googleAuth = await service.createAuthorizationUrl('google');
      const githubAuth = await service.createAuthorizationUrl('github');
      expect(new URL(googleAuth.url).searchParams.get('redirect_uri')).toBe(testCase.expected);
      expect(new URL(githubAuth.url).searchParams.get('redirect_uri')).toBe(testCase.expected);
    }
  });

  it('rejects consumeState when the nonce cookie is missing', async () => {
    const service = await createService();
    const { url } = await service.createAuthorizationUrl('google');
    const state = new URL(url).searchParams.get('state')!;

    expect(await service.consumeState(state, undefined)).toBeNull();
    // State entry was not deleted because the request failed before DB lookup.
    expect(stateStore).toHaveLength(1);
  });

  it('parses Google email_verified strictly and sanitizes invalid/oversized avatar URLs', async () => {
    const originalFetch = global.fetch;
    const mockFetch = jest.fn<typeof fetch>();
    global.fetch = mockFetch;

    try {
      const service = await createService();

      mockFetch
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'tok-1' }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              sub: 'google-sub-1',
              email: 'User@Example.COM',
              email_verified: 'false',
              name: 'Test User',
              picture: `https://lh3.googleusercontent.com/${'a'.repeat(2100)}`,
            }),
            { status: 200 },
          ),
        );

      const unverified = await service.exchangeCodeForProfile('google', 'code-1', 'verifier-1');
      expect(unverified.email).toBe('user@example.com');
      expect(unverified.emailVerified).toBe(false);
      expect(unverified.avatarUrl).toBeNull();

      mockFetch
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'tok-2' }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              sub: 'google-sub-2',
              email: 'valid@example.com',
              email_verified: 'true',
              name: 'Valid User',
              picture: 'javascript:alert(1)',
            }),
            { status: 200 },
          ),
        );

      const verified = await service.exchangeCodeForProfile('google', 'code-2', 'verifier-2');
      expect(verified.emailVerified).toBe(true);
      expect(verified.avatarUrl).toBeNull();
    } finally {
      global.fetch = originalFetch;
    }
  });
});
