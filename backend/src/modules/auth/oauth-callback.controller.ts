import { Controller, Get, HttpException, Logger, Query, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { AppConfig } from '../../config/app.config.js';
import { AuthService } from './auth.service.js';
import { OAUTH_STATE_COOKIE_NAME, REFRESH_COOKIE_NAME } from './auth.controller.js';
import type { OAuthIntent } from './oauth.service.js';
import { OAuthService } from './oauth.service.js';

function buildCallbackResponse(
  success: boolean,
  options: {
    errorMessage?: string;
    errorCode?: string;
    scheduledDeletionAt?: string | null;
    appUrl: string;
    intent?: OAuthIntent;
    provider?: string;
    reauthToken?: string;
  },
): { html: string; csp: string } {
  const isReauth =
    options.intent === 'reauth_delete' || options.intent === 'reauth_cancel';

  const payload = isReauth
    ? success
      ? {
          type: 'OAUTH_REAUTH_SUCCESS',
          provider: options.provider,
          reauthToken: options.reauthToken,
          intent: options.intent,
        }
      : {
          type: 'OAUTH_REAUTH_ERROR',
          provider: options.provider,
          intent: options.intent,
          error: options.errorMessage || 'Re-authentication failed.',
          ...(options.errorCode ? { code: options.errorCode } : {}),
        }
    : success
      ? { type: 'OAUTH_AUTH_SUCCESS' }
      : {
          type: 'OAUTH_AUTH_ERROR',
          error: options.errorMessage || 'Authentication failed.',
          ...(options.errorCode ? { code: options.errorCode } : {}),
          ...(options.scheduledDeletionAt
            ? { scheduledDeletionAt: options.scheduledDeletionAt }
            : {}),
        };

  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  let targetOrigin = '';
  try {
    targetOrigin = new URL(options.appUrl).origin;
  } catch {
    targetOrigin = '';
  }
  const safeTargetOrigin = JSON.stringify(targetOrigin).replace(/</g, '\\u003c');
  const fallbackRoute = isReauth
    ? options.intent === 'reauth_delete'
      ? '/#/settings'
      : '/#/account/recover'
    : success
      ? options.intent === 'register'
        ? '/#/onboarding'
        : '/#/overview'
      : '/#/auth/login';
  const cleanAppUrl = options.appUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/(\/auth\/callback)+$/i, '');
  const safeFallbackUrl = JSON.stringify(`${cleanAppUrl}${fallbackRoute}`).replace(
    /</g,
    '\\u003c',
  );
  // Never pass reauth tokens in fallback redirect URLs; only postMessage to targetOrigin.
  const scriptBody = `(function(){var msg=${safeJson};var origin=${safeTargetOrigin}||window.location.origin;if(window.opener){try{window.opener.postMessage(msg,origin);window.close();return;}catch(e){}}window.location.href=${safeFallbackUrl};})();`;
  const scriptHash = createHash('sha256').update(scriptBody, 'utf8').digest('base64');
  const statusText = success
    ? isReauth
      ? 'Identity verified. This window will close automatically.'
      : 'Authentication successful. This window will close automatically.'
    : 'Verification failed. You can close this window and try again.';

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Ghost Request Authentication</title>
  </head>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#0a0a0b;color:#ededef;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
    <script>${scriptBody}</script>
    <p style="font-size:14px;color:#a1a1aa;">${statusText}</p>
  </body>
</html>`;

  return {
    html,
    csp: `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`,
  };
}

@ApiExcludeController()
@Controller('auth')
export class OAuthCallbackController {
  private readonly logger = new Logger(OAuthCallbackController.name);
  private readonly appConfig: AppConfig;

  constructor(
    private readonly oauthService: OAuthService,
    private readonly authService: AuthService,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  @Get(['callback', 'callback/'])
  @Throttle({ auth: {} })
  async handleCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const isHttps = this.oauthService.isHttpsContext();
    const stateNonce = req.cookies?.[OAUTH_STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      path: '/auth/callback',
    });

    const sendHtml = (
      status: number,
      success: boolean,
      options: {
        message?: string;
        errorCode?: string;
        scheduledDeletionAt?: string | null;
        intent?: OAuthIntent;
        provider?: string;
        reauthToken?: string;
      } = {},
    ) => {
      const { html, csp } = buildCallbackResponse(success, {
        errorMessage: options.message,
        errorCode: options.errorCode,
        scheduledDeletionAt: options.scheduledDeletionAt,
        appUrl: this.appConfig.appUrl,
        intent: options.intent,
        provider: options.provider,
        reauthToken: options.reauthToken,
      });
      // Allow popup postMessage back to the opener on /auth/callback only.
      res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
      res.setHeader('Content-Security-Policy', csp);
      res.status(status).type('html').send(html);
    };

    if (oauthError || !code) {
      this.logger.warn(
        `OAuth callback rejected before state check: error=${oauthError || 'none'} hasCode=${Boolean(code)} host=${req.headers.host || 'unknown'}`,
      );
      sendHtml(400, false, {
        message:
          oauthError === 'access_denied'
            ? 'Sign-in was cancelled.'
            : oauthError || 'Authorization failed.',
      });
      return;
    }

    const consumed = await this.oauthService.consumeState(state, stateNonce);
    if (!consumed) {
      this.logger.warn(
        `OAuth callback rejected on state validation: hasState=${Boolean(state)} hasNonceCookie=${Boolean(stateNonce)} host=${req.headers.host || 'unknown'}`,
      );
      sendHtml(400, false, {
        message: 'Invalid or expired OAuth session state. Please try again.',
      });
      return;
    }

    try {
      const profile = await this.oauthService.exchangeCodeForProfile(
        consumed.provider,
        code,
        consumed.codeVerifier,
      );

      if (consumed.intent === 'reauth_delete' || consumed.intent === 'reauth_cancel') {
        const reauth = await this.authService.authenticateOAuthForReauth(
          profile,
          consumed.intent,
          consumed.targetUserId,
        );
        this.logger.log(
          `OAuth re-auth callback succeeded: provider=${consumed.provider} intent=${consumed.intent}`,
        );
        sendHtml(200, true, {
          intent: consumed.intent,
          provider: consumed.provider,
          reauthToken: reauth.reauthToken,
        });
        return;
      }

      const result = await this.authService.authenticateOAuthProfile(profile);

      res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, {
        httpOnly: true,
        secure: this.appConfig.cookieSecure,
        sameSite: this.appConfig.cookieSameSite,
        path: '/api/v1/auth',
        expires: result.refreshExpiresAt,
        ...(this.appConfig.cookieDomain ? { domain: this.appConfig.cookieDomain } : {}),
      });

      this.logger.log(
        `OAuth callback succeeded: provider=${consumed.provider} intent=${consumed.intent} userId=${result.user.id}`,
      );
      sendHtml(200, true, { intent: consumed.intent, provider: consumed.provider });
    } catch (err) {
      const errorObj = err as { name?: string; code?: number | string; message?: string };
      let message =
        err instanceof Error ? err.message : 'Unable to complete OAuth sign-in.';
      let errorCode: string | undefined;
      let scheduledDeletionAt: string | null = null;
      if (err instanceof HttpException) {
        const body = err.getResponse();
        if (typeof body === 'object' && body !== null) {
          const rec = body as Record<string, unknown>;
          if (typeof rec.message === 'string') message = rec.message;
          if (typeof rec.code === 'string') errorCode = rec.code;
          if (typeof rec.scheduledDeletionAt === 'string') {
            scheduledDeletionAt = rec.scheduledDeletionAt;
          }
        }
      }
      const rawStatus = err instanceof HttpException ? err.getStatus() : 500;
      const status =
        rawStatus === 502 || rawStatus === 503 || rawStatus === 504 ? 500 : rawStatus;
      const codeTag =
        typeof errorObj?.code === 'number' || typeof errorObj?.code === 'string'
          ? ` code=${String(errorObj.code)}`
          : errorCode
            ? ` code=${errorCode}`
            : '';
      this.logger.warn(
        `OAuth callback failed: provider=${consumed.provider} status=${status} errorName=${errorObj?.name || 'Error'}${codeTag} message=${message}`,
      );
      // Use 4xx/500 (never 502/503/504 which proxies may intercept).
      sendHtml(status, false, {
        message,
        errorCode,
        scheduledDeletionAt,
        intent: consumed.intent,
        provider: consumed.provider,
      });
    }
  }
}
