import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { AlertsService } from '../src/modules/alerts/alerts.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import type { EmailProviderService, EmailSendResult } from '../src/modules/notifications/email-provider.service.js';
import type { UsersService } from '../src/modules/users/users.service.js';

describe('NotificationsService', () => {
  const userId = new Types.ObjectId();
  const projectId = new Types.ObjectId();
  const alertEventId = new Types.ObjectId();

  function buildService(opts: {
    emailConfigured: boolean;
    sendEmailImpl?: jest.MockedFunction<EmailProviderService['sendEmail']>;
    prefs?: {
      inAppEnabled: boolean;
      emailEnabled: boolean;
      emailAddress: string | null;
      minSeverity: 'info' | 'warning' | 'critical';
    };
    maxRetries?: number;
  }) {
    const created: Array<Record<string, unknown>> = [];
    const updates: Array<{ id: unknown; update: Record<string, unknown> }> = [];

    const notificationModel = {
      create: jest.fn<(doc: Record<string, unknown>) => Promise<Record<string, unknown>>>(
        async (doc: Record<string, unknown>) => {
          const record = { _id: new Types.ObjectId(), ...doc };
          created.push(record);
          return record;
        },
      ),
      updateOne: jest.fn((filter: { _id: unknown }, update: Record<string, unknown>) => ({
        exec: jest.fn(async () => {
          updates.push({ id: filter._id, update });
          return { modifiedCount: 1 };
        }),
      })),
    };

    const preferenceModel = {
      findOne: jest.fn(() => ({
        lean: () => ({
          exec: jest.fn(async () => opts.prefs ?? null),
        }),
      })),
    };

    const defaultSendEmail = jest.fn<EmailProviderService['sendEmail']>(
      async (): Promise<EmailSendResult> => ({
        configured: opts.emailConfigured,
        sent: opts.emailConfigured,
        skipped: !opts.emailConfigured,
      }),
    );

    const emailProvider: Partial<EmailProviderService> = {
      isConfigured: jest.fn(() => opts.emailConfigured),
      sendEmail: opts.sendEmailImpl ?? defaultSendEmail,
    };

    const usersService: Partial<UsersService> = {
      findById: jest.fn(async () => ({
        _id: userId,
        email: 'owner@example.com',
      })) as unknown as UsersService['findById'],
    };

    const configService = {
      getOrThrow: jest.fn(() => ({
        emailMaxRetries: opts.maxRetries ?? 3,
      })),
    } as unknown as ConfigService;

    const service = new NotificationsService(
      notificationModel as never,
      preferenceModel as never,
      emailProvider as EmailProviderService,
      usersService as UsersService,
      configService,
    );

    return { service, created, updates, emailProvider, notificationModel };
  }

  it('delivers in-app notification and skips email cleanly when SMTP is unconfigured', async () => {
    const { service, created, updates } = buildService({
      emailConfigured: false,
      prefs: {
        inAppEnabled: true,
        emailEnabled: true,
        emailAddress: null,
        minSeverity: 'info',
      },
    });

    const res = await service.dispatchAlertNotifications({
      projectId,
      ownerId: userId,
      alertEventId,
      severity: 'warning',
      title: 'High error rate',
      message: 'Error rate exceeded 5%',
    });

    expect(res.inAppStatus).toBe('sent');
    expect(res.emailStatus).toBe('skipped');
    expect(created).toHaveLength(2);
    expect(updates[0].update.$set).toMatchObject({ status: 'skipped' });
  });

  it('retries failed SMTP delivery up to maxAttempts and marks failed when exhausted', async () => {
    const sendEmail = jest.fn(async () => ({
      configured: true,
      sent: false,
      skipped: false,
      error: 'SMTP timeout',
    }));

    const { service, updates } = buildService({
      emailConfigured: true,
      sendEmailImpl: sendEmail,
      maxRetries: 3,
      prefs: {
        inAppEnabled: true,
        emailEnabled: true,
        emailAddress: 'oncall@example.com',
        minSeverity: 'info',
      },
    });

    const res = await service.dispatchAlertNotifications({
      projectId,
      ownerId: userId,
      alertEventId,
      severity: 'critical',
      title: 'p95 breach',
      message: 'Latency exceeded 1000ms',
    });

    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(res.inAppStatus).toBe('sent');
    expect(res.emailStatus).toBe('failed');
    expect(res.attempts).toBe(3);
    expect(updates[updates.length - 1].update.$set).toMatchObject({
      status: 'failed',
      attempts: 3,
      lastError: 'SMTP timeout',
      nextRetryAt: null,
    });
  });

  it('succeeds on retry when SMTP recovers on attempt 2', async () => {
    const sendEmail = jest
      .fn<EmailProviderService['sendEmail']>()
      .mockResolvedValueOnce({
        configured: true,
        sent: false,
        skipped: false,
        error: 'Temporary 421',
      })
      .mockResolvedValueOnce({
        configured: true,
        sent: true,
        skipped: false,
        messageId: 'msg-2',
      });

    const { service, updates } = buildService({
      emailConfigured: true,
      sendEmailImpl: sendEmail,
      maxRetries: 3,
      prefs: {
        inAppEnabled: false,
        emailEnabled: true,
        emailAddress: null,
        minSeverity: 'warning',
      },
    });

    const res = await service.dispatchAlertNotifications({
      projectId,
      ownerId: userId,
      alertEventId,
      severity: 'warning',
      title: 'Error spike',
      message: 'Spike detected',
    });

    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(res.inAppStatus).toBe('skipped');
    expect(res.emailStatus).toBe('sent');
    expect(res.attempts).toBe(2);
    expect(updates[updates.length - 1].update.$set).toMatchObject({
      status: 'sent',
      attempts: 2,
      lastError: null,
    });
  });

  it('suppresses notifications below user minSeverity preference', async () => {
    const { service, created } = buildService({
      emailConfigured: true,
      prefs: {
        inAppEnabled: true,
        emailEnabled: true,
        emailAddress: 'oncall@example.com',
        minSeverity: 'critical',
      },
    });

    const res = await service.dispatchAlertNotifications({
      projectId,
      ownerId: userId,
      alertEventId,
      severity: 'warning',
      title: 'Minor blip',
      message: 'Below threshold',
    });

    expect(res).toEqual({
      inAppStatus: 'skipped',
      emailStatus: 'skipped',
      attempts: 0,
    });
    expect(created).toHaveLength(0);
  });

  it('handles duplicate key error on in-app insert idempotently', async () => {
    const { service, notificationModel } = buildService({
      emailConfigured: false,
      prefs: {
        inAppEnabled: true,
        emailEnabled: false,
        emailAddress: null,
        minSeverity: 'info',
      },
    });

    notificationModel.create.mockRejectedValueOnce({ code: 11000 });

    const res = await service.dispatchAlertNotifications({
      projectId,
      ownerId: userId,
      alertEventId,
      severity: 'warning',
      title: 'Dup alert',
      message: 'Already inserted',
    });

    expect(res.inAppStatus).toBe('duplicate');
  });

  it('rejects invalid projectId in list() with BadRequestException', async () => {
    const { service } = buildService({ emailConfigured: false });
    await expect(
      service.list(userId.toString(), { projectId: 'not-an-object-id' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.markAllRead(userId.toString(), 'not-an-object-id'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lowercases alert environment and rejects invalid ruleId in listEvents()', async () => {
    const ruleModel = {
      create: jest.fn(async (doc: Record<string, unknown>) => ({
        toObject: () => ({ _id: new Types.ObjectId(), ...doc }),
      })),
    };
    const projectsService = {
      assertOwnedProject: jest.fn(async () => ({ _id: projectId })),
    };

    const alertsService = new AlertsService(
      ruleModel as never,
      {} as never,
      {} as never,
      {} as never,
      projectsService as never,
      {} as never,
    );

    const created = await alertsService.createRule(userId.toString(), {
      projectId: projectId.toString(),
      name: 'Prod Error Spike',
      conditionType: 'error_rate',
      threshold: 5,
      environment: '  Production  ',
    });

    expect(created.environment).toBe('production');
    await expect(
      alertsService.listEvents(userId.toString(), {
        projectId: projectId.toString(),
        ruleId: 'bad-rule-id',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
