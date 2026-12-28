import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import type { Connection, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import {
  renderAccountDeletionReminderEmail,
  renderAccountPermanentlyDeletedEmail,
} from '../auth/email-templates.js';
import { EmailProviderService } from '../notifications/email-provider.service.js';
import { DataDeletionService } from './data-deletion.service.js';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export interface DeletionWorkerSummary {
  reminders7dSent: number;
  reminders24hSent: number;
  accountsDeleted: number;
  accountsFailed: number;
  skippedLocked: number;
  processedAt: string;
}

interface PendingUserDoc {
  _id: Types.ObjectId;
  email: string;
  name: string;
  accountStatus: string;
  scheduledDeletionAt: Date;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Deployment-compatible scheduled worker invoked via a protected cron endpoint.
 * Handles 7-day and 24-hour reminder emails and atomic lease-locked permanent
 * deletion for accounts whose grace period deadline has passed.
 */
@Injectable()
export class AccountDeletionWorkerService {
  private readonly logger = new Logger(AccountDeletionWorkerService.name);
  private readonly appConfig: AppConfig;

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly dataDeletionService: DataDeletionService,
    private readonly emailProvider: EmailProviderService,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  async processScheduledDeletions(now = new Date()): Promise<DeletionWorkerSummary> {
    const db = this.connection.db;
    if (!db) {
      throw new Error('Database connection is not ready.');
    }

    const summary: DeletionWorkerSummary = {
      reminders7dSent: 0,
      reminders24hSent: 0,
      accountsDeleted: 0,
      accountsFailed: 0,
      skippedLocked: 0,
      processedAt: now.toISOString(),
    };

    const batchSize = this.appConfig.deletionWorkerBatchSize;
    const lockCutoff = new Date(now.getTime() - this.appConfig.deletionWorkerLockTtlMs);

    summary.reminders7dSent = await this.sendReminders(
      '7 days',
      'deletionReminder7dSentAt',
      new Date(now.getTime() + TWENTY_FOUR_HOURS_MS),
      new Date(now.getTime() + SEVEN_DAYS_MS),
      now,
      batchSize,
    );

    summary.reminders24hSent = await this.sendReminders(
      '24 hours',
      'deletionReminder24hSentAt',
      now,
      new Date(now.getTime() + TWENTY_FOUR_HOURS_MS),
      now,
      batchSize,
    );

    const usersColl = db.collection<PendingUserDoc>('users');
    const attemptedDeletionIds: Types.ObjectId[] = [];

    // Process due accounts one by one with an atomic lease lock so concurrent cron runs never collide.
    for (let i = 0; i < batchSize; i++) {
      const claimFilter: Record<string, unknown> = {
        $or: [
          {
            accountStatus: 'pending_deletion',
            scheduledDeletionAt: { $lte: now },
          },
          {
            accountStatus: 'deleting',
            scheduledDeletionAt: { $lte: now },
            $or: [
              { deletionLockAcquiredAt: null },
              { deletionLockAcquiredAt: { $lte: lockCutoff } },
            ],
          },
        ],
      };
      if (attemptedDeletionIds.length > 0) {
        claimFilter._id = { $nin: attemptedDeletionIds };
      }

      const claimed = await usersColl.findOneAndUpdate(
        claimFilter,
        {
          $set: {
            accountStatus: 'deleting',
            deletionLockAcquiredAt: now,
          },
        },
        {
          returnDocument: 'after',
          sort: { scheduledDeletionAt: 1 },
        },
      );

      if (!claimed) break;
      attemptedDeletionIds.push(claimed._id);

      const userId = claimed._id.toString();
      const recipientEmail = claimed.email;
      const recipientName = claimed.name;

      try {
        await this.dataDeletionService.deleteAccountPermanently(userId);
        summary.accountsDeleted += 1;

        const rendered = renderAccountPermanentlyDeletedEmail({ name: recipientName });
        const emailRes = await this.emailProvider
          .sendEmail({
            to: recipientEmail,
            subject: rendered.subject,
            text: rendered.text,
            html: rendered.html,
          })
          .catch((err: unknown) => {
            this.logger.warn(
              `Final deletion confirmation email failed (userId=${userId}): ${err instanceof Error ? err.message : 'unknown'}`,
            );
            return { sent: false, configured: true };
          });

        if (!emailRes.sent) {
          this.logger.warn(
            `Final deletion email not sent (userId=${userId} configured=${emailRes.configured}).`,
          );
        }

        this.logger.log(`Account permanently deleted after grace period: userId=${userId}`);
      } catch (err) {
        summary.accountsFailed += 1;
        const message = err instanceof Error ? err.message : 'Unknown deletion error';
        this.logger.error(
          `Permanent deletion failed; releasing lock for retry (userId=${userId}): ${message}`,
        );
        await usersColl
          .updateOne(
            { _id: claimed._id, accountStatus: 'deleting' },
            {
              $set: {
                accountStatus: 'pending_deletion',
                deletionLockAcquiredAt: null,
                lastDeletionError: message.slice(0, 500),
              },
            },
          )
          .catch(() => undefined);
      }
    }

    return summary;
  }

  private async sendReminders(
    windowLabel: '7 days' | '24 hours',
    fieldName: 'deletionReminder7dSentAt' | 'deletionReminder24hSentAt',
    afterExclusive: Date,
    beforeInclusive: Date,
    now: Date,
    limit: number,
  ): Promise<number> {
    const db = this.connection.db;
    if (!db) return 0;

    const usersColl = db.collection<PendingUserDoc>('users');
    const authTokensColl = db.collection('auth_tokens');
    const attemptedReminderIds: Types.ObjectId[] = [];
    let sentCount = 0;

    for (let i = 0; i < limit; i++) {
      const filter: Record<string, unknown> = {
        accountStatus: 'pending_deletion',
        scheduledDeletionAt: { $gt: afterExclusive, $lte: beforeInclusive },
        [fieldName]: null,
      };
      if (attemptedReminderIds.length > 0) {
        filter._id = { $nin: attemptedReminderIds };
      }

      // Atomic claim prevents duplicate reminders when multiple cron invocations overlap.
      const claimed = await usersColl.findOneAndUpdate(
        filter,
        {
          $set: { [fieldName]: now },
        },
        {
          returnDocument: 'after',
          sort: { scheduledDeletionAt: 1 },
        },
      );

      if (!claimed) break;
      attemptedReminderIds.push(claimed._id);

      const rawToken = randomBytes(32).toString('base64url');
      let tokenId: Types.ObjectId | null = null;
      try {
        const insertRes = await authTokensColl.insertOne({
          userId: claimed._id,
          type: 'deletion_cancel',
          purpose: 'cancel_deletion',
          tokenHash: sha256Hex(rawToken),
          attempts: 0,
          maxAttempts: 1,
          usedAt: null,
          lastSentAt: now,
          expiresAt: claimed.scheduledDeletionAt,
          createdAt: now,
          updatedAt: now,
        });
        tokenId = insertRes.insertedId as Types.ObjectId;

        const recoveryUrl = `${this.appConfig.appUrl}/#/account/recover?token=${encodeURIComponent(rawToken)}`;
        const rendered = renderAccountDeletionReminderEmail({
          name: claimed.name,
          windowLabel,
          scheduledDeletionAt: claimed.scheduledDeletionAt,
          recoveryUrl,
        });

        const res = await this.emailProvider.sendEmail({
          to: claimed.email,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
        });

        if (!res.sent) {
          // Revert claim so the reminder retries on the next run once SMTP recovers.
          await usersColl.updateOne(
            { _id: claimed._id, [fieldName]: now },
            { $set: { [fieldName]: null } },
          );
          if (tokenId) {
            await authTokensColl.deleteOne({ _id: tokenId }).catch(() => undefined);
          }
          if (!res.configured) {
            this.logger.warn(
              `Skipping remaining ${windowLabel} deletion reminders: SMTP is not configured.`,
            );
            break;
          }
          continue;
        }

        sentCount += 1;
      } catch (err) {
        this.logger.warn(
          `Failed to send ${windowLabel} deletion reminder (userId=${claimed._id.toString()}): ${err instanceof Error ? err.message : 'unknown'}`,
        );
        await usersColl
          .updateOne(
            { _id: claimed._id, [fieldName]: now },
            { $set: { [fieldName]: null } },
          )
          .catch(() => undefined);
        if (tokenId) {
          await authTokensColl.deleteOne({ _id: tokenId }).catch(() => undefined);
        }
      }
    }

    return sentCount;
  }
}
