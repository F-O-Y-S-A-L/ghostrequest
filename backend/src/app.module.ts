import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppConfig, loadAppConfig } from './config/app.config.js';
import { AlertsModule } from './modules/alerts/alerts.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { ApiKeysModule } from './modules/api-keys/api-keys.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CommonModule } from './modules/common/common.module.js';
import { DatabaseModule } from './modules/database/database.module.js';
import { DeletionModule } from './modules/deletion/deletion.module.js';
import { ErrorsModule } from './modules/errors/errors.module.js';
import { FeedbackModule } from './modules/feedback/feedback.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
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
