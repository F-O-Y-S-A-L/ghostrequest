import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/app.config.js';
import { MetricsService } from '../observability/metrics.service.js';
import { AlertsService } from './alerts.service.js';

@Injectable()
export class AlertsEvaluatorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertsEvaluatorService.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly alertsService: AlertsService,
    @Optional() private readonly metricsService?: MetricsService,
  ) {}

  onModuleInit(): void {
    const appConfig = this.configService.getOrThrow<AppConfig>('app');
    if (!appConfig.alertEvaluatorEnabled) {
      return;
    }

    const intervalMs = Math.max(10_000, appConfig.alertEvaluationIntervalMs);
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    this.logger.log(`Alert evaluator started (interval: ${intervalMs}ms).`);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      const summary = await this.alertsService.evaluateAllEnabledRules();
      this.metricsService?.recordAlertEvaluation(summary.triggeredCount);
      if (summary.triggeredCount > 0 || (summary.escalatedCount ?? 0) > 0) {
        this.logger.log(
          `Alert evaluation triggered ${summary.triggeredCount} alert(s), escalated ${summary.escalatedCount ?? 0} out of ${summary.evaluatedCount} rule(s).`,
        );
      }
    } catch (err) {
      this.metricsService?.recordAlertEvaluationFailure();
      const message = err instanceof Error ? err.message : 'Unknown error';
      this.logger.error(`Alert evaluation tick failed: ${message}`);
    } finally {
      this.isRunning = false;
    }
  }
}
