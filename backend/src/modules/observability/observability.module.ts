import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { MetricsService } from './metrics.service.js';
import { OpsController } from './ops.controller.js';
import { RequestLoggingMiddleware } from './request-logging.middleware.js';
import { StructuredLoggerService } from './structured-logger.service.js';

@Global()
@Module({
  controllers: [HealthController, OpsController],
  providers: [MetricsService, StructuredLoggerService],
  exports: [MetricsService, StructuredLoggerService],
})
export class ObservabilityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestLoggingMiddleware).forRoutes('*');
  }
}
