import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config.js';
import { IssueDetectionService } from './issue-detection.service.js';

@Injectable()
export class IssueEvaluatorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IssueEvaluatorService.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly detectionService: IssueDetectionService,
  ) {}

  onModuleInit(): void {
    const appConfig = this.configService.getOrThrow<AppConfig>('app');
    if (!appConfig.alertEvaluatorEnabled) {
      return;
    }
    const intervalMs = Math.max(30_000, appConfig.alertEvaluationIntervalMs);
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    this.logger.log(`Issue detection evaluator started (interval: ${intervalMs}ms).`);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      const res = await this.detectionService.runAllEnabledRules();
      if (res.issuesCreated > 0 || res.issuesReopened > 0) {
        this.logger.log(
          `Issue detection created ${res.issuesCreated} and reopened ${res.issuesReopened} issue(s) across ${res.evaluatedRules} rule(s).`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      this.logger.error(`Issue detection tick failed: ${message}`);
    } finally {
      this.isRunning = false;
    }
  }
}
