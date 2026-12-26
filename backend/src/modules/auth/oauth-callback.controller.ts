import { Controller, Get, Logger, Query, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiExcludeController } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import type { AppConfig } from "../../config/app.config.js";
import { AuthService } from "./auth.service.js";
import {
  OAUTH_STATE_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from "./auth.controller.js";
import { OAuthService } from "./oauth.service.js";

function buildCallbackResponse(
  success: boolean,
  frontendOrigin: string,
  errorMessage?: string,
): { html: string; csp: string } {
  const payload = success
    ? { type: "OAUTH_AUTH_SUCCESS" }
    : {
        type: "OAUTH_AUTH_ERROR",
        error: errorMessage || "Authentication failed.",
      };

  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const safeFrontendOrigin = JSON.stringify(frontendOrigin);

  const scriptBody = `(function(){
    var msg=${safeJson};
    if(window.opener){
      window.opener.postMessage(msg,${safeFrontendOrigin});
      window.close();
    } else {
      window.location.href=${safeFrontendOrigin}+(msg.type==='OAUTH_AUTH_SUCCESS'?'#/overview':'#/auth/login');
    }
  })();`;

  const scriptHash = createHash("sha256")
    .update(scriptBody, "utf8")
    .digest("base64");

  const statusText = success
    ? "Authentication successful. This window will close automatically."
    : "Authentication failed. You can close this window and try again.";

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
@Controller("auth")
export class OAuthCallbackController {
  private readonly logger = new Logger(OAuthCallbackController.name);
  private readonly appConfig: AppConfig;

  constructor(
    private readonly oauthService: OAuthService,
    private readonly authService: AuthService,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>("app");
  }

  @Get(["callback", "callback/"])
  @Throttle({ auth: {} })
  async handleCallback(
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Query("error") oauthError: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const isHttps = this.oauthService.isHttpsContext();
    const stateNonce = req.cookies?.[OAUTH_STATE_COOKIE_NAME] as
      | string
      | undefined;

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? "none" : "lax",
      path: "/auth/callback",
    });

    const sendHtml = (status: number, success: boolean, message?: string) => {
      const { html, csp } = buildCallbackResponse(
        success,
        this.appConfig.appUrl,
        message,
      );

      res.setHeader("Content-Security-Policy", csp);
      res.status(status).type("html").send(html);
    };

    if (oauthError || !code) {
      sendHtml(
        400,
        false,
        oauthError === "access_denied"
          ? "Sign-in was cancelled."
          : oauthError || "Authorization failed.",
      );
      return;
    }

    const consumed = await this.oauthService.consumeState(state, stateNonce);
    if (!consumed) {
      sendHtml(
        400,
        false,
        "Invalid or expired OAuth session state. Please try again.",
      );
      return;
    }

    try {
      const profile = await this.oauthService.exchangeCodeForProfile(
        consumed.provider,
        code,
        consumed.codeVerifier,
      );
      const result = await this.authService.authenticateOAuthProfile(profile);

      res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, {
        httpOnly: true,
        secure: this.appConfig.cookieSecure,
        sameSite: this.appConfig.cookieSameSite,
        path: "/api/v1/auth",
        expires: result.refreshExpiresAt,
        ...(this.appConfig.cookieDomain
          ? { domain: this.appConfig.cookieDomain }
          : {}),
      });

      sendHtml(200, true);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Unable to complete OAuth sign-in.";
      this.logger.warn(
        `OAuth callback failed for ${consumed.provider}: ${message}`,
      );
      // Use 400/500 (never 502/503/504 which proxies may intercept).
      sendHtml(500, false, message);
    }
  }
}
