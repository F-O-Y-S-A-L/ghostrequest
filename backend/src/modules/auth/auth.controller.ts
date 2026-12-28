import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { AppConfig } from '../../config/app.config.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { DataDeletionService } from '../deletion/data-deletion.service.js';
import type { OAuthProvider } from '../users/schemas/user.schema.js';
import { AuthService } from './auth.service.js';
import {
  CancelAccountDeletionDto,
  OAuthReauthUrlDto,
  RequestAccountDeletionDto,
} from './dto/account-deletion.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendVerificationDto } from './dto/resend-verification.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { OAuthReauthGuard } from './guards/oauth-reauth.guard.js';
import { OAuthService } from './oauth.service.js';

export const REFRESH_COOKIE_NAME = 'gr_refresh_token';
export const OAUTH_STATE_COOKIE_NAME = 'oauth_state_nonce';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  private readonly appConfig: AppConfig;

  constructor(
    private readonly authService: AuthService,
    private readonly oauthService: OAuthService,
    private readonly deletionService: DataDeletionService,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  @Post('register')
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Register an unverified account and send a 6-digit verification code' })
  @ApiConflictResponse({ description: 'Email is already registered.' })
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Verify email address using the 6-digit code and sign in' })
  async verifyEmail(
    @Body() dto: VerifyEmailDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyEmail(dto.email, dto.code);
    this.setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
    return {
      user: result.user,
      accessToken: result.accessToken,
    };
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Resend 6-digit email verification code with cooldown protection' })
  async resendVerification(@Body() dto: ResendVerificationDto) {
    return this.authService.resendVerificationCode(dto.email);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Authenticate with email and password' })
  @ApiOkResponse({ description: 'Returns JWT access token and user profile.' })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials.' })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto);
    this.setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
    return {
      user: result.user,
      accessToken: result.accessToken,
    };
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Request a password reset email without revealing account existence' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.requestPasswordReset(dto.email);
  }

  @Get('reset-password/validate')
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Validate a password reset token before showing the reset form' })
  async validateResetToken(@Query('token') token: string | undefined) {
    return this.authService.validatePasswordResetToken(token);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Reset password using a single-use token and revoke all sessions' })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.resetPassword(dto.token, dto.password);
    this.clearRefreshCookie(res);
    return result;
  }

  @Get('oauth/providers')
  @ApiOperation({ summary: 'Check which social OAuth providers are configured on this server' })
  getOAuthProviders() {
    return this.oauthService.getProviderStatus();
  }

  @Get('oauth/:provider/url')
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Generate OAuth provider authorization URL with CSRF state cookie' })
  async getOAuthUrl(
    @Param('provider') providerParam: string,
    @Query('mode') modeParam: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (providerParam !== 'google' && providerParam !== 'github') {
      throw new BadRequestException('Unsupported OAuth provider. Use google or github.');
    }
    const provider: OAuthProvider = providerParam;
    const intent =
      modeParam === 'register'
        ? 'register'
        : modeParam === 'reauth_cancel'
          ? 'reauth_cancel'
          : 'login';
    const { url, nonce } = await this.oauthService.createAuthorizationUrl(provider, intent);
    const isHttps = this.oauthService.isHttpsContext();
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      path: '/auth/callback',
      maxAge: 10 * 60 * 1000,
    });
    return { url };
  }

  @Post('oauth/:provider/reauth-url')
  @HttpCode(HttpStatus.OK)
  @UseGuards(OAuthReauthGuard)
  @ApiBearerAuth()
  @Throttle({ auth: {} })
  @ApiOperation({
    summary:
      'Generate OAuth re-authentication URL for deletion confirmation (reauth_delete, JWT required) or recovery cancellation (reauth_cancel)',
  })
  async getOAuthReauthUrl(
    @Param('provider') providerParam: string,
    @Body() dto: OAuthReauthUrlDto,
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertAllowedOrigin(req);
    if (providerParam !== 'google' && providerParam !== 'github') {
      throw new BadRequestException('Unsupported OAuth provider. Use google or github.');
    }

    const intent = dto?.intent === 'reauth_cancel' ? 'reauth_cancel' : 'reauth_delete';
    let targetUserId: string | null = null;
    if (intent === 'reauth_delete') {
      if (!user?.sub) {
        throw new UnauthorizedException(
          'Authentication is required to re-authenticate for account deletion.',
        );
      }
      targetUserId = user.sub;
    } else if (dto?.cancelToken) {
      targetUserId = await this.authService.resolvePendingDeletionUserIdForCancelToken(
        dto.cancelToken,
      );
    }

    const { url, nonce } = await this.oauthService.createAuthorizationUrl(
      providerParam,
      intent,
      targetUserId,
    );
    const isHttps = this.oauthService.isHttpsContext();
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      path: '/auth/callback',
      maxAge: 10 * 60 * 1000,
    });
    return { url };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: {} })
  @ApiOperation({ summary: 'Rotate refresh cookie and issue new access token' })
  @ApiUnauthorizedResponse({ description: 'Missing, invalid, or revoked refresh token.' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertAllowedOrigin(req);
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    try {
      const result = await this.authService.refresh(rawRefreshToken);
      this.setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
      return {
        user: result.user,
        accessToken: result.accessToken,
      };
    } catch (error) {
      this.clearRefreshCookie(res);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke refresh session and clear cookie' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertAllowedOrigin(req);
    const result = await this.authService.logout(user.sub);
    this.clearRefreshCookie(res);
    return result;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the currently authenticated user profile' })
  async getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getCurrentUser(user.sub);
  }

  @Post('account/request-deletion')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Throttle({ auth: {} })
  @ApiOperation({
    summary:
      'Schedule account deletion with a 30-day grace period, immediately revoking all sessions and API keys',
  })
  async requestAccountDeletion(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestAccountDeletionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertAllowedOrigin(req);
    const result = await this.authService.requestAccountDeletion(user.sub, dto);
    this.clearRefreshCookie(res);
    return result;
  }

  @Get('account/recovery/validate')
  @Throttle({ auth: {} })
  @ApiOperation({
    summary: 'Validate an account deletion recovery token without exposing full account details',
  })
  async validateRecoveryToken(@Query('token') token: string | undefined) {
    return this.authService.validateRecoveryToken(token);
  }

  @Post('account/cancel-deletion')
  @HttpCode(HttpStatus.OK)
  @Throttle({ auth: {} })
  @ApiOperation({
    summary:
      'Cancel a pending account deletion within the 30-day grace period after fresh identity verification',
  })
  async cancelAccountDeletion(
    @Body() dto: CancelAccountDeletionDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertAllowedOrigin(req);
    const result = await this.authService.cancelAccountDeletion(dto);
    this.clearRefreshCookie(res);
    return result;
  }

  @Delete('account')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Deprecated immediate deletion route; returns 400 because all account deletions use the 30-day grace period',
  })
  async deleteAccount(@Req() req: Request) {
    this.assertAllowedOrigin(req);
    void this.deletionService;
    throw new BadRequestException({
      code: 'GRACE_PERIOD_REQUIRED',
      message:
        'Immediate permanent deletion is disabled. Use POST /api/v1/auth/account/request-deletion to start the 30-day grace period.',
    });
  }

  private setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
    res.cookie(REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.appConfig.cookieSecure,
      sameSite: this.appConfig.cookieSameSite,
      path: '/api/v1/auth',
      expires: expiresAt,
      ...(this.appConfig.cookieDomain ? { domain: this.appConfig.cookieDomain } : {}),
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: this.appConfig.cookieSecure,
      sameSite: this.appConfig.cookieSameSite,
      path: '/api/v1/auth',
      ...(this.appConfig.cookieDomain ? { domain: this.appConfig.cookieDomain } : {}),
    });
  }

  private assertAllowedOrigin(req: Request): void {
    const origin = req.headers.origin;
    if (origin) {
      if (!this.appConfig.corsOrigins.includes(origin)) {
        throw new ForbiddenException('Request origin is not permitted.');
      }
      return;
    }

    // In production, require either a matching Origin header or the custom anti-CSRF header.
    if (this.appConfig.nodeEnv === 'production') {
      const requestedWith = req.headers['x-requested-with'];
      if (requestedWith !== 'GhostRequest') {
        throw new ForbiddenException('Missing required request origin verification.');
      }
    }
  }
}
