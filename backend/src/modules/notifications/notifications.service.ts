import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import { AppConfig } from '../../config/app.config.js';
import { MetricsService } from '../observability/metrics.service.js';
import { UsersService } from '../users/users.service.js';
import {
  ListNotificationsQueryDto,
  UpdateNotificationPreferencesDto,
} from './dto/notifications.dto.js';
import { EmailProviderService } from './email-provider.service.js';
import {
  NotificationPreference,
  NotificationPreferenceDocument,
} from './schemas/notification-preference.schema.js';
import {
  AlertSeverity,
  Notification,
  type NotificationChannel,
  NotificationDocument,
} from './schemas/notification.schema.js';
import type { IntegrationPriority } from './schemas/notification-integration.schema.js';
import { NotificationIntegrationsService } from './notification-integrations.service.js';

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  info: 1,
  warning: 2,
  critical: 3,
};

export interface NotificationView {
  id: string;
  projectId: string;
  ownerId: string;
  alertEventId: string;
  channel: NotificationChannel;
  recipient: string;
  severity: AlertSeverity;
  priority?: IntegrationPriority | null;
  title: string;
  message: string;
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  readAt: string | null;
  sentAt: string | null;
  nextRetryAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationPreferenceView {
  userId: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  emailAddress: string | null;
  effectiveEmail: string | null;
  minSeverity: AlertSeverity;
  smtpConfigured: boolean;
  updatedAt: string | null;
}

export interface DispatchAlertNotificationInput {
  projectId: Types.ObjectId;
  ownerId: Types.ObjectId;
  alertEventId: Types.ObjectId;
  eventType?: 'alert.triggered' | 'alert.escalated' | 'alert.resolved';
  severity: AlertSeverity;
  priority?: IntegrationPriority;
  serviceName?: string | null;
  environment?: string | null;
  title: string;
  message: string;
}

export interface DispatchResult {
  inAppStatus: 'sent' | 'skipped' | 'duplicate';
  emailStatus: 'sent' | 'failed' | 'skipped' | 'duplicate';
  attempts: number;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly maxEmailRetries: number;

  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @InjectModel(NotificationPreference.name)
    private readonly preferenceModel: Model<NotificationPreferenceDocument>,
    private readonly emailProvider: EmailProviderService,
    private readonly usersService: UsersService,
    configService: ConfigService,
    @Optional() private readonly metricsService?: MetricsService,
    @Optional() private readonly integrationsService?: NotificationIntegrationsService,
  ) {
    const appConfig = configService.getOrThrow<AppConfig>('app');
    this.maxEmailRetries = Math.max(1, Math.min(5, appConfig.emailMaxRetries));
  }

  private toView(doc: NotificationDocument | Record<string, unknown>): NotificationView {
    const raw = doc as Record<string, unknown>;
    const toIso = (val: unknown): string | null =>
      val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : null;

    return {
      id: String(raw._id),
      projectId: String(raw.projectId),
      ownerId: String(raw.ownerId),
      alertEventId: String(raw.alertEventId),
      channel: raw.channel as NotificationChannel,
      recipient: String(raw.recipient),
      severity: raw.severity as AlertSeverity,
      priority: (raw.priority as IntegrationPriority | null) ?? null,
      title: String(raw.title),
      message: String(raw.message),
      status: raw.status as 'pending' | 'sent' | 'failed' | 'skipped',
      attempts: Number(raw.attempts ?? 0),
      maxAttempts: Number(raw.maxAttempts ?? 1),
      lastError: raw.lastError ? String(raw.lastError) : null,
      readAt: toIso(raw.readAt),
      sentAt: toIso(raw.sentAt),
      nextRetryAt: toIso(raw.nextRetryAt),
      createdAt: toIso(raw.createdAt) ?? new Date().toISOString(),
      updatedAt: toIso(raw.updatedAt) ?? new Date().toISOString(),
    };
  }

  private isDuplicateKeyError(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: number }).code === 11000
    );
  }

  async getPreferences(userId: string): Promise<NotificationPreferenceView> {
    const userObjId = new Types.ObjectId(userId);
    const [pref, user] = await Promise.all([
      this.preferenceModel.findOne({ userId: userObjId }).lean().exec(),
      this.usersService.findById(userId),
    ]);

    const emailAddress = pref?.emailAddress ?? null;
    const effectiveEmail = emailAddress || user?.email || null;

    return {
      userId,
      inAppEnabled: pref?.inAppEnabled ?? true,
      emailEnabled: pref?.emailEnabled ?? false,
      emailAddress,
      effectiveEmail,
      minSeverity: (pref?.minSeverity as AlertSeverity) ?? 'info',
      smtpConfigured: this.emailProvider.isConfigured(),
      updatedAt:
        pref?.updatedAt instanceof Date ? pref.updatedAt.toISOString() : null,
    };
  }

  async updatePreferences(
    userId: string,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferenceView> {
    const userObjId = new Types.ObjectId(userId);
    const update: Record<string, unknown> = {};
    if (dto.inAppEnabled !== undefined) update.inAppEnabled = dto.inAppEnabled;
    if (dto.emailEnabled !== undefined) update.emailEnabled = dto.emailEnabled;
    if (dto.minSeverity !== undefined) update.minSeverity = dto.minSeverity;
    if (dto.emailAddress !== undefined) {
      update.emailAddress =
        dto.emailAddress === null || dto.emailAddress.trim() === ''
          ? null
          : dto.emailAddress.trim().toLowerCase();
    }

    await this.preferenceModel
      .findOneAndUpdate(
        { userId: userObjId },
        {
          $set: update,
          $setOnInsert: {
            userId: userObjId,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();

    return this.getPreferences(userId);
  }

  async dispatchAlertNotifications(
    input: DispatchAlertNotificationInput,
  ): Promise<DispatchResult> {
    const prefs = await this.getPreferences(input.ownerId.toString());
    const severityAllowed =
      SEVERITY_RANK[input.severity] >= SEVERITY_RANK[prefs.minSeverity];

    let inAppStatus: DispatchResult['inAppStatus'] = 'skipped';
    let emailStatus: DispatchResult['emailStatus'] = 'skipped';
    let emailAttempts = 0;

    if (!severityAllowed) {
      return { inAppStatus: 'skipped', emailStatus: 'skipped', attempts: 0 };
    }

    // 1. In-app notification delivery (deduplicated via unique index)
    if (prefs.inAppEnabled) {
      try {
        await this.notificationModel.create({
          projectId: input.projectId,
          ownerId: input.ownerId,
          alertEventId: input.alertEventId,
          channel: 'in_app',
          recipient: input.ownerId.toString(),
          severity: input.severity,
          title: input.title,
          message: input.message,
          status: 'sent',
          attempts: 1,
          maxAttempts: 1,
          sentAt: new Date(),
          readAt: null,
          lastError: null,
          nextRetryAt: null,
        });
        inAppStatus = 'sent';
      } catch (err) {
        if (this.isDuplicateKeyError(err)) {
          inAppStatus = 'duplicate';
        } else {
          throw err;
        }
      }
    }

    // 2. Email notification delivery with bounded retry loop
    if (prefs.emailEnabled && prefs.effectiveEmail) {
      let record: NotificationDocument | null = null;
      try {
        record = await this.notificationModel.create({
          projectId: input.projectId,
          ownerId: input.ownerId,
          alertEventId: input.alertEventId,
          channel: 'email',
          recipient: prefs.effectiveEmail,
          severity: input.severity,
          title: input.title,
          message: input.message,
          status: 'pending',
          attempts: 0,
          maxAttempts: this.maxEmailRetries,
          sentAt: null,
          readAt: null,
          lastError: null,
          nextRetryAt: null,
        });
      } catch (err) {
        if (this.isDuplicateKeyError(err)) {
          emailStatus = 'duplicate';
          return { inAppStatus, emailStatus, attempts: 0 };
        }
        throw err;
      }

      if (!this.emailProvider.isConfigured()) {
        await this.notificationModel
          .updateOne(
            { _id: record._id },
            {
              $set: {
                status: 'skipped',
                attempts: 0,
                lastError: 'SMTP is not configured on this server.',
                nextRetryAt: null,
              },
            },
          )
          .exec();
        emailStatus = 'skipped';
        return { inAppStatus, emailStatus, attempts: 0 };
      }

      let lastError: string | null = null;
      let sent = false;

      for (let attempt = 1; attempt <= this.maxEmailRetries; attempt++) {
        emailAttempts = attempt;
        const result = await this.emailProvider.sendEmail({
          to: prefs.effectiveEmail,
          subject: `[Ghost Request] [${input.severity.toUpperCase()}] ${input.title}`,
          text: `${input.title}\n\n${input.message}\n\nSeverity: ${input.severity}`,
        });

        if (result.skipped) {
          await this.notificationModel
            .updateOne(
              { _id: record._id },
              {
                $set: {
                  status: 'skipped',
                  attempts: attempt,
                  lastError: result.error ?? 'SMTP is not configured.',
                  nextRetryAt: null,
                },
              },
            )
            .exec();
          emailStatus = 'skipped';
          return { inAppStatus, emailStatus, attempts: attempt };
        }

        if (result.sent) {
          sent = true;
          await this.notificationModel
            .updateOne(
              { _id: record._id },
              {
                $set: {
                  status: 'sent',
                  attempts: attempt,
                  sentAt: new Date(),
                  lastError: null,
                  nextRetryAt: null,
                },
              },
            )
            .exec();
          emailStatus = 'sent';
          break;
        }

        lastError = result.error ?? 'Unknown SMTP delivery error';
        await this.notificationModel
          .updateOne(
            { _id: record._id },
            {
              $set: {
                status: attempt >= this.maxEmailRetries ? 'failed' : 'pending',
                attempts: attempt,
                lastError,
                nextRetryAt:
                  attempt >= this.maxEmailRetries
                    ? null
                    : new Date(Date.now() + attempt * 5000),
              },
            },
          )
          .exec();
      }

      if (!sent) {
        this.metricsService?.recordNotificationFailure();
        emailStatus = 'failed';
      }
    }

    // 3. Project notification integrations (Slack, Discord, generic Webhook, Email)
    if (this.integrationsService) {
      const priority: IntegrationPriority =
        input.priority ??
        (input.severity === 'critical'
          ? 'critical'
          : input.severity === 'warning'
            ? 'medium'
            : 'low');
      await this.integrationsService
        .dispatchForAlertEvent({
          projectId: input.projectId,
          ownerId: input.ownerId,
          alertEventId: input.alertEventId,
          eventType: input.eventType,
          severity: input.severity,
          priority,
          title: input.title,
          message: input.message,
          serviceName: input.serviceName ?? null,
          environment: input.environment ?? null,
        })
        .catch((err: unknown) => {
          this.metricsService?.recordNotificationFailure();
          this.logger.warn(
            `Failed to dispatch external integration notifications for alertEvent=${input.alertEventId.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    }

    return { inAppStatus, emailStatus, attempts: emailAttempts };
  }

  async list(
    ownerId: string,
    query: ListNotificationsQueryDto,
  ): Promise<{
    items: NotificationView[];
    unreadCount: number;
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
    const ownerObjId = new Types.ObjectId(ownerId);
    const filter: FilterQuery<NotificationDocument> = { ownerId: ownerObjId };
    if (query.projectId) {
      if (!Types.ObjectId.isValid(query.projectId)) {
        throw new BadRequestException('Invalid projectId.');
      }
      filter.projectId = new Types.ObjectId(query.projectId);
    }
    if (query.channel) {
      filter.channel = query.channel;
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.unreadOnly) {
      filter.channel = 'in_app';
      filter.readAt = null;
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;

    const [items, total, unreadCount] = await Promise.all([
      this.notificationModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.notificationModel.countDocuments(filter).exec(),
      this.notificationModel
        .countDocuments({
          ownerId: ownerObjId,
          channel: 'in_app',
          readAt: null,
        })
        .exec(),
    ]);

    return {
      items: items.map((doc) => this.toView(doc)),
      unreadCount,
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async markRead(ownerId: string, notificationId: string): Promise<NotificationView> {
    if (!Types.ObjectId.isValid(notificationId)) {
      throw new NotFoundException('Notification not found.');
    }

    const updated = await this.notificationModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(notificationId),
          ownerId: new Types.ObjectId(ownerId),
        },
        { $set: { readAt: new Date() } },
        { new: true },
      )
      .lean()
      .exec();

    if (!updated) {
      throw new NotFoundException('Notification not found.');
    }

    return this.toView(updated);
  }

  async markAllRead(
    ownerId: string,
    projectId?: string,
  ): Promise<{ modifiedCount: number }> {
    const filter: FilterQuery<NotificationDocument> = {
      ownerId: new Types.ObjectId(ownerId),
      channel: 'in_app',
      readAt: null,
    };
    if (projectId !== undefined && projectId !== '') {
      if (!Types.ObjectId.isValid(projectId)) {
        throw new BadRequestException('Invalid projectId.');
      }
      filter.projectId = new Types.ObjectId(projectId);
    }

    const result = await this.notificationModel
      .updateMany(filter, { $set: { readAt: new Date() } })
      .exec();

    return { modifiedCount: result.modifiedCount ?? 0 };
  }
}
