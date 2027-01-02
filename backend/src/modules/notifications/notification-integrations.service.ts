import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { MetricsService } from '../observability/metrics.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  CreateIntegrationDto,
  UpdateIntegrationDto,
} from './dto/notification-integrations.dto.js';
import { EmailProviderService } from './email-provider.service.js';
import {
  type IntegrationChannel,
  type IntegrationPriority,
  NotificationIntegration,
  type NotificationIntegrationDocument,
} from './schemas/notification-integration.schema.js';
import {
  type AlertSeverity,
  Notification,
  type NotificationDocument,
} from './schemas/notification.schema.js';
import { WebhookDeliveryService } from './webhook-delivery.service.js';
import {
  decryptSecret,
  deriveEncryptionKey,
  encryptSecret,
  maskEmailTarget,
  maskWebhookTarget,
  validateWebhookUrl,
} from './webhook-secret.util.js';

const PRIORITY_RANK: Record<IntegrationPriority, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface NotificationIntegrationView {
  id: string;
  projectId: string;
  name: string;
  channel: IntegrationChannel;
  enabled: boolean;
  minPriority: IntegrationPriority;
  environment: string | null;
  targetSummary: string;
  hasSecret: boolean;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'failed' | 'skipped' | null;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class NotificationIntegrationsService {
  private readonly encryptionKey: Buffer;
  private readonly appUrl: string;

  constructor(
    @InjectModel(NotificationIntegration.name)
    private readonly integrationModel: Model<NotificationIntegrationDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly projectsService: ProjectsService,
    private readonly webhookDelivery: WebhookDeliveryService,
    private readonly emailProvider: EmailProviderService,
    configService: ConfigService,
    @Optional() private readonly metricsService?: MetricsService,
  ) {
    const appConfig = configService.getOrThrow<AppConfig>('app');
    if (!appConfig.webhookEncryptionKey && appConfig.nodeEnv === 'production') {
      console.warn(
        '[NotificationIntegrationsService] WEBHOOK_ENCRYPTION_KEY is not set; configure a dedicated key so encrypted notification secrets remain decryptable across restarts and instances.',
      );
    }
    const keyMaterial =
      appConfig.webhookEncryptionKey ||
      appConfig.jwtAccessSecret ||
      randomBytes(32).toString('base64url');
    this.encryptionKey = deriveEncryptionKey(keyMaterial);
    if (!appConfig.appUrl) {
      if (appConfig.nodeEnv === 'production') {
        throw new Error('APP_URL must be configured in production for notification links.');
      }
      this.appUrl = 'http://localhost:3000';
    } else {
      this.appUrl = appConfig.appUrl.replace(/\/+$/, '');
    }
  }

  private toView(
    doc: NotificationIntegrationDocument | Record<string, unknown>,
  ): NotificationIntegrationView {
    const raw = doc as Record<string, unknown>;
    const toIso = (val: unknown): string | null =>
      val instanceof Date ? val.toISOString() : typeof val === 'string' ? val : null;

    return {
      id: String(raw._id),
      projectId: String(raw.projectId),
      name: String(raw.name),
      channel: raw.channel as IntegrationChannel,
      enabled: Boolean(raw.enabled),
      minPriority: (raw.minPriority as IntegrationPriority) ?? 'low',
      environment: raw.environment ? String(raw.environment) : null,
      targetSummary: String(raw.targetSummary),
      hasSecret: Boolean(raw.hasSecret),
      lastSuccessAt: toIso(raw.lastSuccessAt),
      lastFailureAt: toIso(raw.lastFailureAt),
      lastError: raw.lastError ? String(raw.lastError) : null,
      consecutiveFailures: Number(raw.consecutiveFailures ?? 0),
      lastTestedAt: toIso(raw.lastTestedAt),
      lastTestStatus: (raw.lastTestStatus as 'ok' | 'failed' | 'skipped' | null) ?? null,
      createdAt: toIso(raw.createdAt) ?? new Date().toISOString(),
      updatedAt: toIso(raw.updatedAt) ?? new Date().toISOString(),
    };
  }

  private validateAndMaskTarget(channel: IntegrationChannel, target: string): {
    normalized: string;
    summary: string;
  } {
    const trimmed = target.trim();
    if (channel === 'email') {
      if (!EMAIL_RE.test(trimmed)) {
        throw new BadRequestException('Please provide a valid email address.');
      }
      const lower = trimmed.toLowerCase();
      return { normalized: lower, summary: maskEmailTarget(lower) };
    }

    const urlCheck = validateWebhookUrl(trimmed, channel);
    if (!urlCheck.valid) {
      throw new BadRequestException(urlCheck.reason);
    }
    return {
      normalized: urlCheck.normalizedUrl,
      summary: maskWebhookTarget(urlCheck.normalizedUrl),
    };
  }

  async list(ownerId: string, projectId: string): Promise<NotificationIntegrationView[]> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const docs = await this.integrationModel
      .find(
        { projectId: project._id, ownerId: new Types.ObjectId(ownerId) },
        { encryptedTarget: 0, encryptedSecret: 0 },
      )
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    return docs.map((d) => this.toView(d));
  }

  async create(
    ownerId: string,
    dto: CreateIntegrationDto,
  ): Promise<NotificationIntegrationView> {
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const { normalized, summary } = this.validateAndMaskTarget(dto.channel, dto.target);
    const encryptedTarget = encryptSecret(normalized, this.encryptionKey);
    const cleanSecret = dto.signingSecret?.trim();
    const encryptedSecret =
      dto.channel === 'webhook' && cleanSecret
        ? encryptSecret(cleanSecret, this.encryptionKey)
        : null;

    const created = await this.integrationModel.create({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      name: dto.name.trim(),
      channel: dto.channel,
      enabled: dto.enabled ?? true,
      minPriority: dto.minPriority ?? 'low',
      environment: dto.environment?.trim().toLowerCase() || null,
      targetSummary: summary,
      encryptedTarget,
      encryptedSecret,
      hasSecret: Boolean(encryptedSecret),
    });

    return this.toView(created.toObject());
  }

  async update(
    ownerId: string,
    integrationId: string,
    dto: UpdateIntegrationDto,
  ): Promise<NotificationIntegrationView> {
    if (!Types.ObjectId.isValid(integrationId)) {
      throw new NotFoundException('Integration not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, dto.projectId);
    const existing = await this.integrationModel
      .findOne({
        _id: new Types.ObjectId(integrationId),
        projectId: project._id,
        ownerId: new Types.ObjectId(ownerId),
      })
      .exec();
    if (!existing) {
      throw new NotFoundException('Integration not found.');
    }

    const update: Record<string, unknown> = {};
    if (dto.name !== undefined) update.name = dto.name.trim();
    if (dto.enabled !== undefined) update.enabled = dto.enabled;
    if (dto.minPriority !== undefined) update.minPriority = dto.minPriority;
    if (dto.environment !== undefined) {
      update.environment = dto.environment?.trim().toLowerCase() || null;
    }
    if (dto.target !== undefined) {
      const { normalized, summary } = this.validateAndMaskTarget(existing.channel, dto.target);
      update.encryptedTarget = encryptSecret(normalized, this.encryptionKey);
      update.targetSummary = summary;
    }
    if (dto.signingSecret !== undefined && existing.channel === 'webhook') {
      const trimmed = dto.signingSecret?.trim() || '';
      if (!trimmed) {
        update.encryptedSecret = null;
        update.hasSecret = false;
      } else {
        update.encryptedSecret = encryptSecret(trimmed, this.encryptionKey);
        update.hasSecret = true;
      }
    }

    const updated = await this.integrationModel
      .findOneAndUpdate(
        { _id: existing._id, projectId: project._id },
        { $set: update },
        { new: true, projection: { encryptedTarget: 0, encryptedSecret: 0 } },
      )
      .lean()
      .exec();

    return this.toView(updated!);
  }

  async remove(
    ownerId: string,
    projectId: string,
    integrationId: string,
  ): Promise<{ deleted: true }> {
    if (!Types.ObjectId.isValid(integrationId)) {
      throw new NotFoundException('Integration not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const deleted = await this.integrationModel
      .findOneAndDelete({
        _id: new Types.ObjectId(integrationId),
        projectId: project._id,
        ownerId: new Types.ObjectId(ownerId),
      })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Integration not found.');
    }
    return { deleted: true };
  }

  async testIntegration(
    ownerId: string,
    projectId: string,
    integrationId: string,
  ): Promise<{
    status: 'ok' | 'failed' | 'skipped';
    attempts: number;
    responseStatus: number | null;
    error: string | null;
  }> {
    if (!Types.ObjectId.isValid(integrationId)) {
      throw new NotFoundException('Integration not found.');
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const integration = await this.integrationModel
      .findOne({
        _id: new Types.ObjectId(integrationId),
        projectId: project._id,
        ownerId: new Types.ObjectId(ownerId),
      })
      .exec();
    if (!integration) {
      throw new NotFoundException('Integration not found.');
    }

    const now = new Date();
    const target = decryptSecret(integration.encryptedTarget, this.encryptionKey);
    const signingSecret = integration.encryptedSecret
      ? decryptSecret(integration.encryptedSecret, this.encryptionKey)
      : null;

    if (integration.channel === 'email') {
      if (!this.emailProvider.isConfigured()) {
        await this.integrationModel
          .updateOne(
            { _id: integration._id },
            {
              $set: {
                lastTestedAt: now,
                lastTestStatus: 'skipped',
                lastError: 'SMTP is not configured on this server.',
              },
            },
          )
          .exec();
        return {
          status: 'skipped',
          attempts: 0,
          responseStatus: null,
          error: 'SMTP is not configured on this server.',
        };
      }

      const res = await this.emailProvider.sendEmail({
        to: target,
        subject: '[Ghost Request] Integration test notification',
        text: `This is a test notification for integration "${integration.name}" in Ghost Request.`,
      });
      const ok = Boolean(res.sent);
      await this.integrationModel
        .updateOne(
          { _id: integration._id },
          {
            $set: {
              lastTestedAt: now,
              lastTestStatus: res.skipped ? 'skipped' : ok ? 'ok' : 'failed',
              lastError: ok ? null : res.error ?? 'Email delivery failed.',
              ...(ok ? { lastSuccessAt: now, consecutiveFailures: 0 } : {}),
              ...(!ok && !res.skipped ? { lastFailureAt: now } : {}),
            },
          },
        )
        .exec();
      return {
        status: res.skipped ? 'skipped' : ok ? 'ok' : 'failed',
        attempts: 1,
        responseStatus: null,
        error: res.error ?? null,
      };
    }

    const result = await this.webhookDelivery.deliver({
      channel: integration.channel,
      targetUrl: target,
      signingSecret,
      maxRetriesOverride: 2,
      payload: {
        idempotencyKey: `test:${integration._id.toString()}:${now.getTime()}`,
        eventType: 'integration.test',
        projectId,
        alertEventId: integration._id.toString(),
        title: `Ghost Request test: ${integration.name}`,
        message: 'Your notification integration is connected and receiving alert payloads.',
        priority: 'low',
        environment: integration.environment,
        timestamp: now.toISOString(),
        link: `${this.appUrl}/#/alerts`,
      },
    });

    await this.integrationModel
      .updateOne(
        { _id: integration._id },
        {
          $set: {
            lastTestedAt: now,
            lastTestStatus: result.sent ? 'ok' : 'failed',
            lastError: result.error,
            ...(result.sent
              ? { lastSuccessAt: now, consecutiveFailures: 0 }
              : { lastFailureAt: now }),
          },
          ...(!result.sent ? { $inc: { consecutiveFailures: 1 } } : {}),
        },
      )
      .exec();

    return {
      status: result.sent ? 'ok' : 'failed',
      attempts: result.attempts,
      responseStatus: result.responseStatus,
      error: result.error,
    };
  }

  /**
   * Fans out an alert event to all matching enabled project integrations
   * (email, slack, discord, webhook) with strict per-event idempotency.
   */
  async dispatchForAlertEvent(input: {
    projectId: Types.ObjectId;
    ownerId: Types.ObjectId;
    alertEventId: Types.ObjectId;
    eventType?: 'alert.triggered' | 'alert.escalated' | 'alert.resolved';
    severity: AlertSeverity;
    priority: IntegrationPriority;
    title: string;
    message: string;
    serviceName?: string | null;
    environment?: string | null;
  }): Promise<Array<{ channel: IntegrationChannel; integrationId: string; status: string }>> {
    const integrations = await this.integrationModel
      .find({
        projectId: input.projectId,
        ownerId: input.ownerId,
        enabled: true,
      })
      .exec();

    const outcomes: Array<{ channel: IntegrationChannel; integrationId: string; status: string }> =
      [];

    for (const integration of integrations) {
      if (PRIORITY_RANK[input.priority] < PRIORITY_RANK[integration.minPriority]) {
        continue;
      }
      if (
        integration.environment &&
        input.environment &&
        integration.environment.toLowerCase() !== input.environment.toLowerCase()
      ) {
        continue;
      }

      const eventType = input.eventType ?? 'alert.triggered';
      const idempotencyKey = `${input.alertEventId.toString()}:${integration._id.toString()}:${eventType}`;
      const recipientKey = `${integration._id.toString()}:${eventType}`;

      let record: NotificationDocument;
      try {
        record = await this.notificationModel.create({
          projectId: input.projectId,
          ownerId: input.ownerId,
          alertEventId: input.alertEventId,
          integrationId: integration._id,
          channel: integration.channel,
          recipient: recipientKey,
          severity: input.severity,
          priority: input.priority,
          title: input.title,
          message: input.message,
          status: 'pending',
          attempts: 0,
          maxAttempts: this.webhookDelivery.getMaxRetries(),
          idempotencyKey,
          lastError: null,
          responseStatus: null,
          sentAt: null,
          readAt: null,
          nextRetryAt: null,
        });
      } catch (err) {
        if (
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: number }).code === 11000
        ) {
          outcomes.push({
            channel: integration.channel,
            integrationId: integration._id.toString(),
            status: 'duplicate',
          });
          continue;
        }
        throw err;
      }

      let target: string;
      let signingSecret: string | null = null;
      try {
        target = decryptSecret(integration.encryptedTarget, this.encryptionKey);
        if (integration.encryptedSecret) {
          signingSecret = decryptSecret(integration.encryptedSecret, this.encryptionKey);
        }
      } catch {
        await this.notificationModel
          .updateOne(
            { _id: record._id },
            {
              $set: {
                status: 'failed',
                lastError: 'Unable to decrypt integration credentials.',
              },
            },
          )
          .exec();
        outcomes.push({
          channel: integration.channel,
          integrationId: integration._id.toString(),
          status: 'failed',
        });
        continue;
      }

      const now = new Date();
      if (integration.channel === 'email') {
        if (!this.emailProvider.isConfigured()) {
          await this.notificationModel
            .updateOne(
              { _id: record._id },
              {
                $set: {
                  status: 'skipped',
                  lastError: 'SMTP is not configured on this server.',
                },
              },
            )
            .exec();
          outcomes.push({
            channel: 'email',
            integrationId: integration._id.toString(),
            status: 'skipped',
          });
          continue;
        }
        const res = await this.emailProvider.sendEmail({
          to: target,
          subject: `[Ghost Request] [${input.priority.toUpperCase()}] ${input.title}`,
          text: `${input.title}\n\n${input.message}\n\nPriority: ${input.priority}\nEvent: ${eventType}`,
        });
        const ok = Boolean(res.sent);
        await this.notificationModel
          .updateOne(
            { _id: record._id },
            {
              $set: {
                status: res.skipped ? 'skipped' : ok ? 'sent' : 'failed',
                attempts: 1,
                sentAt: ok ? now : null,
                lastError: ok ? null : res.error ?? 'Email delivery failed.',
              },
            },
          )
          .exec();
        await this.integrationModel
          .updateOne(
            { _id: integration._id },
            ok
              ? { $set: { lastSuccessAt: now, lastError: null, consecutiveFailures: 0 } }
              : !res.skipped
                ? {
                    $set: { lastFailureAt: now, lastError: res.error ?? 'Email delivery failed.' },
                    $inc: { consecutiveFailures: 1 },
                  }
                : { $set: { lastError: res.error ?? 'SMTP not configured.' } },
          )
          .exec();
        if (!ok && !res.skipped) this.metricsService?.recordNotificationFailure();
        outcomes.push({
          channel: 'email',
          integrationId: integration._id.toString(),
          status: res.skipped ? 'skipped' : ok ? 'sent' : 'failed',
        });
        continue;
      }

      const result = await this.webhookDelivery.deliver({
        channel: integration.channel,
        targetUrl: target,
        signingSecret,
        payload: {
          idempotencyKey,
          eventType,
          projectId: input.projectId.toString(),
          alertEventId: input.alertEventId.toString(),
          title: input.title,
          message: input.message,
          priority: input.priority,
          serviceName: input.serviceName ?? null,
          environment: input.environment ?? null,
          timestamp: now.toISOString(),
          link: `${this.appUrl}/#/alerts`,
        },
      });

      await this.notificationModel
        .updateOne(
          { _id: record._id },
          {
            $set: {
              status: result.sent ? 'sent' : 'failed',
              attempts: result.attempts,
              responseStatus: result.responseStatus,
              sentAt: result.sent ? now : null,
              lastError: result.error,
              nextRetryAt: null,
            },
          },
        )
        .exec();

      await this.integrationModel
        .updateOne(
          { _id: integration._id },
          result.sent
            ? { $set: { lastSuccessAt: now, lastError: null, consecutiveFailures: 0 } }
            : {
                $set: { lastFailureAt: now, lastError: result.error },
                $inc: { consecutiveFailures: 1 },
              },
        )
        .exec();

      if (!result.sent) {
        this.metricsService?.recordNotificationFailure();
      }
      outcomes.push({
        channel: integration.channel,
        integrationId: integration._id.toString(),
        status: result.sent ? 'sent' : 'failed',
      });
    }

    return outcomes;
  }

  async getDeliveryStats(ownerId: string, projectId: string) {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const agg = await this.notificationModel
      .aggregate<{ _id: string; count: number }>([
        { $match: { projectId: project._id, ownerId: new Types.ObjectId(ownerId) } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ])
      .exec();
    const counts = { sent: 0, pending: 0, failed: 0, skipped: 0 };
    for (const row of agg) {
      if (row._id in counts) {
        counts[row._id as keyof typeof counts] = row.count;
      }
    }
    return counts;
  }
}
