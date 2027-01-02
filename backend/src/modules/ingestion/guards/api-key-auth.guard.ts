import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { ApiKeyEnvironment } from '../../api-keys/schemas/api-key.schema.js';
import { ApiKeysService } from '../../api-keys/api-keys.service.js';

export interface IngestContext {
  apiKeyId: string;
  projectId: string;
  ownerId: string;
  environment?: ApiKeyEnvironment | null;
}

export interface IngestRequest extends Request {
  ingestContext?: IngestContext;
}

@Injectable()
export class ApiKeyAuthGuard implements CanActivate {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<IngestRequest>();
    const rawKey = this.extractApiKey(request);

    if (!rawKey) {
      throw new UnauthorizedException('API key is required.');
    }

    const result = await this.apiKeysService.verifyRawKey(rawKey);
    if (!result.valid) {
      switch (result.reason) {
        case 'revoked':
          throw new UnauthorizedException('API key has been revoked.');
        case 'expired':
          throw new UnauthorizedException('API key has expired.');
        case 'project_unavailable':
          throw new ForbiddenException(
            'Associated project is archived or unavailable.',
          );
        default:
          throw new UnauthorizedException('Invalid API key.');
      }
    }

    request.ingestContext = {
      apiKeyId: result.apiKeyId,
      projectId: result.projectId,
      ownerId: result.ownerId,
      environment: result.environment ?? null,
    };

    // Safely update lastUsedAt without delaying ingestion or throwing.
    void this.apiKeysService.markUsed(result.apiKeyId).catch(() => undefined);

    return true;
  }

  private extractApiKey(req: Request): string | undefined {
    const headerKey = req.headers['x-api-key'];
    if (typeof headerKey === 'string' && headerKey.trim().length > 0) {
      return headerKey.trim();
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string') {
      if (authHeader.startsWith('ApiKey ')) {
        return authHeader.slice(7).trim();
      }
      if (authHeader.startsWith('Bearer gr_')) {
        return authHeader.slice(7).trim();
      }
    }
    return undefined;
  }
}
