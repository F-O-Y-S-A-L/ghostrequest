import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import {
  buildAlertDedupKey,
  computeAlertBackoffMs,
  computeIssueAlertEligibility,
  isAlertSilenced,
  shouldEscalateAlert,
} from '../src/modules/alerts/alerts-intelligence.util.js';
import { AlertsService } from '../src/modules/alerts/alerts.service.js';
import { IncidentsService } from '../src/modules/incidents/incidents.service.js';
import { NotificationIntegrationsService } from '../src/modules/notifications/notification-integrations.service.js';
import { WebhookDeliveryService } from '../src/modules/notifications/webhook-delivery.service.js';
import {
  decryptSecret,
  deriveEncryptionKey,
  encryptSecret,
  maskEmailTarget,
  maskWebhookTarget,
  signWebhookPayload,
  validateWebhookUrl,
} from '../src/modules/notifications/webhook-secret.util.js';
import {
  compareReleaseMetrics,
  computeReleaseWindowStats,
  detectReleaseRegressions,
} from '../src/modules/releases/releases-intelligence.util.js';
import { ReleasesService } from '../src/modules/releases/releases.service.js';

function makeConfigService(overrides: Record<string, unknown> = {}): ConfigService {
  const appConfig = {
    webhookEncryptionKey: 'phase6-test-encryption-key-material',
    webhookTimeoutMs: 5000,
    webhookMaxRetries: 3,
    alertEscalationEnabled: true,
    appUrl: 'https://app.ghostrequest.test',
    ...overrides,
  };
  return {
    get: jest.fn(() => appConfig),
    getOrThrow: jest.fn(() => appConfig),
  } as unknown as ConfigService;
}

describe('Phase 6 — Webhook Security & Secret Utilities', () => {
  it('blocks loopback, private, link-local, metadata, and invalid channel webhook URLs', () => {
    expect(validateWebhookUrl('http://127.0.0.1:8080/hook', 'webhook').valid).toBe(false);
    expect(validateWebhookUrl('http://localhost/hook', 'webhook').valid).toBe(false);
    expect(validateWebhookUrl('http://169.254.169.254/latest/meta-data', 'webhook').valid).toBe(false);
    expect(validateWebhookUrl('http://10.0.0.12/internal', 'webhook').valid).toBe(false);
    expect(validateWebhookUrl('https://192.168.1.5/hook', 'webhook').valid).toBe(false);
    expect(validateWebhookUrl('https://[::1]/hook', 'webhook').valid).toBe(false);
    expect(validateWebhookUrl('https://user:pass@example.com/hook', 'webhook').valid).toBe(false);
    expect(validateWebhookUrl('https://evil.example.com/slack', 'slack').valid).toBe(false);
    expect(validateWebhookUrl('http://hooks.slack.com/services/T1/B1/X1', 'slack').valid).toBe(false);
    expect(validateWebhookUrl('https://discord.com/not-webhooks/123', 'discord').valid).toBe(false);

    expect(validateWebhookUrl('https://hooks.slack.com/services/T1/B1/X1', 'slack').valid).toBe(true);
    expect(validateWebhookUrl('https://discord.com/api/webhooks/123/abc', 'discord').valid).toBe(true);
    expect(validateWebhookUrl('https://example.com/webhooks/ghost', 'webhook').valid).toBe(true);
  });

  it('encrypts/decrypts secrets with AES-256-GCM, masks targets, and signs HMAC payloads', () => {
    const key = deriveEncryptionKey('strong-test-secret');
    const secret = 'https://hooks.slack.com/services/T000/B000/SECRETTOKEN';
    const encrypted = encryptSecret(secret, key);

    expect(encrypted).not.toContain('SECRETTOKEN');
    expect(encrypted.split('.')).toHaveLength(3);
    expect(decryptSecret(encrypted, key)).toBe(secret);

    expect(maskWebhookTarget(secret)).not.toContain('SECRETTOKEN');
    expect(maskWebhookTarget(secret)).toContain('hooks.slack.com');
    expect(maskEmailTarget('oncall@example.com')).toBe('on•••@example.com');

    const sig1 = signWebhookPayload('{"ok":true}', '1700000000', 'whsec_test');
    const sig2 = signWebhookPayload('{"ok":true}', '1700000000', 'whsec_test');
    expect(sig1).toBe(sig2);
    expect(sig1.startsWith('t=1700000000,v1=')).toBe(true);
  });
});

describe('Phase 6 — WebhookDeliveryService', () => {
  it('formats Slack, Discord, and generic payloads and retries transient 500/429 responses', async () => {
    const service = new WebhookDeliveryService(makeConfigService());
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const sleeps: number[] = [];

    const mockFetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (calls.length === 1) return new Response('rate limited', { status: 429 });
      return new Response('ok', { status: 200 });
    });

    service.setTransportForTesting(
      mockFetch as unknown as typeof fetch,
      async (ms) => {
        sleeps.push(ms);
      },
    );

    const result = await service.deliver({
      channel: 'webhook',
      targetUrl: 'https://example.com/webhooks/gr',
      signingSecret: 'whsec_123',
      payload: {
        idempotencyKey: 'evt:int:triggered',
        eventType: 'alert.triggered',
        projectId: 'p1',
        alertEventId: 'e1',
        title: 'High Error Rate',
        message: 'Error rate exceeded 5%',
        priority: 'critical',
        timestamp: '2026-12-29T10:00:00.000Z',
      },
    });

    expect(result.sent).toBe(true);
    expect(result.attempts).toBe(2);
    expect(result.responseStatus).toBe(200);
    expect(sleeps).toEqual([250]);

    const headers = calls[1].init?.headers as Record<string, string>;
    expect(headers['X-GhostRequest-Signature']).toMatch(/^t=\d+,v1=[a-f0-9]+$/);
    expect(headers['X-GhostRequest-Idempotency-Key']).toBe('evt:int:triggered');

    const slackBody = JSON.parse(
      service.formatPayload('slack', {
        idempotencyKey: 'k1',
        eventType: 'alert.triggered',
        projectId: 'p1',
        alertEventId: 'e1',
        title: 'DB Down',
        message: 'Connection refused',
        priority: 'critical',
        timestamp: '2026-12-29T10:00:00.000Z',
      }),
    );
    expect(slackBody.attachments[0].blocks[0].text.text).toContain('DB Down');

    const discordBody = JSON.parse(
      service.formatPayload('discord', {
        idempotencyKey: 'k2',
        eventType: 'alert.escalated',
        projectId: 'p1',
        alertEventId: 'e1',
        title: 'DB Down',
        message: 'Escalated',
        priority: 'high',
        timestamp: '2026-12-29T10:00:00.000Z',
      }),
    );
    expect(discordBody.embeds[0].title).toBe('DB Down');
  });

  it('does not retry terminal 400 responses', async () => {
    const service = new WebhookDeliveryService(makeConfigService());
    const mockFetch = jest.fn(async () => new Response('bad request', { status: 400 }));
    service.setTransportForTesting(
      mockFetch as unknown as typeof fetch,
      async () => undefined,
    );

    const res = await service.deliver({
      channel: 'webhook',
      targetUrl: 'https://example.com/webhooks/gr',
      payload: {
        idempotencyKey: 'k3',
        eventType: 'alert.triggered',
        projectId: 'p1',
        alertEventId: 'e1',
        title: 'Test',
        message: 'Bad payload',
        priority: 'medium',
        timestamp: '2026-12-29T10:00:00.000Z',
      },
    });

    expect(res.sent).toBe(false);
    expect(res.attempts).toBe(1);
    expect(res.responseStatus).toBe(400);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('Phase 6 — NotificationIntegrationsService', () => {
  it('masks secrets in responses and enforces idempotency on duplicate dispatch', async () => {
    const ownerId = new Types.ObjectId().toString();
    const projectId = new Types.ObjectId();
    const integrationId = new Types.ObjectId();
    const key = deriveEncryptionKey('phase6-test-encryption-key-material');
    const encryptedTarget = encryptSecret('https://example.com/hook/secret99', key);

    const integrationDoc = {
      _id: integrationId,
      projectId,
      ownerId: new Types.ObjectId(ownerId),
      name: 'Ops Webhook',
      channel: 'webhook',
      enabled: true,
      minPriority: 'medium',
      environment: null,
      targetSummary: 'example.com/••••/et99',
      encryptedTarget,
      encryptedSecret: null,
      hasSecret: false,
      consecutiveFailures: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const integrationModel = {
      find: jest.fn(() => ({
        sort: () => ({ lean: () => ({ exec: async () => [integrationDoc] }) }),
        exec: async () => [integrationDoc],
      })),
      create: jest.fn(async (data: Record<string, unknown>) => ({
        toObject: () => ({ _id: integrationId, ...data, createdAt: new Date(), updatedAt: new Date() }),
      })),
      updateOne: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
    };

    let duplicateHit = false;
    const notificationModel = {
      create: jest.fn(async () => {
        if (duplicateHit) {
          const err = new Error('dup') as Error & { code?: number };
          err.code = 11000;
          throw err;
        }
        duplicateHit = true;
        return { _id: new Types.ObjectId() };
      }),
      updateOne: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
    };

    const projectsService = {
      assertOwnedProject: jest.fn(async () => ({ _id: projectId })),
    };
    const deliveryService = {
      getMaxRetries: () => 3,
      deliver: jest.fn(async () => ({ sent: true, attempts: 1, responseStatus: 200, error: null })),
    };
    const emailProvider = { isConfigured: () => false, sendEmail: jest.fn() };

    const service = new NotificationIntegrationsService(
      integrationModel as never,
      notificationModel as never,
      projectsService as never,
      deliveryService as unknown as WebhookDeliveryService,
      emailProvider as never,
      makeConfigService(),
    );

    const created = await service.create(ownerId, {
      projectId: projectId.toString(),
      name: 'Ops Webhook',
      channel: 'webhook',
      target: 'https://example.com/hook/secret99',
      signingSecret: 'whsec_super_secret',
    });

    expect((created as unknown as Record<string, unknown>).encryptedTarget).toBeUndefined();
    expect((created as unknown as Record<string, unknown>).encryptedSecret).toBeUndefined();
    expect(created.hasSecret).toBe(true);
    expect(created.targetSummary).not.toContain('secret99');

    const first = await service.dispatchForAlertEvent({
      projectId,
      ownerId: new Types.ObjectId(ownerId),
      alertEventId: new Types.ObjectId(),
      severity: 'critical',
      priority: 'critical',
      title: 'Spike',
      message: '5xx spike',
    });
    const second = await service.dispatchForAlertEvent({
      projectId,
      ownerId: new Types.ObjectId(ownerId),
      alertEventId: new Types.ObjectId(),
      severity: 'critical',
      priority: 'critical',
      title: 'Spike',
      message: '5xx spike',
    });

    expect(first[0].status).toBe('sent');
    expect(second[0].status).toBe('duplicate');
    expect(deliveryService.deliver).toHaveBeenCalledTimes(1);
  });
});

describe('Phase 6 — Smart Alerts, Deduplication & Escalation', () => {
  it('computes smart eligibility, stable dedup keys, silence checks, and escalation eligibility', () => {
    expect(
      computeIssueAlertEligibility({ severity: 'critical', status: 'open', occurrenceCount: 1 }),
    ).toBe(true);
    expect(
      computeIssueAlertEligibility({ severity: 'high', status: 'open', occurrenceCount: 1 }),
    ).toBe(false);
    expect(
      computeIssueAlertEligibility({ severity: 'high', status: 'open', occurrenceCount: 2 }),
    ).toBe(true);
    expect(
      computeIssueAlertEligibility({ severity: 'critical', status: 'resolved', occurrenceCount: 5 }),
    ).toBe(false);

    const k1 = buildAlertDedupKey({ source: 'issue', refId: 'abc', environment: 'Prod', serviceName: 'API' });
    const k2 = buildAlertDedupKey({ source: 'issue', refId: 'abc', environment: 'prod', serviceName: 'api' });
    expect(k1).toBe(k2);

    const now = new Date('2026-12-29T12:30:00Z');
    expect(
      isAlertSilenced({ status: 'silenced', silencedUntil: new Date('2026-12-29T13:00:00Z') }, now),
    ).toBe(true);
    expect(
      isAlertSilenced({ status: 'silenced', silencedUntil: new Date('2026-12-29T12:00:00Z') }, now),
    ).toBe(false);

    expect(
      shouldEscalateAlert({
        status: 'active',
        priority: 'critical',
        escalationEnabled: true,
        escalationAfterMinutes: 15,
        escalationLevel: 0,
        triggeredAt: new Date('2026-12-29T12:00:00Z'),
        now,
      }),
    ).toBe(true);
    expect(
      shouldEscalateAlert({
        status: 'acknowledged',
        priority: 'critical',
        escalationEnabled: true,
        escalationAfterMinutes: 15,
        escalationLevel: 0,
        triggeredAt: new Date('2026-12-29T12:00:00Z'),
        now,
      }),
    ).toBe(false);
    expect(
      shouldEscalateAlert({
        status: 'active',
        priority: 'low',
        escalationEnabled: true,
        escalationAfterMinutes: 15,
        escalationLevel: 0,
        triggeredAt: new Date('2026-12-29T12:00:00Z'),
        now,
      }),
    ).toBe(false);

    expect(computeAlertBackoffMs(1)).toBe(250);
    expect(computeAlertBackoffMs(2)).toBe(500);
    expect(computeAlertBackoffMs(10)).toBe(4000);
  });

  it('acknowledges, silences, previews rules, deduplicates smart alerts, and escalates unacknowledged alerts', async () => {
    const ownerId = new Types.ObjectId();
    const projectId = new Types.ObjectId();
    const alertId = new Types.ObjectId();
    const issueId = new Types.ObjectId();
    const now = new Date('2026-12-29T12:30:00Z');

    const storedEvent = {
      _id: alertId,
      ruleId: null,
      projectId,
      ownerId,
      conditionType: 'issue_severity',
      source: 'issue',
      status: 'active',
      title: 'Critical DB timeout',
      message: 'DB timed out',
      observedValue: 3,
      threshold: 1,
      environment: 'production',
      serviceName: 'api',
      issueId,
      incidentId: null,
      dedupKey: 'dedup1',
      occurrenceCount: 1,
      severity: 'critical',
      priority: 'critical',
      triggeredAt: new Date('2026-12-29T12:00:00Z'),
      lastTriggeredAt: new Date('2026-12-29T12:00:00Z'),
      acknowledgedAt: null,
      acknowledgedBy: null,
      resolvedAt: null,
      resolvedBy: null,
      silencedUntil: null,
      silencedBy: null,
      escalationEnabled: true,
      escalationAfterMinutes: 15,
      escalationPolicy: 'Page secondary',
      escalationLevel: 0,
      escalatedAt: null,
      auditTrail: [],
    };

    const eventModel = {
      find: jest.fn(() => ({
        limit: () => ({ exec: async () => [storedEvent] }),
      })),
      findOne: jest.fn(() => ({
        sort: () => ({ exec: async () => storedEvent }),
        exec: async () => storedEvent,
      })),
      findOneAndUpdate: jest.fn((_filter: Record<string, unknown>, update: Record<string, unknown>) => {
        const $set = (update.$set ?? {}) as Record<string, unknown>;
        const $push = (update.$push ?? {}) as Record<string, unknown>;
        const next = {
          ...storedEvent,
          ...$set,
          auditTrail: $push.auditTrail
            ? [...storedEvent.auditTrail, $push.auditTrail]
            : storedEvent.auditTrail,
        };
        return {
          lean: () => ({ exec: async () => next }),
          exec: async () => next,
        };
      }),
      updateOne: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
      create: jest.fn(async () => storedEvent),
    };

    const traceModel = {
      aggregate: jest.fn(() => ({ exec: async () => [{ total: 100, failed: 12 }] })),
    };

    const issueModel = {
      find: jest.fn(() => ({
        sort: () => ({
          limit: () => ({
            lean: () => ({
              exec: async () => [
                {
                  _id: issueId,
                  severity: 'critical',
                  status: 'open',
                  occurrenceCount: 3,
                  title: 'Critical DB timeout',
                  summary: 'DB timed out',
                  environment: 'production',
                  serviceName: 'api',
                },
              ],
            }),
          }),
        }),
      })),
    };

    const notificationsService = {
      dispatchAlertNotifications: jest.fn(async () => []),
    };

    const service = new AlertsService(
      {} as never,
      eventModel as never,
      traceModel as never,
      {} as never,
      { assertOwnedProject: jest.fn(async () => ({ _id: projectId })) } as never,
      notificationsService as never,
      undefined,
      undefined,
      issueModel as never,
      undefined,
      makeConfigService(),
    );

    const preview = await service.previewRule(ownerId.toString(), {
      projectId: projectId.toString(),
      conditionType: 'error_rate',
      threshold: 10,
      minOccurrences: 5,
      evaluationWindowMinutes: 15,
    });
    expect(preview.wouldTrigger).toBe(true);
    expect(preview.observedValue).toBe(12);

    // Existing active alert for the same issue should deduplicate instead of creating a new alert
    const smartCreated = await service.evaluateSmartIssuesForProject(projectId, ownerId, now);
    expect(smartCreated).toBe(0);
    expect(eventModel.updateOne).toHaveBeenCalled();

    const escalated = await service.processEscalations(now, projectId);
    expect(escalated).toBe(1);
    expect(notificationsService.dispatchAlertNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'alert.escalated' }),
    );

    const acked = await service.acknowledgeAlert(ownerId.toString(), alertId.toString(), {
      projectId: projectId.toString(),
      note: 'Investigating DB pool',
    });
    expect(acked.status).toBe('acknowledged');
    expect(acked.auditTrail[0].action).toBe('acknowledged');

    const silenced = await service.silenceAlert(ownerId.toString(), alertId.toString(), {
      projectId: projectId.toString(),
      durationMinutes: 120,
    });
    expect(silenced.status).toBe('silenced');
    expect(silenced.silencedUntil).toBeTruthy();
  });
});

describe('Phase 6 — IncidentsService', () => {
  it('creates incidents from alerts, back-links alert events, updates timeline, and summarizes operations', async () => {
    const ownerId = new Types.ObjectId().toString();
    const projectId = new Types.ObjectId();
    const alertId = new Types.ObjectId();
    const incidentId = new Types.ObjectId();

    const alertRecord = {
      _id: alertId,
      title: 'Checkout 5xx spike',
      serviceName: 'checkout',
      issueId: new Types.ObjectId(),
      priority: 'critical',
      status: 'active',
      occurrenceCount: 4,
      triggeredAt: new Date('2026-12-29T10:00:00Z'),
      acknowledgedAt: null,
      acknowledgedBy: null,
      escalationLevel: 1,
      environment: 'production',
    };

    const incidentRecord = {
      _id: incidentId,
      projectId,
      ownerId: new Types.ObjectId(ownerId),
      title: 'Checkout outage',
      summary: '5xx spike on checkout',
      severity: 'critical',
      status: 'investigating',
      environment: 'production',
      affectedServices: ['checkout'],
      assigneeEmail: null,
      assigneeName: null,
      createdBy: 'oncall@test.io',
      alertEventIds: [alertId],
      issueIds: [alertRecord.issueId],
      traceIds: [],
      releaseIds: [],
      deploymentVersion: null,
      investigationNotes: [],
      timeline: [{ id: 't1', type: 'created', message: 'Created', actorId: ownerId, at: new Date().toISOString() }],
      startedAt: new Date('2026-12-29T10:05:00Z'),
      resolvedAt: null,
      createdAt: new Date('2026-12-29T10:05:00Z'),
      updatedAt: new Date('2026-12-29T10:05:00Z'),
    };

    const incidentModel = {
      create: jest.fn(async (data: Record<string, unknown>) => ({
        _id: incidentId,
        title: data.title,
        toObject: () => ({ ...incidentRecord, ...data, _id: incidentId }),
      })),
      find: jest.fn(() => ({
        sort: () => ({ limit: () => ({ lean: () => ({ exec: async () => [incidentRecord] }) }) }),
      })),
      findOne: jest.fn(() => ({ exec: async () => incidentRecord, lean: () => ({ exec: async () => incidentRecord }) })),
      findOneAndUpdate: jest.fn((_f: Record<string, unknown>, update: Record<string, unknown>) => ({
        lean: () => ({
          exec: async () => ({
            ...incidentRecord,
            ...(update.$set as Record<string, unknown>),
            timeline: [
              ...incidentRecord.timeline,
              ...(((update.$push as Record<string, unknown>)?.timeline as { $each?: unknown[] })?.$each ??
                ((update.$push as Record<string, unknown>)?.timeline
                  ? [(update.$push as Record<string, unknown>).timeline]
                  : [])),
            ],
          }),
        }),
      })),
    };

    const alertEventModel = {
      find: jest.fn(() => ({
        lean: () => ({ exec: async () => [alertRecord] }),
        sort: () => ({ limit: () => ({ lean: () => ({ exec: async () => [alertRecord] }) }) }),
      })),
      updateMany: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
      countDocuments: jest.fn(() => ({ exec: async () => 1 })),
    };

    const issueModel = {
      find: jest.fn(() => ({
        sort: () => ({ limit: () => ({ lean: () => ({ exec: async () => [] }) }) }),
      })),
    };
    const releaseModel = {
      find: jest.fn(() => ({
        sort: () => ({ limit: () => ({ lean: () => ({ exec: async () => [] }) }) }),
      })),
    };
    const notificationModel = {
      aggregate: jest.fn(() => ({
        exec: async () => [
          { _id: 'sent', count: 5 },
          { _id: 'failed', count: 1 },
        ],
      })),
    };

    const service = new IncidentsService(
      incidentModel as never,
      alertEventModel as never,
      issueModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      releaseModel as never,
      notificationModel as never,
      { assertOwnedProject: jest.fn(async () => ({ _id: projectId })) } as never,
    );

    const created = await service.create(ownerId, 'oncall@test.io', {
      projectId: projectId.toString(),
      title: 'Checkout outage',
      severity: 'critical',
      alertEventIds: [alertId.toString()],
    });
    expect(created.affectedServices).toContain('checkout');
    expect(alertEventModel.updateMany).toHaveBeenCalled();

    const updated = await service.update(ownerId, 'oncall@test.io', incidentId.toString(), {
      projectId: projectId.toString(),
      status: 'resolved',
      note: 'Rolled back release',
    });
    expect(updated.status).toBe('resolved');
    expect(updated.timeline.some((e) => e.type === 'resolved')).toBe(true);

    const summary = await service.getOperationsSummary(ownerId, projectId.toString());
    expect(summary.counts.activeIncidents).toBe(1);
    expect(summary.counts.criticalAlerts).toBe(1);
    expect(summary.counts.failedDeliveries).toBe(1);
    expect(summary.deliveryStatus.sent).toBe(5);
  });
});

describe('Phase 6 — Release Tracking & Regression Detection', () => {
  it('guards against insufficient data, detects error/latency/new-error regressions, and compares releases', () => {
    const emptyBefore = computeReleaseWindowStats([], 60);
    const smallAfter = computeReleaseWindowStats([{ duration: 120, status: 'error' }], 60);
    const insufficient = detectReleaseRegressions({
      before: emptyBefore,
      after: smallAfter,
      newErrorGroupCount: 0,
    });
    expect(insufficient.status).toBe('insufficient_data');
    expect(insufficient.findings).toHaveLength(0);

    const healthyBefore = computeReleaseWindowStats(
      Array.from({ length: 20 }, () => ({ duration: 100, status: 'ok' })),
      60,
    );
    const regressedAfter = computeReleaseWindowStats(
      [
        ...Array.from({ length: 15 }, () => ({ duration: 300, status: 'ok' })),
        ...Array.from({ length: 5 }, () => ({ duration: 450, status: 'error' })),
      ],
      60,
    );
    const evaluation = detectReleaseRegressions({
      before: healthyBefore,
      after: regressedAfter,
      newErrorGroupCount: 2,
    });

    expect(evaluation.status).toBe('regressed');
    expect(evaluation.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['error_rate_spike', 'latency_regression', 'new_error_groups']),
    );
    expect(evaluation.assessmentNote.toLowerCase()).toContain('does not prove causation');

    const deltas = compareReleaseMetrics(
      { ...healthyBefore, issueCount: 1, incidentCount: 0 },
      { ...regressedAfter, issueCount: 3, incidentCount: 1 },
    );
    expect(deltas.errorRateDeltaPercent).toBe(25);
    expect(deltas.issueCountDelta).toBe(2);
    expect(deltas.incidentCountDelta).toBe(1);
  });

  it('rejects duplicate release versions in the same environment and returns 404 for invalid IDs', async () => {
    const projectId = new Types.ObjectId();
    const releaseModel = {
      findOne: jest.fn(() => ({
        lean: () => ({ exec: async () => ({ _id: new Types.ObjectId(), version: 'v1.0.0' }) }),
      })),
      findOneAndDelete: jest.fn(() => ({ exec: async () => null })),
    };

    const service = new ReleasesService(
      releaseModel as never,
      {} as never,
      {} as never,
      {} as never,
      { assertOwnedProject: jest.fn(async () => ({ _id: projectId })) } as never,
    );

    await expect(
      service.registerRelease(new Types.ObjectId().toString(), {
        projectId: projectId.toString(),
        version: 'v1.0.0',
        environment: 'production',
      }),
    ).rejects.toThrow(ConflictException);

    await expect(
      service.deleteRelease(new Types.ObjectId().toString(), projectId.toString(), 'bad-id'),
    ).rejects.toThrow(NotFoundException);
  });
});
