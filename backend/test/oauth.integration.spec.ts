import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Connection } from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { loadAppConfig } from '../src/config/app.config.js';
import {
  EmailProviderService,
  type EmailSendRequest,
} from '../src/modules/notifications/email-provider.service.js';
import { createTestMongoServer } from './helpers/mongo-memory.js';

describe('Google OAuth end-to-end persistence & config', () => {
  const savedEnv = { ...process.env };
  let mongoServer: MongoMemoryServer | undefined;
  let app: INestApplication | undefined;
  let connection: Connection;
  let originalFetch: typeof fetch;
  const sentEmails: EmailSendRequest[] = [];

  beforeAll(async () => {
    originalFetch = global.fetch;
    mongoServer = await createTestMongoServer();
    const uri = mongoServer.getUri('oauth_integration_test');

    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = uri;
    delete process.env.MONGODB_DB_NAME;
    process.env.APP_URL = 'http://127.0.0.1:3000';
    process.env.CORS_ORIGINS = 'http://127.0.0.1:3000';
    process.env.COOKIE_SECURE = 'false';
    process.env.ALERT_EVALUATOR_ENABLED = 'false';
    process.env.RETENTION_CLEANUP_ENABLED = 'false';
    process.env.JWT_ACCESS_SECRET = 'x'.repeat(48);
    process.env.JWT_REFRESH_SECRET = 'y'.repeat(48);
    process.env.GOOGLE_CLIENT_ID = 'google-test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'google-test-client-secret';
    process.env.GITHUB_CLIENT_ID = 'github-test-client-id';
    process.env.GITHUB_CLIENT_SECRET = 'github-test-client-secret';
    process.env.OAUTH_CALLBACK_URL = 'http://127.0.0.1:4000/auth/callback';
    process.env.THROTTLE_LIMIT = '500';
    process.env.AUTH_THROTTLE_LIMIT = '100';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailProviderService)
      .useValue({
        isConfigured: () => true,
        sendEmail: async (req: EmailSendRequest) => {
          sentEmails.push(req);
          return { configured: true, sent: true, skipped: false, messageId: `msg-${sentEmails.length}` };
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', {
      exclude: ['health', 'health/live', 'health/ready', 'auth/callback', 'auth/callback/'],
    });
    app.use(helmet({ crossOriginEmbedderPolicy: false }));
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    connection = app.get<Connection>(getConnectionToken());
    await connection.model('User').syncIndexes();
  });

  beforeEach(async () => {
    sentEmails.length = 0;
    await connection.collection('users').deleteMany({});
    await connection.collection('oauth_states').deleteMany({});
    await connection.collection('auth_tokens').deleteMany({});
  });

  afterAll(async () => {
    global.fetch = originalFetch;
    process.env = { ...savedEnv };
    if (app) await app.close();
    if (mongoServer) await mongoServer.stop();
  });

  it('preserves explicit database name in MONGODB_URI unless MONGODB_DB_NAME overrides it', () => {
    process.env.MONGODB_URI = 'mongodb+srv://user:pass@cluster.mongodb.net/custom_atlas_db?retryWrites=true';
    delete process.env.MONGODB_DB_NAME;
    expect(loadAppConfig().app.mongodbDbName).toBeUndefined();

    process.env.MONGODB_DB_NAME = 'explicit_override';
    expect(loadAppConfig().app.mongodbDbName).toBe('explicit_override');

    process.env.MONGODB_URI = 'mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true';
    delete process.env.MONGODB_DB_NAME;
    expect(loadAppConfig().app.mongodbDbName).toBe('ghost-request');

    expect(connection.name).toBe('oauth_integration_test');
  });

  it('persists a new Google OAuth user in MongoDB, sets popup-compatible COOP, and establishes a session', async () => {
    const mockFetch = jest.fn<typeof fetch>();
    global.fetch = mockFetch;

    mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'google-access-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sub: 'google-uid-12345',
            email: 'NewGoogleUser@Example.com',
            email_verified: true,
            name: 'New Google User',
            picture: `https://lh3.googleusercontent.com/avatar/${'x'.repeat(2100)}`,
          }),
          { status: 200 },
        ),
      );

    const server = app!.getHttpServer();

    const startRes = await request(server).get('/api/v1/auth/oauth/google/url').expect(200);
    const rawSetCookies = startRes.headers['set-cookie'];
    const setCookies = Array.isArray(rawSetCookies)
      ? rawSetCookies
      : rawSetCookies
        ? [rawSetCookies]
        : [];
    const nonceCookie = setCookies.find((c: string) => c.startsWith('oauth_state_nonce='));
    expect(nonceCookie).toBeDefined();

    const authUrl = new URL(startRes.body.data.url as string);
    const state = authUrl.searchParams.get('state')!;
    expect(state).toBeTruthy();

    const callbackRes = await request(server)
      .get(`/auth/callback?code=valid-code&state=${encodeURIComponent(state)}`)
      .set('Cookie', nonceCookie!.split(';')[0])
      .expect(200);

    expect(callbackRes.headers['cross-origin-opener-policy']).toBe('unsafe-none');
    expect(callbackRes.text).toContain('OAUTH_AUTH_SUCCESS');

    const cbCookiesRaw = callbackRes.headers['set-cookie'];
    const cbCookies = Array.isArray(cbCookiesRaw)
      ? cbCookiesRaw
      : cbCookiesRaw
        ? [cbCookiesRaw]
        : [];
    const refreshCookie = cbCookies.find((c: string) => c.startsWith('gr_refresh_token='));
    expect(refreshCookie).toBeDefined();

    const savedUser = await connection
      .collection('users')
      .findOne({ email: 'newgoogleuser@example.com' });
    expect(savedUser).not.toBeNull();
    expect(savedUser?.emailVerified).toBe(true);
    expect(savedUser?.avatarUrl).toBeNull();
    expect(savedUser?.oauthAccounts).toHaveLength(1);
    expect(savedUser?.oauthAccounts[0].provider).toBe('google');
    expect(savedUser?.oauthAccounts[0].providerAccountId).toBe('google-uid-12345');

    const refreshRes = await request(server)
      .post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookie!.split(';')[0])
      .set('X-Requested-With', 'GhostRequest')
      .expect(200);

    expect(refreshRes.body.data.user.email).toBe('newgoogleuser@example.com');
    expect(refreshRes.body.data.user.authProviders).toEqual(['google']);
    expect(refreshRes.body.data.accessToken).toBeTruthy();

    await request(server)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshRes.body.data.accessToken as string}`)
      .expect(200);
  });

  it('links Google OAuth safely to a legacy user with oauthAccounts: null and missing timestamps', async () => {
    const mockFetch = jest.fn<typeof fetch>();
    global.fetch = mockFetch;

    await connection.collection('users').insertOne({
      name: 'Legacy User',
      email: 'legacy@example.com',
      organization: 'Legacy Org',
      role: 'Developer',
      passwordHash: null,
      emailVerified: true,
      oauthAccounts: null,
      tokenVersion: 0,
    });

    mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'google-access-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sub: 'google-legacy-999',
            email: 'legacy@example.com',
            email_verified: true,
            name: 'Legacy User',
            picture: 'https://lh3.googleusercontent.com/a/legacy',
          }),
          { status: 200 },
        ),
      );

    const server = app!.getHttpServer();
    const startRes = await request(server).get('/api/v1/auth/oauth/google/url').expect(200);
    const setCookies = startRes.headers['set-cookie'] as unknown as string[];
    const nonceCookie = setCookies.find((c) => c.startsWith('oauth_state_nonce='))!;
    const state = new URL(startRes.body.data.url as string).searchParams.get('state')!;

    await request(server)
      .get(`/auth/callback?code=legacy-code&state=${encodeURIComponent(state)}`)
      .set('Cookie', nonceCookie.split(';')[0])
      .expect(200);

    const updated = await connection.collection('users').findOne({ email: 'legacy@example.com' });
    expect(updated?.oauthAccounts).toHaveLength(1);
    expect(updated?.oauthAccounts[0].provider).toBe('google');
    expect(updated?.oauthAccounts[0].providerAccountId).toBe('google-legacy-999');
  });

  it('routes register OAuth fallback to /onboarding, rejects duplicate callbacks, and avoids duplicate users on repeat login', async () => {
    const mockFetch = jest.fn<typeof fetch>();
    global.fetch = mockFetch;

    const googleProfileResponses = () => {
      mockFetch
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'google-access-token' }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              sub: 'google-repeat-777',
              email: 'repeat@example.com',
              email_verified: true,
              name: 'Repeat User',
              picture: 'https://lh3.googleusercontent.com/a/repeat',
            }),
            { status: 200 },
          ),
        );
    };

    const server = app!.getHttpServer();

    // 1. Signup flow (mode=register) routes fallback to /#/onboarding and posts to APP_URL origin.
    googleProfileResponses();
    const signupStart = await request(server)
      .get('/api/v1/auth/oauth/google/url?mode=register')
      .expect(200);
    const signupCookies = signupStart.headers['set-cookie'] as unknown as string[];
    const signupNonce = signupCookies.find((c) => c.startsWith('oauth_state_nonce='))!;
    const signupState = new URL(signupStart.body.data.url as string).searchParams.get('state')!;

    const signupCb = await request(server)
      .get(`/auth/callback?code=reg-code&state=${encodeURIComponent(signupState)}`)
      .set('Cookie', signupNonce.split(';')[0])
      .expect(200);

    expect(signupCb.text).toContain('OAUTH_AUTH_SUCCESS');
    expect(signupCb.text).toContain('http://127.0.0.1:3000');
    expect(signupCb.text).toContain('http://127.0.0.1:3000/#/onboarding');

    // 2. Duplicate callback replay with the same state is rejected (400) and does not duplicate user.
    const replayCb = await request(server)
      .get(`/auth/callback?code=reg-code&state=${encodeURIComponent(signupState)}`)
      .set('Cookie', signupNonce.split(';')[0])
      .expect(400);
    expect(replayCb.text).toContain('OAUTH_AUTH_ERROR');
    expect(await connection.collection('users').countDocuments({ email: 'repeat@example.com' })).toBe(1);

    // 3. Repeat login flow (mode=login) routes fallback to /#/overview and keeps exactly one user doc.
    googleProfileResponses();
    const loginStart = await request(server)
      .get('/api/v1/auth/oauth/google/url?mode=login')
      .expect(200);
    const loginCookies = loginStart.headers['set-cookie'] as unknown as string[];
    const loginNonce = loginCookies.find((c) => c.startsWith('oauth_state_nonce='))!;
    const loginState = new URL(loginStart.body.data.url as string).searchParams.get('state')!;

    const loginCb = await request(server)
      .get(`/auth/callback?code=login-code&state=${encodeURIComponent(loginState)}`)
      .set('Cookie', loginNonce.split(';')[0])
      .expect(200);

    expect(loginCb.text).toContain('OAUTH_AUTH_SUCCESS');
    expect(loginCb.text).toContain('http://127.0.0.1:3000/#/overview');
    expect(await connection.collection('users').countDocuments({ email: 'repeat@example.com' })).toBe(1);
  });

  it('registers POST /api/v1/auth/oauth/:provider/reauth-url once without conflicting routes', () => {
    const expressApp = app!.getHttpAdapter().getInstance() as {
      _router?: {
        stack?: Array<{
          route?: { path: string; methods: Record<string, boolean> };
        }>;
      };
    };
    const routes = (expressApp._router?.stack ?? [])
      .map((layer) => layer.route)
      .filter((r): r is { path: string; methods: Record<string, boolean> } => Boolean(r));

    const reauthMatches = routes.filter(
      (r) => r.path === '/api/v1/auth/oauth/:provider/reauth-url' && r.methods.post,
    );
    expect(reauthMatches).toHaveLength(1);

    expect(
      routes.some((r) => r.path === '/api/v1/auth/oauth/:provider/url' && r.methods.get),
    ).toBe(true);
    expect(routes.some((r) => r.path === '/auth/callback' && r.methods.get)).toBe(true);
  });

  it('rejects unauthenticated, invalid-provider, invalid-intent, and disallowed-origin requests on reauth-url', async () => {
    const server = app!.getHttpServer();

    // Unauthenticated requests for default (reauth_delete) and explicit reauth_delete must return 401
    await request(server).post('/api/v1/auth/oauth/google/reauth-url').expect(401);
    await request(server).post('/api/v1/auth/oauth/github/reauth-url').send({}).expect(401);
    await request(server)
      .post('/api/v1/auth/oauth/google/reauth-url')
      .send({ intent: 'reauth_delete' })
      .expect(401);
    await request(server)
      .post('/api/v1/auth/oauth/github/reauth-url')
      .set('Authorization', 'Bearer invalid.jwt.token')
      .send({ intent: 'reauth_delete' })
      .expect(401);

    // Invalid provider rejected with 400 (using reauth_cancel to avoid needing JWT)
    await request(server)
      .post('/api/v1/auth/oauth/facebook/reauth-url')
      .send({ intent: 'reauth_cancel' })
      .expect(400);

    // Disallowed Origin rejected with 403
    await request(server)
      .post('/api/v1/auth/oauth/google/reauth-url')
      .set('Origin', 'https://evil.example')
      .send({ intent: 'reauth_cancel' })
      .expect(403);

    // Invalid cancelToken rejected with 400
    await request(server)
      .post('/api/v1/auth/oauth/google/reauth-url')
      .send({ intent: 'reauth_cancel', cancelToken: 'invalid_token_value_123456' })
      .expect(400);

    // Sign in a real Google user to verify authenticated validation errors
    const mockFetch = jest.fn<typeof fetch>();
    global.fetch = mockFetch;
    mockFetch
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'google-access-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sub: 'google-val-001',
            email: 'val@example.com',
            email_verified: true,
            name: 'Val User',
          }),
          { status: 200 },
        ),
      );
    const startLogin = await request(server).get('/api/v1/auth/oauth/google/url').expect(200);
    const loginNonce = (startLogin.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('oauth_state_nonce='),
    )!;
    const loginState = new URL(startLogin.body.data.url as string).searchParams.get('state')!;
    const cbRes = await request(server)
      .get(`/auth/callback?code=code&state=${encodeURIComponent(loginState)}`)
      .set('Cookie', loginNonce.split(';')[0])
      .expect(200);
    const refreshCookie = (cbRes.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('gr_refresh_token='),
    )!;
    const refreshRes = await request(server)
      .post('/api/v1/auth/refresh')
      .set('Cookie', refreshCookie.split(';')[0])
      .expect(200);
    const accessToken = refreshRes.body.data.accessToken as string;

    // Invalid provider & invalid intent rejected with 400 for authenticated users too
    await request(server)
      .post('/api/v1/auth/oauth/twitter/reauth-url')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);

    await request(server)
      .post('/api/v1/auth/oauth/google/reauth-url')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ intent: 'login' })
      .expect(400);
  });

  it('completes full Google and GitHub reauth_delete and reauth_cancel flows with CSRF state and single-use tokens', async () => {
    const server = app!.getHttpServer();
    const mockFetch = jest.fn<typeof fetch>();
    global.fetch = mockFetch;

    const mockGoogle = (sub: string, email: string) => {
      mockFetch
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'g-tok' }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ sub, email, email_verified: true, name: 'Google User' }),
            { status: 200 },
          ),
        );
    };

    const mockGitHub = (id: number, email: string) => {
      mockFetch
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: 'gh-tok' }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ id, login: `gh-${id}`, name: 'GitHub User', email }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([{ email, primary: true, verified: true }]),
            { status: 200 },
          ),
        );
    };

    const signInWithProvider = async (
      provider: 'google' | 'github',
      setupMock: () => void,
    ): Promise<string> => {
      setupMock();
      const start = await request(server).get(`/api/v1/auth/oauth/${provider}/url`).expect(200);
      const nonceCookie = (start.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('oauth_state_nonce='),
      )!;
      const state = new URL(start.body.data.url as string).searchParams.get('state')!;
      const cb = await request(server)
        .get(`/auth/callback?code=c-${provider}&state=${encodeURIComponent(state)}`)
        .set('Cookie', nonceCookie.split(';')[0])
        .expect(200);
      const refreshCookie = (cb.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('gr_refresh_token='),
      )!;
      const refreshed = await request(server)
        .post('/api/v1/auth/refresh')
        .set('Cookie', refreshCookie.split(';')[0])
        .expect(200);
      return refreshed.body.data.accessToken as string;
    };

    const extractReauthToken = (html: string): string => {
      const match = html.match(/"reauthToken":"([^"]+)"/);
      expect(match).toBeTruthy();
      return match![1];
    };

    const runCase = async (
      provider: 'google' | 'github',
      accountMock: () => void,
      wrongAccountMock: () => void,
    ) => {
      const accessToken = await signInWithProvider(provider, accountMock);
      // Seed a second linked account to verify 403 mismatch (distinct from 401 unlinked account).
      await signInWithProvider(provider, wrongAccountMock);

      // 1. Start reauth_delete via POST /api/v1/auth/oauth/:provider/reauth-url
      const deleteStart = await request(server)
        .post(`/api/v1/auth/oauth/${provider}/reauth-url`)
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Origin', 'http://127.0.0.1:3000')
        .expect(200);
      const deleteAuthUrl = new URL(deleteStart.body.data.url as string);
      expect(deleteAuthUrl.searchParams.get('redirect_uri')).toBe(
        'http://127.0.0.1:4000/auth/callback',
      );
      const deleteNonce = (deleteStart.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('oauth_state_nonce='),
      )!;
      const deleteState = deleteAuthUrl.searchParams.get('state')!;

      // Invalid state rejected (400)
      await request(server)
        .get('/auth/callback?code=any&state=not-a-real-state')
        .set('Cookie', deleteNonce.split(';')[0])
        .expect(400);

      // Missing nonce cookie rejected (400) without consuming valid state
      await request(server)
        .get(`/auth/callback?code=any&state=${encodeURIComponent(deleteState)}`)
        .expect(400);

      // Wrong linked OAuth account rejected (403 OAUTH_REAUTH_MISMATCH)
      const mismatchStart = await request(server)
        .post(`/api/v1/auth/oauth/${provider}/reauth-url`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ intent: 'reauth_delete' })
        .expect(200);
      const mismatchNonce = (mismatchStart.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('oauth_state_nonce='),
      )!;
      const mismatchState = new URL(mismatchStart.body.data.url as string).searchParams.get('state')!;
      wrongAccountMock();
      const mismatchCb = await request(server)
        .get(`/auth/callback?code=wrong&state=${encodeURIComponent(mismatchState)}`)
        .set('Cookie', mismatchNonce.split(';')[0])
        .expect(403);
      expect(mismatchCb.text).toContain('OAUTH_REAUTH_ERROR');
      expect(mismatchCb.text).toContain('OAUTH_REAUTH_MISMATCH');

      // Matching account succeeds, returns reauthToken, and sets NO refresh cookie
      accountMock();
      const deleteCb = await request(server)
        .get(`/auth/callback?code=ok&state=${encodeURIComponent(deleteState)}`)
        .set('Cookie', deleteNonce.split(';')[0])
        .expect(200);
      expect(deleteCb.text).toContain('OAUTH_REAUTH_SUCCESS');
      expect(deleteCb.text).toContain('"intent":"reauth_delete"');
      const deleteCbCookies = (deleteCb.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
      expect(deleteCbCookies.some((c) => c.startsWith('gr_refresh_token='))).toBe(false);
      const deleteReauthToken = extractReauthToken(deleteCb.text);

      // Replay of consumed state fails
      await request(server)
        .get(`/auth/callback?code=ok&state=${encodeURIComponent(deleteState)}`)
        .set('Cookie', deleteNonce.split(';')[0])
        .expect(400);

      // Schedule deletion with the one-time reauthToken
      const reqDel = await request(server)
        .post('/api/v1/auth/account/request-deletion')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ confirmation: 'DELETE', reauthToken: deleteReauthToken })
        .expect(200);
      expect(reqDel.body.data.status).toBe('pending_deletion');

      // JWT is now revoked
      await request(server)
        .post(`/api/v1/auth/oauth/${provider}/reauth-url`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ intent: 'reauth_delete' })
        .expect(401);

      // Replaying the same reauthToken fails
      await request(server)
        .post('/api/v1/auth/account/cancel-deletion')
        .send({ reauthToken: deleteReauthToken })
        .expect(401);

      // 2. Start reauth_cancel via POST /api/v1/auth/oauth/:provider/reauth-url (unauthenticated recovery flow)
      const latestEmail = sentEmails[sentEmails.length - 1];
      const cancelTokenMatch = latestEmail?.text.match(/[?&]token=([A-Za-z0-9_-]+)/);
      expect(cancelTokenMatch).toBeTruthy();
      const cancelToken = decodeURIComponent(cancelTokenMatch![1]);

      // Wrong OAuth user cannot cancel someone else's bound recovery link
      const boundMismatchStart = await request(server)
        .post(`/api/v1/auth/oauth/${provider}/reauth-url`)
        .set('Origin', 'http://127.0.0.1:3000')
        .send({ intent: 'reauth_cancel', cancelToken })
        .expect(200);
      const boundMismatchNonce = (
        boundMismatchStart.headers['set-cookie'] as unknown as string[]
      ).find((c) => c.startsWith('oauth_state_nonce='))!;
      const boundMismatchState = new URL(
        boundMismatchStart.body.data.url as string,
      ).searchParams.get('state')!;
      wrongAccountMock();
      const boundMismatchCb = await request(server)
        .get(`/auth/callback?code=wrong-cancel&state=${encodeURIComponent(boundMismatchState)}`)
        .set('Cookie', boundMismatchNonce.split(';')[0])
        .expect(403);
      expect(boundMismatchCb.text).toContain('OAUTH_REAUTH_MISMATCH');

      const cancelStart = await request(server)
        .post(`/api/v1/auth/oauth/${provider}/reauth-url`)
        .set('Origin', 'http://127.0.0.1:3000')
        .send({ intent: 'reauth_cancel', cancelToken })
        .expect(200);
      const cancelAuthUrl = new URL(cancelStart.body.data.url as string);
      expect(cancelAuthUrl.searchParams.get('redirect_uri')).toBe(
        'http://127.0.0.1:4000/auth/callback',
      );
      const cancelNonce = (cancelStart.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('oauth_state_nonce='),
      )!;
      const cancelState = cancelAuthUrl.searchParams.get('state')!;

      accountMock();
      const cancelCb = await request(server)
        .get(`/auth/callback?code=cancel-ok&state=${encodeURIComponent(cancelState)}`)
        .set('Cookie', cancelNonce.split(';')[0])
        .expect(200);
      expect(cancelCb.text).toContain('OAUTH_REAUTH_SUCCESS');
      expect(cancelCb.text).toContain('"intent":"reauth_cancel"');
      const cancelReauthToken = extractReauthToken(cancelCb.text);

      // Restore account via single-use reauth_cancel token
      const cancelRes = await request(server)
        .post('/api/v1/auth/account/cancel-deletion')
        .send({ reauthToken: cancelReauthToken, cancelToken })
        .expect(200);
      expect(cancelRes.body.data.cancelled).toBe(true);
      expect(cancelRes.body.data.requiresLogin).toBe(true);

      // Active account cannot receive a reauth_cancel token
      const activeCancelStart = await request(server)
        .post(`/api/v1/auth/oauth/${provider}/reauth-url`)
        .send({ intent: 'reauth_cancel' })
        .expect(200);
      const activeCancelNonce = (activeCancelStart.headers['set-cookie'] as unknown as string[]).find(
        (c) => c.startsWith('oauth_state_nonce='),
      )!;
      const activeCancelState = new URL(activeCancelStart.body.data.url as string).searchParams.get(
        'state',
      )!;
      accountMock();
      const activeCancelCb = await request(server)
        .get(`/auth/callback?code=active-cancel&state=${encodeURIComponent(activeCancelState)}`)
        .set('Cookie', activeCancelNonce.split(';')[0])
        .expect(400);
      expect(activeCancelCb.text).toContain('ACCOUNT_NOT_PENDING_DELETION');
    };

    await runCase(
      'google',
      () => mockGoogle('g-reauth-100', 'g-reauth@example.com'),
      () => mockGoogle('g-other-999', 'g-other@example.com'),
    );
    await runCase(
      'github',
      () => mockGitHub(42001, 'gh-reauth@example.com'),
      () => mockGitHub(99999, 'gh-other@example.com'),
    );
  });
});

