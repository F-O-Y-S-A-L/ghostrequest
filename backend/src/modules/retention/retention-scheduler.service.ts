import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config.js';
import { MetricsService } from '../observability/metrics.service.js';
import { RetentionService } from './retention.service.js';

@Injectable()
export class RetentionSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly retentionService: RetentionService,
    private readonly metricsService: MetricsService,
  ) {}

  onModuleInit(): void {
    const appConfig = this.configService.getOrThrow<AppConfig>('app');
    if (!appConfig.retentionCleanupEnabled) {
      return;
    }
    const intervalMs = Math.max(60_000, appConfig.retentionCleanupIntervalMs);
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    this.logger.log(`Retention cleanup scheduler started (interval: ${intervalMs}ms).`);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.retentionService.runCleanup();
    } catch (err) {
      this.metricsService.recordDbFailure();
      const message = err instanceof Error ? err.message : 'Unknown error';
      this.logger.error(`Retention cleanup failed: ${message}`);
    } finally {
      this.running = false;
    }
  }
}
