import { Global, Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AccountDeletionCronController } from './account-deletion-cron.controller.js';
import { AccountDeletionWorkerService } from './account-deletion-worker.service.js';
import { CronSecretGuard } from './cron-secret.guard.js';
import { DataDeletionService } from './data-deletion.service.js';

@Global()
@Module({
  imports: [NotificationsModule],
  controllers: [AccountDeletionCronController],
  providers: [DataDeletionService, AccountDeletionWorkerService, CronSecretGuard],
  exports: [DataDeletionService, AccountDeletionWorkerService, CronSecretGuard],
})
export class DeletionModule {}
