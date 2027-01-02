import { Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { CronSecretGuard } from '../deletion/cron-secret.guard.js';
import { SyntheticsService } from './synthetics.service.js';

/**
 * Protected external scheduler endpoint for serverless deployments (e.g., Vercel Cron)
 * where the in-process interval scheduler should be disabled (SYNTHETICS_ENABLED=false).
 */
@ApiExcludeController()
@Controller('internal/cron')
export class SyntheticsCronController {
  constructor(private readonly syntheticsService: SyntheticsService) {}

  @Get('synthetics')
  @SkipThrottle()
  @UseGuards(CronSecretGuard)
  @HttpCode(HttpStatus.OK)
  async runViaGet() {
    return this.syntheticsService.runDueChecksDetailed();
  }

  @Post('synthetics')
  @SkipThrottle()
  @UseGuards(CronSecretGuard)
  @HttpCode(HttpStatus.OK)
  async runViaPost() {
    return this.syntheticsService.runDueChecksDetailed();
  }
}
