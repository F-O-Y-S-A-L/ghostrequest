import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectModel } from "@nestjs/mongoose";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Model } from "mongoose";
import type { AppConfig } from "../../config/app.config.js";
import type { OAuthProvider } from "../users/schemas/user.schema.js";
import type { OAuthProfileInput } from "./auth.service.js";
import {
  OAuthState,
  OAuthStateDocument,
} from "./schemas/oauth-state.schema.js";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_FETCH_TIMEOUT_MS = 10_000;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
): string {
  const payload = success
    ? { type: "OAUTH_AUTH_SUCCESS" }
    : {
        type: "OAUTH_AUTH_ERROR",
        error: errorMessage || "Authentication failed.",
      };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success
    ? "Authentication successful. This window will close automatically."
    : "Authentication failed. You can close this window and try again.";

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
    this.appConfig = configService.getOrThrow<AppConfig>("app");
  }

  getCallbackRedirectUri(): string {
    return this.appConfig.oauthCallbackUrl;
  }

  getProviderStatus(): {
    google: boolean;
    github: boolean;
    callbackUrl: string;
  } {
    return {
      google: Boolean(
        this.appConfig.googleClientId && this.appConfig.googleClientSecret,
      ),
      github: Boolean(
        this.appConfig.githubClientId && this.appConfig.githubClientSecret,
      ),
      callbackUrl: this.getCallbackRedirectUri(),
    };
  }

  isHttpsContext(): boolean {
    return (
      this.appConfig.cookieSecure ||
      this.appConfig.appUrl.startsWith("https://")
    );
  }

  async createAuthorizationUrl(
    provider: OAuthProvider,
  ): Promise<OAuthAuthorizationResult> {
    if (provider === "google") {
      if (
        !this.appConfig.googleClientId ||
        !this.appConfig.googleClientSecret
      ) {
        throw new ServiceUnavailableException(
          "Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
        );
      }
    } else if (provider === "github") {
      if (
        !this.appConfig.githubClientId ||
        !this.appConfig.githubClientSecret
      ) {
        throw new ServiceUnavailableException(
          "GitHub OAuth is not configured on this server. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.",
        );
      }
    } else {
      throw new BadRequestException("Unsupported OAuth provider.");
    }

    const state = randomBytes(32).toString("hex");
    const nonce = randomBytes(32).toString("hex");
    const codeVerifier = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);

    await this.oauthStateModel.create({
      stateHash: sha256Hex(state),
      provider,
      nonceHash: sha256Hex(nonce),
      codeVerifier,
      expiresAt,
    });

    const redirectUri = this.getCallbackRedirectUri();

    if (provider === "google") {
      const params = new URLSearchParams({
        client_id: this.appConfig.googleClientId!,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        code_challenge: pkceChallenge(codeVerifier),
        code_challenge_method: "S256",
        prompt: "select_account",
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
      scope: "read:user user:email",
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
  ): Promise<{ provider: OAuthProvider; codeVerifier: string } | null> {
    if (!incomingState || !cookieNonce) return null;
    const stateHash = sha256Hex(incomingState);
    const entry = await this.oauthStateModel
      .findOneAndDelete({ stateHash })
      .exec();
    if (!entry) return null;
    if (entry.expiresAt.getTime() <= Date.now()) return null;

    if (!timingSafeHexEqual(entry.nonceHash, sha256Hex(cookieNonce))) {
      return null;
    }

    return {
      provider: entry.provider,
      codeVerifier: entry.codeVerifier,
    };
  }

  async exchangeCodeForProfile(
    provider: OAuthProvider,
    code: string,
    codeVerifier: string,
  ): Promise<OAuthProfileInput> {
    if (provider === "google") {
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
      throw new ServiceUnavailableException("Google OAuth is not configured.");
    }

    const tokenRes = await this.safeFetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          client_secret: clientSecret,
          code,
          code_verifier: codeVerifier,
          redirect_uri: this.getCallbackRedirectUri(),
        }),
      },
    );

    const tokenData = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenData.access_token) {
      this.logger.warn(
        `Google token exchange failed: ${tokenData.error || tokenRes.status}`,
      );
      throw new BadRequestException("Failed to authenticate with Google.");
    }

    const profileRes = await this.safeFetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: "application/json",
        },
      },
    );

    const profile = (await profileRes.json().catch(() => ({}))) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!profileRes.ok || !profile.sub || !profile.email) {
      throw new BadRequestException(
        "Google did not return a valid email profile.",
      );
    }

    return {
      provider: "google",
      providerAccountId: profile.sub,
      email: profile.email.toLowerCase().trim(),
      emailVerified: Boolean(profile.email_verified),
      name: profile.name?.trim() || profile.email.split("@")[0],
      avatarUrl: profile.picture || null,
    };
  }

  private async exchangeGitHubCode(code: string): Promise<OAuthProfileInput> {
    const clientId = this.appConfig.githubClientId;
    const clientSecret = this.appConfig.githubClientSecret;
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException("GitHub OAuth is not configured.");
    }

    const tokenRes = await this.safeFetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: this.getCallbackRedirectUri(),
        }),
      },
    );

    const tokenData = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
    };

    if (!tokenRes.ok || !tokenData.access_token) {
      this.logger.warn(
        `GitHub token exchange failed: ${tokenData.error || tokenRes.status}`,
      );
      throw new BadRequestException("Failed to authenticate with GitHub.");
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "GhostRequest-Auth/1.0",
    };

    const [userRes, emailsRes] = await Promise.all([
      this.safeFetch("https://api.github.com/user", { headers: ghHeaders }),
      this.safeFetch("https://api.github.com/user/emails", {
        headers: ghHeaders,
      }),
    ]);

    const userProfile = (await userRes.json().catch(() => ({}))) as {
      id?: number;
      login?: string;
      name?: string | null;
      email?: string | null;
      avatar_url?: string | null;
    };

    if (!userRes.ok || !userProfile.id) {
      throw new BadRequestException(
        "GitHub did not return a valid user profile.",
      );
    }

    const emails = emailsRes.ok
      ? ((await emailsRes.json().catch(() => [])) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>)
      : [];

    const primaryVerified =
      emails.find((e) => e.primary && e.verified) ??
      emails.find((e) => e.verified);

    const chosenEmail = primaryVerified?.email || userProfile.email || "";
    const isVerified = Boolean(primaryVerified?.verified);

    if (!chosenEmail) {
      throw new BadRequestException(
        "No email address is available from GitHub. Ensure your GitHub account has a verified email.",
      );
    }

    return {
      provider: "github",
      providerAccountId: String(userProfile.id),
      email: chosenEmail.toLowerCase().trim(),
      emailVerified: isVerified,
      name:
        userProfile.name?.trim() ||
        userProfile.login?.trim() ||
        chosenEmail.split("@")[0],
      avatarUrl: userProfile.avatar_url || null,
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
