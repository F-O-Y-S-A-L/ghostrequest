import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import type { OAuthProvider } from '../users/schemas/user.schema.js';
import type { OAuthProfileInput } from './auth.service.js';
import {
  OAuthState,
  OAuthStateDocument,
  type OAuthStateIntent,
} from './schemas/oauth-state.schema.js';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_FETCH_TIMEOUT_MS = 10_000;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

function parseBooleanClaim(value: unknown): boolean {
  return value === true || value === 'true';
}

function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return trimmed;
  } catch {
    return null;
  }
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Authentication successful. This window will close automatically.'
    : 'Authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Ghost Request Authentication</title>
  </head>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#0a0a0b;color:#ededef;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = msg.type === 'OAUTH_AUTH_SUCCESS' ? '/#/overview' : '/#/auth/login';
        }
      })();
    </script>
    <p style="font-size:14px;color:#a1a1aa;">${statusText}</p>
  </body>
</html>`;
}

export type OAuthIntent = OAuthStateIntent;

export interface OAuthAuthorizationResult {
  url: string;
  nonce: string;
  provider: OAuthProvider;
}

@Injectable()
export class OAuthService {
  private readonly logger = new Logger(OAuthService.name);
  private readonly appConfig: AppConfig;

  constructor(
    @InjectModel(OAuthState.name)
    private readonly oauthStateModel: Model<OAuthStateDocument>,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
    const source = this.appConfig.oauthCallbackUrl ? 'OAUTH_CALLBACK_URL' : 'APP_URL';
    this.logger.log(
      `OAuth callback configured: source=${source} oauthCallbackUrlConfigured=${Boolean(this.appConfig.oauthCallbackUrl)} callbackUrl=${this.getCallbackRedirectUri()}`,
    );
  }

  getCallbackRedirectUri(): string {
    if (this.appConfig.oauthCallbackUrl) {
      return this.appConfig.oauthCallbackUrl
        .trim()
        .replace(/\/+$/, '')
        .replace(/(\/auth\/callback)+$/i, '/auth/callback');
    }
    const base = this.appConfig.appUrl
      .trim()
      .replace(/\/+$/, '')
      .replace(/(\/auth\/callback)+$/i, '');
    return `${base}/auth/callback`;
  }

  getProviderStatus(): {
    google: boolean;
    github: boolean;
    callbackUrl: string;
    oauthCallbackUrlConfigured: boolean;
    callbackSource: 'OAUTH_CALLBACK_URL' | 'APP_URL';
  } {
    const oauthCallbackUrlConfigured = Boolean(this.appConfig.oauthCallbackUrl);
    return {
      google: Boolean(this.appConfig.googleClientId && this.appConfig.googleClientSecret),
      github: Boolean(this.appConfig.githubClientId && this.appConfig.githubClientSecret),
      callbackUrl: this.getCallbackRedirectUri(),
      oauthCallbackUrlConfigured,
      callbackSource: oauthCallbackUrlConfigured ? 'OAUTH_CALLBACK_URL' : 'APP_URL',
    };
  }

  isHttpsContext(): boolean {
    return (
      this.appConfig.cookieSecure ||
      this.appConfig.appUrl.startsWith('https://') ||
      this.getCallbackRedirectUri().startsWith('https://')
    );
  }

  async createAuthorizationUrl(
    provider: OAuthProvider,
    intent: OAuthIntent = 'login',
    targetUserId?: string | null,
  ): Promise<OAuthAuthorizationResult> {
    if (provider === 'google') {
      if (!this.appConfig.googleClientId || !this.appConfig.googleClientSecret) {
        throw new ServiceUnavailableException(
          'Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.',
        );
      }
    } else if (provider === 'github') {
      if (!this.appConfig.githubClientId || !this.appConfig.githubClientSecret) {
        throw new ServiceUnavailableException(
          'GitHub OAuth is not configured on this server. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.',
        );
      }
    } else {
      throw new BadRequestException('Unsupported OAuth provider.');
    }

    const state = randomBytes(32).toString('hex');
    const nonce = randomBytes(32).toString('hex');
    const codeVerifier = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);

    const normalizedIntent: OAuthIntent =
      intent === 'register' || intent === 'reauth_delete' || intent === 'reauth_cancel'
        ? intent
        : 'login';

    await this.oauthStateModel.create({
      stateHash: sha256Hex(state),
      provider,
      intent: normalizedIntent,
      targetUserId:
        targetUserId && Types.ObjectId.isValid(targetUserId)
          ? new Types.ObjectId(targetUserId)
          : null,
      nonceHash: sha256Hex(nonce),
      codeVerifier,
      expiresAt,
    });

    const redirectUri = this.getCallbackRedirectUri();

    if (provider === 'google') {
      const params = new URLSearchParams({
        client_id: this.appConfig.googleClientId!,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: pkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      return {
        provider,
        nonce,
        url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      };
    }

    const params = new URLSearchParams({
      client_id: this.appConfig.githubClientId!,
      redirect_uri: redirectUri,
      scope: 'read:user user:email',
      state,
    });
    return {
      provider,
      nonce,
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
    };
  }

  async consumeState(
    incomingState: string | undefined,
    cookieNonce: string | undefined,
  ): Promise<{
    provider: OAuthProvider;
    codeVerifier: string;
    intent: OAuthIntent;
    targetUserId: string | null;
  } | null> {
    if (!incomingState) {
      this.logger.warn('OAuth state validation failed: missing_state_param');
      return null;
    }
    if (!cookieNonce) {
      this.logger.warn(
        'OAuth state validation failed: missing_nonce_cookie (verify request host matches OAUTH_CALLBACK_URL/APP_URL and cookie secure/sameSite settings)',
      );
      return null;
    }
    const stateHash = sha256Hex(incomingState);
    const entry = await this.oauthStateModel.findOneAndDelete({ stateHash }).exec();
    if (!entry) {
      this.logger.warn('OAuth state validation failed: state_not_found_or_already_used');
      return null;
    }
    if (entry.expiresAt.getTime() <= Date.now()) {
      this.logger.warn(`OAuth state validation failed: state_expired (provider=${entry.provider})`);
      return null;
    }

    if (!timingSafeHexEqual(entry.nonceHash, sha256Hex(cookieNonce))) {
      this.logger.warn(`OAuth state validation failed: nonce_mismatch (provider=${entry.provider})`);
      return null;
    }

    const intent: OAuthIntent =
      entry.intent === 'register' ||
      entry.intent === 'reauth_delete' ||
      entry.intent === 'reauth_cancel'
        ? entry.intent
        : 'login';

    return {
      provider: entry.provider,
      codeVerifier: entry.codeVerifier,
      intent,
      targetUserId: entry.targetUserId ? entry.targetUserId.toString() : null,
    };
  }

  async exchangeCodeForProfile(
    provider: OAuthProvider,
    code: string,
    codeVerifier: string,
  ): Promise<OAuthProfileInput> {
    if (provider === 'google') {
      return this.exchangeGoogleCode(code, codeVerifier);
    }
    return this.exchangeGitHubCode(code);
  }

  private async exchangeGoogleCode(
    code: string,
    codeVerifier: string,
  ): Promise<OAuthProfileInput> {
    const clientId = this.appConfig.googleClientId;
    const clientSecret = this.appConfig.googleClientSecret;
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException('Google OAuth is not configured.');
    }

    const tokenRes = await this.safeFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: codeVerifier,
        redirect_uri: this.getCallbackRedirectUri(),
      }),
    });

    const tokenData = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenData.access_token) {
      const safeDesc = tokenData.error_description
        ? ` (${tokenData.error_description.slice(0, 160)})`
        : '';
      this.logger.warn(
        `Google token exchange failed: status=${tokenRes.status} error=${tokenData.error || 'unknown'}${safeDesc}`,
      );
      throw new BadRequestException('Failed to authenticate with Google.');
    }

    const profileRes = await this.safeFetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/json',
      },
    });

    const profile = (await profileRes.json().catch(() => ({}))) as {
      sub?: string;
      email?: string;
      email_verified?: boolean | string;
      name?: string;
      picture?: string;
    };

    if (!profileRes.ok || !profile.sub || !profile.email) {
      this.logger.warn(
        `Google userinfo request failed: status=${profileRes.status} hasSub=${Boolean(profile.sub)} hasEmail=${Boolean(profile.email)}`,
      );
      throw new BadRequestException('Google did not return a valid email profile.');
    }

    const avatarUrl = sanitizeAvatarUrl(profile.picture);
    if (profile.picture && !avatarUrl) {
      this.logger.warn('Google profile picture URL ignored (invalid scheme or exceeds 2048 chars).');
    }

    return {
      provider: 'google',
      providerAccountId: profile.sub,
      email: profile.email.toLowerCase().trim(),
      emailVerified: parseBooleanClaim(profile.email_verified),
      name: profile.name?.trim() || profile.email.split('@')[0],
      avatarUrl,
    };
  }

  private async exchangeGitHubCode(code: string): Promise<OAuthProfileInput> {
    const clientId = this.appConfig.githubClientId;
    const clientSecret = this.appConfig.githubClientSecret;
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException('GitHub OAuth is not configured.');
    }

    const tokenRes = await this.safeFetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: this.getCallbackRedirectUri(),
      }),
    });

    const tokenData = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
    };

    if (!tokenRes.ok || !tokenData.access_token) {
      this.logger.warn(`GitHub token exchange failed: ${tokenData.error || tokenRes.status}`);
      throw new BadRequestException('Failed to authenticate with GitHub.');
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'GhostRequest-Auth/1.0',
    };

    const [userRes, emailsRes] = await Promise.all([
      this.safeFetch('https://api.github.com/user', { headers: ghHeaders }),
      this.safeFetch('https://api.github.com/user/emails', { headers: ghHeaders }),
    ]);

    const userProfile = (await userRes.json().catch(() => ({}))) as {
      id?: number;
      login?: string;
      name?: string | null;
      email?: string | null;
      avatar_url?: string | null;
    };

    if (!userRes.ok || !userProfile.id) {
      this.logger.warn(
        `GitHub user profile request failed: status=${userRes.status} hasId=${Boolean(userProfile.id)}`,
      );
      throw new BadRequestException('GitHub did not return a valid user profile.');
    }

    const emails = emailsRes.ok
      ? ((await emailsRes.json().catch(() => [])) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>)
      : [];

    const primaryVerified =
      emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);

    const chosenEmail = primaryVerified?.email || userProfile.email || '';
    const isVerified = Boolean(primaryVerified?.verified);

    if (!chosenEmail) {
      throw new BadRequestException(
        'No email address is available from GitHub. Ensure your GitHub account has a verified email.',
      );
    }

    return {
      provider: 'github',
      providerAccountId: String(userProfile.id),
      email: chosenEmail.toLowerCase().trim(),
      emailVerified: isVerified,
      name: userProfile.name?.trim() || userProfile.login?.trim() || chosenEmail.split('@')[0],
      avatarUrl: sanitizeAvatarUrl(userProfile.avatar_url),
    };
  }

  private async safeFetch(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OAUTH_FETCH_TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}
