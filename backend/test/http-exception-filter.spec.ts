import { describe, expect, it } from '@jest/globals';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
} from '@nestjs/common';
import { HttpExceptionFilter } from '../src/modules/common/filters/http-exception.filter.js';

function createHost(overrides?: { method?: string; url?: string; requestId?: string }) {
  let capturedStatus = 0;
  let capturedBody: Record<string, unknown> | undefined;

  const response = {
    status(code: number) {
      capturedStatus = code;
      return response;
    },
    json(body: Record<string, unknown>) {
      capturedBody = body;
      return response;
    },
  };

  const request = {
    method: overrides?.method ?? 'POST',
    originalUrl: overrides?.url ?? '/api/v1/auth/login?token=secret',
    url: overrides?.url ?? '/api/v1/auth/login?token=secret',
    requestId: overrides?.requestId ?? 'req-test-123',
  };

  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;

  return {
    host,
    getStatus: () => capturedStatus,
    getBody: () => capturedBody,
  };
}

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter();

  it('preserves EMAIL_NOT_VERIFIED code and email on login/register errors', () => {
    const ctx = createHost();
    filter.catch(
      new ForbiddenException({
        message: 'Please verify your email address before signing in.',
        code: 'EMAIL_NOT_VERIFIED',
        email: 'dev@ghostrequest.test',
      }),
      ctx.host,
    );

    expect(ctx.getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect(ctx.getBody()).toMatchObject({
      success: false,
      statusCode: 403,
      code: 'EMAIL_NOT_VERIFIED',
      email: 'dev@ghostrequest.test',
      message: 'Please verify your email address before signing in.',
      path: '/api/v1/auth/login',
      requestId: 'req-test-123',
    });
  });

  it('preserves attemptsRemaining and retryAfterSeconds and drops unexpected fields', () => {
    const verifyCtx = createHost({ url: '/api/v1/auth/verify-email' });
    filter.catch(
      new BadRequestException({
        message: 'Invalid verification code. 2 attempts remaining.',
        code: 'INVALID_CODE',
        attemptsRemaining: 2,
        internalSecret: 'should-never-leak',
      }),
      verifyCtx.host,
    );

    expect(verifyCtx.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(verifyCtx.getBody()).toMatchObject({
      code: 'INVALID_CODE',
      attemptsRemaining: 2,
    });
    expect(verifyCtx.getBody()).not.toHaveProperty('internalSecret');

    const cooldownCtx = createHost({ url: '/api/v1/auth/resend-verification' });
    filter.catch(
      new HttpException(
        {
          message: 'Please wait 42s before requesting another verification code.',
          code: 'COOLDOWN_ACTIVE',
          retryAfterSeconds: 42,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      ),
      cooldownCtx.host,
    );

    expect(cooldownCtx.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(cooldownCtx.getBody()).toMatchObject({
      code: 'COOLDOWN_ACTIVE',
      retryAfterSeconds: 42,
    });
  });

  it('preserves ConflictException EMAIL_NOT_VERIFIED metadata and ignores non-finite numbers', () => {
    const ctx = createHost({ url: '/api/v1/auth/register' });
    filter.catch(
      new ConflictException({
        message: 'Unverified account exists.',
        code: 'EMAIL_NOT_VERIFIED',
        email: 'user@example.com',
        retryAfterSeconds: Number.NaN,
        attemptsRemaining: Number.POSITIVE_INFINITY,
      }),
      ctx.host,
    );

    expect(ctx.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(ctx.getBody()).toMatchObject({
      code: 'EMAIL_NOT_VERIFIED',
      email: 'user@example.com',
    });
    expect(ctx.getBody()).not.toHaveProperty('retryAfterSeconds');
    expect(ctx.getBody()).not.toHaveProperty('attemptsRemaining');
  });

  it('handles duplicate key errors and hides unexpected exception internals', () => {
    const dupCtx = createHost();
    filter.catch({ code: 11000, keyPattern: { email: 1 } }, dupCtx.host);
    expect(dupCtx.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(dupCtx.getBody()?.message).toBe('A record with this email already exists.');

    const errCtx = createHost();
    filter.catch(new Error('mongodb://user:secret@host/db'), errCtx.host);
    expect(errCtx.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(errCtx.getBody()?.message).toBe('An unexpected error occurred.');
  });
});
