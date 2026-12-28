import { Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { AccountDeletionWorkerService } from './account-deletion-worker.service.js';
import { CronSecretGuard } from './cron-secret.guard.js';

@ApiExcludeController()
@Controller('internal/cron')
export class AccountDeletionCronController {
  constructor(private readonly worker: AccountDeletionWorkerService) {}

  @Get('account-deletion')
  @SkipThrottle()
  @UseGuards(CronSecretGuard)
  @HttpCode(HttpStatus.OK)
  async runViaGet() {
    return this.worker.processScheduledDeletions();
  }

  @Post('account-deletion')
  @SkipThrottle()
  @UseGuards(CronSecretGuard)
  @HttpCode(HttpStatus.OK)
  async runViaPost() {
    return this.worker.processScheduledDeletions();
  }
}
