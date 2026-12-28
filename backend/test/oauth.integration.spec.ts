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
import { createTestMongoServer } from './helpers/mongo-memory.js';

describe('Google OAuth end-to-end persistence & config', () => {
  const savedEnv = { ...process.env };
  let mongoServer: MongoMemoryServer | undefined;
  let app: INestApplication | undefined;
  let connection: Connection;
  let originalFetch: typeof fetch;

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

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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
});
