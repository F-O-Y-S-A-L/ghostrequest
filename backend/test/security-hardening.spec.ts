import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ExecutionContext, ForbiddenException, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { loadAppConfig } from '../src/config/app.config.js';
import { AuthController } from '../src/modules/auth/auth.controller.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { IngestRateLimitGuard } from '../src/modules/ingestion/guards/ingest-rate-limit.guard.js';

describe('Phase 7 Security Hardening', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  describe('loadAppConfig production validation', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
      process.env.MONGODB_URI = 'mongodb://mongo:27017/ghost-request';
      process.env.CORS_ORIGINS = 'https://app.ghostrequest.example';
      process.env.JWT_ACCESS_SECRET = 'a'.repeat(40);
      process.env.JWT_REFRESH_SECRET = 'b'.repeat(40);
    });

    it('accepts valid distinct secrets and explicit CORS allowlist in production', () => {
      const { app } = loadAppConfig();
      expect(app.nodeEnv).toBe('production');
      expect(app.corsOrigins).toEqual(['https://app.ghostrequest.example']);
      expect(app.swaggerEnabled).toBe(false);
    });

    it('rejects identical JWT access and refresh secrets in production', () => {
      process.env.JWT_REFRESH_SECRET = process.env.JWT_ACCESS_SECRET;
      expect(() => loadAppConfig()).toThrow(/must be distinct/i);
    });

    it('rejects missing or wildcard CORS_ORIGINS in production', () => {
      delete process.env.CORS_ORIGINS;
      expect(() => loadAppConfig()).toThrow(/CORS_ORIGINS/i);

      process.env.CORS_ORIGINS = 'https://app.example.com,*';
      expect(() => loadAppConfig()).toThrow(/Wildcard/i);
    });

    it('rejects short JWT secrets in production', () => {
      process.env.JWT_ACCESS_SECRET = 'too-short';
      expect(() => loadAppConfig()).toThrow(/JWT_ACCESS_SECRET/i);
    });
  });

  describe('IngestRateLimitGuard', () => {
    function makeContext(
      projectId: string,
      apiKeyId: string,
      eventCount: number,
    ): { ctx: ExecutionContext; headers: Record<string, string> } {
      const headers: Record<string, string> = {};
      const req = {
        ip: '127.0.0.1',
        ingestContext: { projectId, apiKeyId, projectName: 'Test' },
        body: { events: Array.from({ length: eventCount }, () => ({})) },
      };
      const res = {
        setHeader(name: string, value: string) {
          headers[name.toLowerCase()] = value;
        },
      };
      const ctx = {
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: () => res,
        }),
      } as unknown as ExecutionContext;
      return { ctx, headers };
    }

    it('enforces per-API-key request limit and sets rate-limit headers', () => {
      const guard = new IngestRateLimitGuard({
        getOrThrow: () => ({
          ingestThrottleTtlMs: 60_000,
          ingestThrottleLimit: 2,
          ingestEventsPerWindow: 100,
        }),
      } as unknown as ConfigService);

      const r1 = makeContext('proj_1', 'key_a', 1);
      expect(guard.canActivate(r1.ctx)).toBe(true);
      expect(r1.headers['x-ratelimit-limit']).toBe('2');
      expect(r1.headers['x-ratelimit-remaining']).toBe('1');

      const r2 = makeContext('proj_1', 'key_a', 1);
      expect(guard.canActivate(r2.ctx)).toBe(true);
      expect(r2.headers['x-ratelimit-remaining']).toBe('0');

      const r3 = makeContext('proj_1', 'key_a', 1);
      expect(() => guard.canActivate(r3.ctx)).toThrow(HttpException);
      expect(r3.headers['retry-after']).toBeDefined();

      // Different API key in same project has its own request bucket
      const otherKey = makeContext('proj_1', 'key_b', 1);
      expect(guard.canActivate(otherKey.ctx)).toBe(true);
    });

    it('enforces per-project event quota across multiple API keys', () => {
      const guard = new IngestRateLimitGuard({
        getOrThrow: () => ({
          ingestThrottleTtlMs: 60_000,
          ingestThrottleLimit: 100,
          ingestEventsPerWindow: 5,
        }),
      } as unknown as ConfigService);

      const batch1 = makeContext('proj_quota', 'key_1', 3);
      expect(guard.canActivate(batch1.ctx)).toBe(true);

      const batch2 = makeContext('proj_quota', 'key_2', 3);
      expect(() => guard.canActivate(batch2.ctx)).toThrow(HttpException);
      expect(batch2.headers['retry-after']).toBeDefined();
    });
  });

  describe('AuthController origin & anti-CSRF checks', () => {
    it('rejects disallowed Origin and missing X-Requested-With in production', async () => {
      const controller = new AuthController(
        {
          refresh: jest.fn<() => Promise<{
            user: { id: string };
            accessToken: string;
            refreshToken: string;
            refreshExpiresAt: Date;
          }>>().mockResolvedValue({
            user: { id: 'u1' },
            accessToken: 'tok',
            refreshToken: 'ref',
            refreshExpiresAt: new Date(Date.now() + 60_000),
          }),
        } as unknown as AuthService,
        {} as never,
        {} as never,
        {
          getOrThrow: () => ({
            nodeEnv: 'production',
            corsOrigins: ['https://app.ghostrequest.example'],
            cookieSecure: true,
            cookieSameSite: 'lax',
          }),
        } as unknown as ConfigService,
      );

      const makeRes = () => ({ cookie: jest.fn(), clearCookie: jest.fn() });

      await expect(
        controller.refresh(
          { headers: { origin: 'https://evil.example' }, cookies: {} } as never,
          makeRes() as never,
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        controller.refresh(
          { headers: {}, cookies: {} } as never,
          makeRes() as never,
        ),
      ).rejects.toThrow(ForbiddenException);

      const ok = await controller.refresh(
        {
          headers: { 'x-requested-with': 'GhostRequest' },
          cookies: { gr_refresh_token: 'valid' },
        } as never,
        makeRes() as never,
      );
      expect(ok.accessToken).toBe('tok');
    });
  });
});
