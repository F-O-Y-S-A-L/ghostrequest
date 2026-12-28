import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AppConfig } from '../../../config/app.config.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { UsersService } from '../../users/users.service.js';

interface JwtAccessPayload {
  sub: string;
  email: string;
  type: string;
  tv?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    configService: ConfigService,
    private readonly usersService: UsersService,
  ) {
    const appConfig = configService.getOrThrow<AppConfig>('app');
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: appConfig.jwtAccessSecret,
    });
  }

  async validate(payload: JwtAccessPayload): Promise<AuthenticatedUser> {
    if (!payload || payload.type !== 'access' || !payload.sub || !payload.email) {
      throw new UnauthorizedException('Invalid access token.');
    }
    const user = await this.usersService.findById(payload.sub);
    if (!user) {
      throw new UnauthorizedException('Account is no longer active.');
    }
    if ((user.accountStatus ?? 'active') !== 'active') {
      throw new UnauthorizedException({
        message: 'This account is scheduled for deletion and cannot access protected resources.',
        code: 'ACCOUNT_PENDING_DELETION',
        scheduledDeletionAt: user.scheduledDeletionAt
          ? user.scheduledDeletionAt.toISOString()
          : undefined,
      });
    }
    const currentVersion = user.tokenVersion ?? 0;
    const tokenVersion = payload.tv ?? 0;
    if (tokenVersion !== currentVersion) {
      throw new UnauthorizedException('Session has been invalidated. Please sign in again.');
    }
    return {
      sub: payload.sub,
      email: payload.email,
    };
  }
}
