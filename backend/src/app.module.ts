import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppConfig, loadAppConfig } from './config/app.config.js';
import { AiInvestigationModule } from './modules/ai-investigation/ai-investigation.module.js';
import { AlertsModule } from './modules/alerts/alerts.module.js';
import { ArchitectureModule } from './modules/architecture/architecture.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { ApiKeysModule } from './modules/api-keys/api-keys.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CommonModule } from './modules/common/common.module.js';
import { CostIntelligenceModule } from './modules/cost-intelligence/cost-intelligence.module.js';
import { DashboardsModule } from './modules/dashboards/dashboards.module.js';
import { DatabaseModule } from './modules/database/database.module.js';
import { DeletionModule } from './modules/deletion/deletion.module.js';
import { ErrorsModule } from './modules/errors/errors.module.js';
import { FeedbackModule } from './modules/feedback/feedback.module.js';
import { IncidentsModule } from './modules/incidents/incidents.module.js';
import { IssuesModule } from './modules/issues/issues.module.js';
import { LogsModule } from './modules/logs/logs.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OrganizationsModule } from './modules/organizations/organizations.module.js';
import { OtelModule } from './modules/otel/otel.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { ReleasesModule } from './modules/releases/releases.module.js';
import { SecurityIntelligenceModule } from './modules/security-intelligence/security-intelligence.module.js';
import { SlosModule } from './modules/slos/slos.module.js';
import { SyntheticsModule } from './modules/synthetics/synthetics.module.js';
import { TelemetryModule } from './modules/telemetry/telemetry.module.js';
import { IngestionModule } from './modules/ingestion/ingestion.module.js';
import { ObservabilityModule } from './modules/observability/observability.module.js';
import { RetentionModule } from './modules/retention/retention.module.js';
import { TracesModule } from './modules/traces/traces.module.js';
import { UsersModule } from './modules/users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [loadAppConfig],
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const appConfig = configService.getOrThrow<AppConfig>('app');
        return [
          {
            name: 'default',
            ttl: appConfig.throttleTtlMs,
            limit: appConfig.throttleLimit,
          },
          {
            name: 'auth',
            ttl: appConfig.authThrottleTtlMs,
            limit: appConfig.authThrottleLimit,
          },
        ];
      },
    }),
    ObservabilityModule,
    DeletionModule,
    CommonModule,
    DatabaseModule,
    UsersModule,
    AuthModule,
    OrganizationsModule,
    ProjectsModule,
    ApiKeysModule,
    TelemetryModule,
    ErrorsModule,
    AnalyticsModule,
    NotificationsModule,
    AlertsModule,
    RetentionModule,
    FeedbackModule,
    IngestionModule,
    IssuesModule,
    AiInvestigationModule,
    ArchitectureModule,
    IncidentsModule,
    ReleasesModule,
    OtelModule,
    SyntheticsModule,
    SlosModule,
    CostIntelligenceModule,
    DashboardsModule,
    SecurityIntelligenceModule,
    LogsModule,
    TracesModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
