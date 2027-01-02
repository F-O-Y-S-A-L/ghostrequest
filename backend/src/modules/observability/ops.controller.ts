import { Controller, ForbiddenException, Get, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Connection } from 'mongoose';
import { Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { MetricsService } from './metrics.service.js';

@ApiTags('Operations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('ops')
export class OpsController {
  private readonly appConfig: AppConfig;

  constructor(
    private readonly metricsService: MetricsService,
    private readonly configService: ConfigService,
    @InjectConnection() private readonly connection: Connection,
  ) {
    this.appConfig = this.configService.getOrThrow<AppConfig>('app');
  }

  private assertPlatformAdmin(user: AuthenticatedUser): void {
    const normalizedEmail = (user.email ?? '').trim().toLowerCase();
    const isAdmin =
      normalizedEmail.length > 0 &&
      this.appConfig.betaAdminEmails.length > 0 &&
      this.appConfig.betaAdminEmails.includes(normalizedEmail);
    if (!isAdmin) {
      throw new ForbiddenException(
        'Platform administrator access is required to view instance operational metrics.',
      );
    }
  }

  @Get('metrics')
  @ApiOperation({
    summary:
      'Get per-instance operational metrics snapshot (platform administrators only)',
  })
  @ApiForbiddenResponse({
    description: 'Platform administrator access is required.',
  })
  getMetrics(@CurrentUser() user: AuthenticatedUser) {
    this.assertPlatformAdmin(user);
    return this.metricsService.getSnapshot();
  }

  @Get('limits')
  @ApiOperation({
    summary:
      'Get real configured platform rate limits, payload caps, retention defaults, and current user resource counts',
  })
  async getLimits(@CurrentUser() user: AuthenticatedUser) {
    const db = this.connection.db;
    let activeProjects = 0;
    let totalProjects = 0;
    if (db && Types.ObjectId.isValid(user.sub)) {
      const ownerObjId = new Types.ObjectId(user.sub);
      const [active, total] = await Promise.all([
        db.collection('projects').countDocuments({ ownerId: ownerObjId, status: 'active' }),
        db.collection('projects').countDocuments({ ownerId: ownerObjId }),
      ]);
      activeProjects = active;
      totalProjects = total;
    }

    return {
      appVersion: this.appConfig.appVersion,
      ingestion: {
        maxBatchSize: this.appConfig.ingestMaxBatchSize,
        maxBodyBytes: this.appConfig.ingestMaxBodyBytes,
        maxMetadataBytes: this.appConfig.ingestMaxMetadataBytes,
        maxStackTraceChars: this.appConfig.ingestMaxStackTraceChars,
        requestsPerWindow: this.appConfig.ingestThrottleLimit,
        eventsPerWindow: this.appConfig.ingestEventsPerWindow,
        windowMs: this.appConfig.ingestThrottleTtlMs,
        enforcementScope: 'per-api-instance-in-memory',
      },
      api: {
        requestsPerWindow: this.appConfig.throttleLimit,
        windowMs: this.appConfig.throttleTtlMs,
        authRequestsPerWindow: this.appConfig.authThrottleLimit,
        authWindowMs: this.appConfig.authThrottleTtlMs,
      },
      retention: {
        defaultTraceRetentionDays: this.appConfig.traceRetentionDays,
        notificationRetentionDays: this.appConfig.notificationRetentionDays,
        resolvedErrorRetentionDays: this.appConfig.resolvedErrorRetentionDays,
        cleanupEnabled: this.appConfig.retentionCleanupEnabled,
        cleanupIntervalMs: this.appConfig.retentionCleanupIntervalMs,
      },
      currentUsage: {
        activeProjects,
        totalProjects,
        maxProjectsLimit: null, // No hard project count cap enforced in beta
      },
    };
  }
}
