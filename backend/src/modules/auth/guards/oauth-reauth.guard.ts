import { ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from './jwt-auth.guard.js';

/**
 * Enforces JwtAuthGuard strictly for `reauth_delete` (the default intent),
 * while allowing unauthenticated callers only when explicitly requesting
 * `intent: 'reauth_cancel'` during account-deletion recovery (after existing
 * sessions and JWTs have already been revoked).
 */
@Injectable()
export class OAuthReauthGuard extends JwtAuthGuard {
  override canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    const body = req.body as { intent?: unknown } | undefined;
    if (body && typeof body === 'object' && body.intent === 'reauth_cancel') {
      return true;
    }
    return super.canActivate(context);
  }
}
