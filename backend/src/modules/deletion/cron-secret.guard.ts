import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import type { AppConfig } from '../../config/app.config.js';

function secretsMatch(provided: string, expected: string): boolean {
  const hashA = createHash('sha256').update(provided, 'utf8').digest();
  const hashB = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(hashA, hashB);
}

/**
 * Guards internal cron endpoints using CRON_SECRET via either `Authorization: Bearer <secret>`
 * (standard Vercel Cron header) or `x-cron-secret: <secret>`.
 */
@Injectable()
export class CronSecretGuard implements CanActivate {
  private readonly appConfig: AppConfig;

  constructor(configService: ConfigService) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  canActivate(context: ExecutionContext): boolean {
    const expected = this.appConfig.cronSecret;
    if (!expected) {
      throw new ServiceUnavailableException(
        'CRON_SECRET is not configured on this server.',
      );
    }

    const req = context.switchToHttp().getRequest<Request>();
    const headerSecret = req.headers['x-cron-secret'];
    const authHeader = req.headers.authorization;

    let provided = '';
    if (typeof headerSecret === 'string' && headerSecret.trim().length > 0) {
      provided = headerSecret.trim();
    } else if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      provided = authHeader.slice(7).trim();
    }

    if (!provided || !secretsMatch(provided, expected)) {
      throw new UnauthorizedException('Invalid or missing cron authorization secret.');
    }

    return true;
  }
}
