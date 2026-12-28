import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { EmailProviderService } from '../notifications/email-provider.service.js';
import type { OAuthProvider } from '../users/schemas/user.schema.js';
import { SafeUserView, UsersService } from '../users/users.service.js';
import {
  renderPasswordChangedEmail,
  renderPasswordResetEmail,
  renderVerificationCodeEmail,
} from './email-templates.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import { AuthToken, AuthTokenDocument } from './schemas/auth-token.schema.js';

export interface AuthTokenResult {
  user: SafeUserView;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RegistrationResult {
  verificationRequired: true;
  email: string;
  emailSent: boolean;
  expiresAt: string;
  resendAvailableAt: string;
  resendCooldownSeconds: number;
  message: string;
}

export interface OAuthProfileInput {
  provider: OAuthProvider;
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl?: string | null;
}

interface RefreshJwtPayload {
  sub: string;
  email: string;
  jti: string;
  type: 'refresh';
  tv?: number;
  exp?: number;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function generateSixDigitCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly appConfig: AppConfig;
  private dummyPasswordHashPromise: Promise<string> | null = null;

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly emailProvider: EmailProviderService,
    @InjectModel(AuthToken.name)
    private readonly authTokenModel: Model<AuthTokenDocument>,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  private getDummyPasswordHash(): Promise<string> {
    if (!this.dummyPasswordHashPromise) {
      this.dummyPasswordHashPromise = argon2.hash(randomBytes(32).toString('hex'), {
        type: argon2.argon2id,
      });
    }
    return this.dummyPasswordHashPromise;
  }

  async register(dto: RegisterDto): Promise<RegistrationResult> {
    const normalizedEmail = dto.email.toLowerCase().trim();
    const existing = await this.usersService.findByEmail(normalizedEmail);
    if (existing) {
      if (!existing.emailVerified) {
        throw new ConflictException({
          message:
            'An unverified account with this email already exists. Please verify your email or request a new code.',
          code: 'EMAIL_NOT_VERIFIED',
          email: normalizedEmail,
        });
      }
      throw new ConflictException('An account with this email already exists.');
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    const user = await this.usersService.create({
      name: dto.name,
      email: normalizedEmail,
      organization: dto.organization,
      passwordHash,
      emailVerified: false,
    });

    const codeInfo = await this.createAndSendVerificationCode(
      user._id.toString(),
      user.name,
      user.email,
    );

    return {
      verificationRequired: true,
      email: user.email,
      emailSent: codeInfo.emailSent,
      expiresAt: codeInfo.expiresAt.toISOString(),
      resendAvailableAt: codeInfo.resendAvailableAt.toISOString(),
      resendCooldownSeconds: codeInfo.resendCooldownSeconds,
      message: codeInfo.emailSent
        ? 'Account created. We sent a 6-digit verification code to your email.'
        : 'Account created, but email delivery is not configured on this server. Configure SMTP to receive verification codes.',
    };
  }

  async verifyEmail(email: string, code: string): Promise<AuthTokenResult> {
    const normalizedEmail = email.toLowerCase().trim();
    const user = await this.usersService.findByEmailWithAuthSecrets(normalizedEmail);
    if (!user) {
      throw new BadRequestException({
        message: 'Invalid verification code.',
        code: 'INVALID_CODE',
      });
    }

    if (user.emailVerified) {
      throw new BadRequestException({
        message: 'This email address is already verified. Please sign in.',
        code: 'ALREADY_VERIFIED',
      });
    }

    const token = await this.authTokenModel
      .findOne({
        userId: user._id,
        type: 'email_verification',
        usedAt: null,
      })
      .sort({ createdAt: -1 })
      .exec();

    if (!token) {
      throw new BadRequestException({
        message: 'No active verification code found. Please request a new code.',
        code: 'CODE_EXPIRED',
      });
    }

    if (token.expiresAt.getTime() <= Date.now()) {
      await this.authTokenModel
        .updateOne({ _id: token._id }, { $set: { usedAt: new Date() } })
        .exec();
      throw new BadRequestException({
        message: 'Verification code has expired. Please request a new code.',
        code: 'CODE_EXPIRED',
      });
    }

    if (token.attempts >= token.maxAttempts) {
      throw new HttpException(
        {
          message: 'Too many incorrect attempts. Please request a new verification code.',
          code: 'MAX_ATTEMPTS_EXCEEDED',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const matches = await argon2.verify(token.tokenHash, code);
    if (!matches) {
      const updated = await this.authTokenModel
        .findOneAndUpdate(
          { _id: token._id, usedAt: null },
          { $inc: { attempts: 1 } },
          { new: true },
        )
        .exec();
      const attemptsUsed = updated?.attempts ?? token.attempts + 1;
      const remaining = Math.max(0, token.maxAttempts - attemptsUsed);
      if (remaining === 0) {
        await this.authTokenModel
          .updateOne({ _id: token._id }, { $set: { usedAt: new Date() } })
          .exec();
        throw new HttpException(
          {
            message: 'Too many incorrect attempts. Please request a new verification code.',
            code: 'MAX_ATTEMPTS_EXCEEDED',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new BadRequestException({
        message: `Invalid verification code. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`,
        code: 'INVALID_CODE',
        attemptsRemaining: remaining,
      });
    }

    // Atomic single-use consumption prevents concurrent replay of the same code.
    const consumed = await this.authTokenModel
      .findOneAndUpdate(
        {
          _id: token._id,
          usedAt: null,
          expiresAt: { $gt: new Date() },
        },
        { $set: { usedAt: new Date() } },
        { new: true },
      )
      .exec();

    if (!consumed) {
      throw new BadRequestException({
        message: 'Verification code has already been used or expired.',
        code: 'CODE_USED',
      });
    }

    // Invalidate any older unused verification codes for this user.
    await this.authTokenModel
      .updateMany(
        { userId: user._id, type: 'email_verification', usedAt: null },
        { $set: { usedAt: new Date() } },
      )
      .exec();

    const verifiedUser = (await this.usersService.markEmailVerified(user._id.toString())) ?? user;
    verifiedUser.emailVerified = true;

    return this.issueTokenPair(
      verifiedUser._id.toString(),
      verifiedUser.email,
      this.usersService.toSafeView(verifiedUser),
      verifiedUser.tokenVersion ?? 0,
      true,
    );
  }

  async resendVerificationCode(email: string): Promise<{
    sent: true;
    resendCooldownSeconds: number;
    message: string;
  }> {
    const normalizedEmail = email.toLowerCase().trim();
    const cooldownSeconds = Math.ceil(this.appConfig.emailVerificationResendCooldownMs / 1000);
    const genericResponse = {
      sent: true as const,
      resendCooldownSeconds: cooldownSeconds,
      message:
        'If an unverified account exists for that email, a new verification code has been sent.',
    };

    const user = await this.usersService.findByEmail(normalizedEmail);
    if (!user || user.emailVerified) {
      return genericResponse;
    }

    const latest = await this.authTokenModel
      .findOne({ userId: user._id, type: 'email_verification' })
      .sort({ createdAt: -1 })
      .exec();

    if (latest) {
      const elapsedMs = Date.now() - latest.lastSentAt.getTime();
      if (elapsedMs < this.appConfig.emailVerificationResendCooldownMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((this.appConfig.emailVerificationResendCooldownMs - elapsedMs) / 1000),
        );
        throw new HttpException(
          {
            message: `Please wait ${retryAfterSeconds}s before requesting another verification code.`,
            code: 'COOLDOWN_ACTIVE',
            retryAfterSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    await this.createAndSendVerificationCode(user._id.toString(), user.name, user.email);
    return genericResponse;
  }

  async login(dto: LoginDto): Promise<AuthTokenResult> {
    const normalizedEmail = dto.email.toLowerCase().trim();
    const user = await this.usersService.findByEmailWithAuthSecrets(normalizedEmail);

    if (!user || !user.passwordHash) {
      // Equalize timing to avoid revealing whether an account exists or uses OAuth-only.
      const dummy = await this.getDummyPasswordHash();
      await argon2.verify(dummy, dto.password).catch(() => false);
      throw new UnauthorizedException('Invalid email or password.');
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (!user.emailVerified) {
      throw new ForbiddenException({
        message: 'Please verify your email address before signing in.',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
    }

    return this.issueTokenPair(
      user._id.toString(),
      user.email,
      this.usersService.toSafeView(user),
      user.tokenVersion ?? 0,
      true,
    );
  }

  async requestPasswordReset(email: string): Promise<{ sent: true; message: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const genericResponse = {
      sent: true as const,
      message: 'If an account exists for that email, we sent a password reset link.',
    };

    const user = await this.usersService.findByEmail(normalizedEmail);
    if (!user) {
      return genericResponse;
    }

    const latest = await this.authTokenModel
      .findOne({ userId: user._id, type: 'password_reset' })
      .sort({ createdAt: -1 })
      .exec();

    if (latest) {
      const elapsedMs = Date.now() - latest.lastSentAt.getTime();
      if (elapsedMs < this.appConfig.passwordResetResendCooldownMs) {
        // Silent suppression avoids timing/status enumeration while still protecting inbox/rate.
        return genericResponse;
      }
    }

    // Invalidate any previously issued unused reset tokens.
    await this.authTokenModel
      .updateMany(
        { userId: user._id, type: 'password_reset', usedAt: null },
        { $set: { usedAt: new Date() } },
      )
      .exec();

    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.appConfig.passwordResetTtlMs);

    await this.authTokenModel.create({
      userId: user._id,
      type: 'password_reset',
      tokenHash,
      attempts: 0,
      maxAttempts: 1,
      usedAt: null,
      lastSentAt: now,
      expiresAt,
    });

    const resetUrl = `${this.appConfig.appUrl}/#/auth/reset-password?token=${encodeURIComponent(rawToken)}`;
    const rendered = renderPasswordResetEmail({
      name: user.name,
      resetUrl,
      expiresInMinutes: Math.round(this.appConfig.passwordResetTtlMs / 60_000),
    });

    const sendRes = await this.emailProvider.sendEmail({
      to: user.email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    if (!sendRes.sent) {
      this.logger.warn(
        `Password reset email could not be sent (configured=${sendRes.configured}).`,
      );
    }

    return genericResponse;
  }

  async validatePasswordResetToken(
    rawToken: string | undefined,
  ): Promise<{ valid: boolean; reason?: 'invalid' | 'expired' | 'used' }> {
    if (!rawToken || rawToken.trim().length < 20) {
      return { valid: false, reason: 'invalid' };
    }
    const tokenHash = sha256Hex(rawToken.trim());
    const token = await this.authTokenModel
      .findOne({ type: 'password_reset', tokenHash })
      .exec();

    if (!token) return { valid: false, reason: 'invalid' };
    if (token.usedAt) return { valid: false, reason: 'used' };
    if (token.expiresAt.getTime() <= Date.now()) return { valid: false, reason: 'expired' };
    return { valid: true };
  }

  async resetPassword(
    rawToken: string,
    newPassword: string,
  ): Promise<{ reset: true; message: string }> {
    const tokenHash = sha256Hex(rawToken.trim());
    const now = new Date();

    const consumed = await this.authTokenModel
      .findOneAndUpdate(
        {
          type: 'password_reset',
          tokenHash,
          usedAt: null,
          expiresAt: { $gt: now },
        },
        { $set: { usedAt: now } },
        { new: true },
      )
      .exec();

    if (!consumed) {
      const existing = await this.authTokenModel
        .findOne({ type: 'password_reset', tokenHash })
        .exec();
      if (!existing) {
        throw new BadRequestException({
          message: 'This password reset link is invalid.',
          code: 'INVALID_TOKEN',
        });
      }
      if (existing.usedAt) {
        throw new BadRequestException({
          message: 'This password reset link has already been used. Please request a new one.',
          code: 'TOKEN_USED',
        });
      }
      throw new BadRequestException({
        message: 'This password reset link has expired. Please request a new one.',
        code: 'TOKEN_EXPIRED',
      });
    }

    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });

    const updatedUser = await this.usersService.updatePasswordAndRevokeSessions(
      consumed.userId.toString(),
      passwordHash,
      true,
    );

    if (!updatedUser) {
      throw new BadRequestException('Associated account no longer exists.');
    }

    // Invalidate all remaining unused tokens (reset + verification) for this user.
    await this.authTokenModel
      .updateMany(
        { userId: updatedUser._id, usedAt: null },
        { $set: { usedAt: now } },
      )
      .exec();

    const notice = renderPasswordChangedEmail({ name: updatedUser.name });
    await this.emailProvider
      .sendEmail({
        to: updatedUser.email,
        subject: notice.subject,
        text: notice.text,
        html: notice.html,
      })
      .catch(() => undefined);

    return {
      reset: true,
      message: 'Password reset successfully. Please sign in with your new password.',
    };
  }

  async authenticateOAuthProfile(profile: OAuthProfileInput): Promise<AuthTokenResult> {
    const normalizedEmail = profile.email.toLowerCase().trim();
    if (!normalizedEmail || !profile.providerAccountId) {
      this.logger.warn(
        `OAuth authentication rejected: incomplete profile (provider=${profile.provider} hasEmail=${Boolean(normalizedEmail)} hasAccountId=${Boolean(profile.providerAccountId)})`,
      );
      throw new UnauthorizedException('OAuth provider returned incomplete account details.');
    }

    // 1. Check if this exact OAuth account is already linked.
    let user = await this.usersService.findByOAuthAccount(
      profile.provider,
      profile.providerAccountId,
    );

    if (user) {
      this.logger.debug(
        `OAuth sign-in matched existing linked account: provider=${profile.provider} userId=${user._id.toString()}`,
      );
    } else {
      // Never auto-link accounts using an unverified provider email.
      if (!profile.emailVerified) {
        this.logger.warn(
          `OAuth authentication rejected: unverified email (provider=${profile.provider})`,
        );
        throw new UnauthorizedException(
          `Your ${profile.provider} email address must be verified before signing in.`,
        );
      }

      // 2. Check for an existing account with the same email for secure account linking.
      const existingByEmail = await this.usersService.findByEmailWithAuthSecrets(normalizedEmail);
      const oauthAccount = {
        provider: profile.provider,
        providerAccountId: profile.providerAccountId,
        email: normalizedEmail,
        linkedAt: new Date(),
      };

      if (existingByEmail) {
        const wasUnverified = !existingByEmail.emailVerified;
        const alreadyLinkedSameProvider = (existingByEmail.oauthAccounts ?? []).some(
          (acc) => acc.provider === profile.provider,
        );
        if (alreadyLinkedSameProvider) {
          this.logger.warn(
            `OAuth linking rejected: email already linked to different ${profile.provider} account (userId=${existingByEmail._id.toString()})`,
          );
          throw new ConflictException(
            `This email is already linked to a different ${profile.provider} account.`,
          );
        }

        const linked = await this.usersService.linkOAuthAccount(
          existingByEmail._id.toString(),
          oauthAccount,
          {
            avatarUrl: existingByEmail.avatarUrl || profile.avatarUrl || null,
            markVerified: wasUnverified,
            // Clear any attacker-set password from an unverified signup to prevent pre-account takeover.
            clearUnverifiedPassword: wasUnverified,
          },
        );
        if (!linked) {
          this.logger.warn(
            `OAuth linking failed: atomic update returned null (provider=${profile.provider} userId=${existingByEmail._id.toString()})`,
          );
          throw new ConflictException('Unable to link OAuth account safely.');
        }

        if (wasUnverified) {
          await this.authTokenModel
            .updateMany(
              { userId: linked._id, type: 'email_verification', usedAt: null },
              { $set: { usedAt: new Date() } },
            )
            .exec();
        }
        this.logger.log(
          `OAuth account linked to existing user: provider=${profile.provider} userId=${linked._id.toString()} wasUnverified=${wasUnverified}`,
        );
        user = linked;
      } else {
        // 3. Create a brand-new verified OAuth user in MongoDB.
        try {
          user = await this.usersService.create({
            name: profile.name.trim() || normalizedEmail.split('@')[0],
            email: normalizedEmail,
            organization: 'Personal Workspace',
            passwordHash: null,
            emailVerified: true,
            avatarUrl: profile.avatarUrl ?? null,
            oauthAccount,
          });
          this.logger.log(
            `OAuth user created in MongoDB: provider=${profile.provider} userId=${user._id.toString()}`,
          );
        } catch (err) {
          const errorObj = err as { name?: string; code?: number | string; message?: string };
          const codeTag =
            typeof errorObj?.code === 'number' || typeof errorObj?.code === 'string'
              ? ` code=${String(errorObj.code)}`
              : '';
          this.logger.error(
            `OAuth user creation failed in MongoDB: provider=${profile.provider} errorName=${errorObj?.name || 'Error'}${codeTag} message=${errorObj?.message || 'unknown'}`,
          );
          throw err;
        }
      }
    }

    return this.issueTokenPair(
      user._id.toString(),
      user.email,
      this.usersService.toSafeView(user),
      user.tokenVersion ?? 0,
      true,
    );
  }

  async refresh(rawRefreshToken: string | undefined): Promise<AuthTokenResult> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is required.');
    }

    let payload: RefreshJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<RefreshJwtPayload>(rawRefreshToken, {
        secret: this.appConfig.jwtRefreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    if (payload.type !== 'refresh' || !payload.sub) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    const user = await this.usersService.findByIdWithRefreshToken(payload.sub);
    if (!user || !user.refreshTokenHash || !user.refreshTokenExpiresAt) {
      throw new UnauthorizedException('Session is no longer active.');
    }

    if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      await this.usersService.setRefreshToken(user._id.toString(), null, null);
      throw new UnauthorizedException('Session has been invalidated. Please sign in again.');
    }

    if (user.refreshTokenExpiresAt.getTime() <= Date.now()) {
      await this.usersService.setRefreshToken(user._id.toString(), null, null);
      throw new UnauthorizedException('Refresh token has expired.');
    }

    const tokenMatches = await argon2.verify(user.refreshTokenHash, rawRefreshToken);
    if (!tokenMatches) {
      // Possible refresh token reuse — revoke stored session immediately.
      await this.usersService.setRefreshToken(user._id.toString(), null, null);
      throw new UnauthorizedException('Invalid refresh token.');
    }

    return this.issueTokenPair(
      user._id.toString(),
      user.email,
      this.usersService.toSafeView(user),
      user.tokenVersion ?? 0,
      false,
    );
  }

  async logout(userId: string): Promise<{ loggedOut: true }> {
    await this.usersService.setRefreshToken(userId, null, null);
    return { loggedOut: true };
  }

  async getCurrentUser(userId: string): Promise<SafeUserView> {
    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new UnauthorizedException('Account not found.');
    }
    return this.usersService.toSafeView(user);
  }

  private async createAndSendVerificationCode(
    userId: string,
    name: string,
    email: string,
  ): Promise<{
    emailSent: boolean;
    expiresAt: Date;
    resendAvailableAt: Date;
    resendCooldownSeconds: number;
  }> {
    const userObjId = new Types.ObjectId(userId);
    // Invalidate any prior unused verification codes for this user.
    await this.authTokenModel
      .updateMany(
        { userId: userObjId, type: 'email_verification', usedAt: null },
        { $set: { usedAt: new Date() } },
      )
      .exec();

    const code = generateSixDigitCode();
    const tokenHash = await argon2.hash(code, { type: argon2.argon2id });
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.appConfig.emailVerificationTtlMs);
    const resendAvailableAt = new Date(
      now.getTime() + this.appConfig.emailVerificationResendCooldownMs,
    );

    await this.authTokenModel.create({
      userId: userObjId,
      type: 'email_verification',
      tokenHash,
      attempts: 0,
      maxAttempts: this.appConfig.emailVerificationMaxAttempts,
      usedAt: null,
      lastSentAt: now,
      expiresAt,
    });

    const rendered = renderVerificationCodeEmail({
      name,
      code,
      expiresInMinutes: Math.round(this.appConfig.emailVerificationTtlMs / 60_000),
    });

    const sendRes = await this.emailProvider.sendEmail({
      to: email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    if (!sendRes.sent) {
      this.logger.warn(
        `Verification code email could not be sent (configured=${sendRes.configured}).`,
      );
    }

    return {
      emailSent: sendRes.sent,
      expiresAt,
      resendAvailableAt,
      resendCooldownSeconds: Math.ceil(this.appConfig.emailVerificationResendCooldownMs / 1000),
    };
  }

  private async issueTokenPair(
    userId: string,
    email: string,
    userView: SafeUserView,
    tokenVersion: number,
    updateLastLogin: boolean,
  ): Promise<AuthTokenResult> {
    const accessToken = await this.jwtService.signAsync(
      { sub: userId, email, type: 'access', tv: tokenVersion },
      {
        secret: this.appConfig.jwtAccessSecret,
        expiresIn: this.appConfig.jwtAccessExpiresIn,
      },
    );

    const refreshToken = await this.jwtService.signAsync(
      { sub: userId, email, jti: randomUUID(), type: 'refresh', tv: tokenVersion },
      {
        secret: this.appConfig.jwtRefreshSecret,
        expiresIn: this.appConfig.jwtRefreshExpiresIn,
      },
    );

    const decoded = this.jwtService.decode(refreshToken) as { exp?: number } | null;
    const refreshExpiresAt = decoded?.exp
      ? new Date(decoded.exp * 1000)
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const refreshTokenHash = await argon2.hash(refreshToken, {
      type: argon2.argon2id,
    });

    await this.usersService.setRefreshToken(
      userId,
      refreshTokenHash,
      refreshExpiresAt,
      updateLastLogin,
    );

    return {
      user: userView,
      accessToken,
      refreshToken,
      refreshExpiresAt,
    };
  }
}
