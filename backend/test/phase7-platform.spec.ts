import { describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  hasRequiredRole,
  ROLE_PERMISSIONS,
} from '../src/modules/organizations/schemas/organization-member.schema.js';
import {
  hashInviteToken,
  OrganizationsService,
} from '../src/modules/organizations/organizations.service.js';
import {
  attributesToRecord,
  mapOtlpSeverityToLogLevel,
  nanosToDate,
  parseTraceParent,
} from '../src/modules/otel/otlp-parser.util.js';
import {
  computeUptimeMetrics,
  extractDowntimeTimeline,
  SyntheticsService,
} from '../src/modules/synthetics/synthetics.service.js';
import { percentileFromSorted, SlosService } from '../src/modules/slos/slos.service.js';
import { CostIntelligenceService } from '../src/modules/cost-intelligence/cost-intelligence.service.js';
import { SecurityIntelligenceService } from '../src/modules/security-intelligence/security-intelligence.service.js';

describe('Phase 7 — Advanced Platform Features', () => {
  describe('Team Management & RBAC (Feature 7)', () => {
    it('enforces strict role hierarchy VIEWER < DEVELOPER < ADMIN < OWNER', () => {
      expect(hasRequiredRole('OWNER', 'ADMIN')).toBe(true);
      expect(hasRequiredRole('ADMIN', 'DEVELOPER')).toBe(true);
      expect(hasRequiredRole('DEVELOPER', 'VIEWER')).toBe(true);
      expect(hasRequiredRole('VIEWER', 'DEVELOPER')).toBe(false);
      expect(hasRequiredRole('DEVELOPER', 'ADMIN')).toBe(false);
      expect(hasRequiredRole('ADMIN', 'OWNER')).toBe(false);
      expect(ROLE_PERMISSIONS.VIEWER).toEqual(['telemetry:read']);
    });

    it('hashes invitation tokens deterministically with SHA-256', () => {
      const h1 = hashInviteToken('grinv_example_token');
      const h2 = hashInviteToken('grinv_example_token');
      const h3 = hashInviteToken('grinv_other_token');
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
      expect(h1).toHaveLength(64);
    });

    it('rejects invite acceptance when caller email does not match invited email', async () => {
      const inviteDoc = {
        _id: new Types.ObjectId(),
        organizationId: new Types.ObjectId(),
        email: 'target@example.com',
        role: 'DEVELOPER',
        status: 'pending',
        invitedBy: new Types.ObjectId(),
        expiresAt: new Date(Date.now() + 60_000),
        save: jest.fn(),
      };
      const inviteModel = {
        findOne: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            exec: jest.fn<() => Promise<typeof inviteDoc>>().mockResolvedValue(inviteDoc),
          }),
        }),
      };
      const service = new OrganizationsService(
        {} as never,
        {} as never,
        inviteModel as never,
        {} as never,
      );
      await expect(
        service.acceptInvite(new Types.ObjectId().toString(), 'other@example.com', 'grinv_raw'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('OpenTelemetry OTLP/HTTP JSON helpers (Feature 1)', () => {
    it('parses valid W3C traceparent and rejects zero/invalid IDs', () => {
      const parsed = parseTraceParent(
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      );
      expect(parsed).toEqual({
        version: '00',
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        parentSpanId: '00f067aa0ba902b7',
        traceFlags: '01',
        sampled: true,
      });
      expect(parseTraceParent('bad-header')).toBeNull();
      expect(
        parseTraceParent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'),
      ).toBeNull();
    });

    it('converts OTLP key-values, nanosecond timestamps, and log severities', () => {
      const attrs = attributesToRecord([
        { key: 'service.name', value: { stringValue: 'checkout-api' } },
        { key: 'http.status_code', value: { intValue: '503' } },
        { key: 'retry', value: { boolValue: true } },
      ]);
      expect(attrs).toEqual({
        'service.name': 'checkout-api',
        'http.status_code': 503,
        retry: true,
      });
      const date = nanosToDate('1700000000000000000');
      expect(date.getTime()).toBe(1700000000000);
      expect(mapOtlpSeverityToLogLevel(17)).toBe('error');
      expect(mapOtlpSeverityToLogLevel(13)).toBe('warn');
      expect(mapOtlpSeverityToLogLevel(9)).toBe('info');
      expect(mapOtlpSeverityToLogLevel(5)).toBe('debug');
    });
  });

  describe('Synthetic & Uptime Monitoring (Features 3 & 4)', () => {
    it('blocks private, loopback, and metadata URLs when creating checks', async () => {
      const projectsService = {
        assertProjectAccess: jest
          .fn<() => Promise<{ project: { _id: Types.ObjectId }; role: string }>>()
          .mockResolvedValue({
            project: { _id: new Types.ObjectId() },
            role: 'OWNER',
          }),
      };
      const service = new SyntheticsService(
        {} as never,
        {} as never,
        projectsService as never,
      );
      await expect(
        service.create(new Types.ObjectId().toString(), new Types.ObjectId().toString(), {
          name: 'Metadata probe',
          url: 'http://169.254.169.254/latest/meta-data',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.create(new Types.ObjectId().toString(), new Types.ObjectId().toString(), {
          name: 'Localhost probe',
          url: 'http://127.0.0.1:4000/health',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reports insufficient_data honestly when no executions exist', () => {
      const summary = computeUptimeMetrics([], 300, '24h');
      expect(summary.status).toBe('insufficient_data');
      expect(summary.uptimePercent).toBeNull();
      expect(summary.avgLatencyMs).toBeNull();
    });

    it('calculates real uptime percentage and downtime recovery windows', () => {
      const t0 = new Date('2026-12-01T10:00:00Z');
      const t1 = new Date('2026-12-01T10:05:00Z');
      const t2 = new Date('2026-12-01T10:10:00Z');
      const t3 = new Date('2026-12-01T10:15:00Z');
      const metrics = computeUptimeMetrics(
        [
          { success: true, latencyMs: 120, checkedAt: t3 },
          { success: false, latencyMs: 5000, checkedAt: t2 },
          { success: false, latencyMs: 5000, checkedAt: t1 },
          { success: true, latencyMs: 80, checkedAt: t0 },
        ],
        300,
        '24h',
      );
      expect(metrics.uptimePercent).toBe(50);
      expect(metrics.failedChecks).toBe(2);
      expect(metrics.downtimeMinutes).toBe(10);

      const timeline = extractDowntimeTimeline(
        [
          { success: true, checkedAt: t0 },
          { success: false, checkedAt: t1 },
          { success: false, checkedAt: t2 },
          { success: true, checkedAt: t3 },
        ],
        300,
      );
      expect(timeline).toHaveLength(1);
      expect(timeline[0].startedAt).toBe(t1.toISOString());
      expect(timeline[0].recoveredAt).toBe(t3.toISOString());
      expect(timeline[0].failedChecks).toBe(2);
    });
  });

  describe('SLO / SLA Monitoring (Feature 5)', () => {
    it('computes percentiles and returns insufficient_data without samples', async () => {
      expect(percentileFromSorted([10, 20, 30, 40, 50, 100], 50)).toBe(30);
      expect(percentileFromSorted([10, 20, 30, 40, 50, 100], 95)).toBe(100);
      expect(percentileFromSorted([], 95)).toBeNull();

      const service = new SlosService({} as never, {} as never, undefined);
      const doc = {
        _id: new Types.ObjectId(),
        projectId: new Types.ObjectId(),
        name: 'API availability',
        description: '',
        type: 'availability',
        source: 'traces',
        window: '30d',
        serviceName: '',
        syntheticCheckId: null,
        targetPercent: 99.9,
        targetLatencyMs: null,
        percentile: 95,
        enabled: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const evaluated = await service.evaluateTarget(doc as never);
      expect(evaluated.evaluation.status).toBe('insufficient_data');
      expect(evaluated.evaluation.actualPercent).toBeNull();
      expect(evaluated.evaluation.errorBudgetRemainingPercent).toBeNull();
    });
  });

  describe('Cost Intelligence (Feature 6)', () => {
    it('separates actual billed cost, explicitly-configured estimate, and unpriced tokens', async () => {
      const projectId = new Types.ObjectId();
      const usageDocs = [
        {
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          serviceName: 'api',
          inputTokens: 1_000_000,
          outputTokens: 500_000,
          actualCostUsd: null,
          recordedAt: new Date(),
        },
        {
          provider: 'custom-ai',
          model: 'unpriced-model',
          serviceName: 'worker',
          inputTokens: 100_000,
          outputTokens: 50_000,
          actualCostUsd: null,
          recordedAt: new Date(),
        },
      ];
      const pricingDocs = [
        {
          _id: new Types.ObjectId(),
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          inputUsdPerMillion: 0.5,
          outputUsdPerMillion: 1.5,
          sourceLabel: 'Test rate card',
        },
      ];
      const service = new CostIntelligenceService(
        {
          find: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
              limit: jest.fn().mockReturnValue({
                exec: jest.fn<() => Promise<typeof usageDocs>>().mockResolvedValue(usageDocs),
              }),
            }),
          }),
        } as never,
        {
          find: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
              exec: jest.fn<() => Promise<typeof pricingDocs>>().mockResolvedValue(pricingDocs),
            }),
          }),
        } as never,
        {
          assertProjectAccess: jest
            .fn<() => Promise<{ project: { _id: Types.ObjectId }; role: string }>>()
            .mockResolvedValue({
              project: { _id: projectId },
              role: 'VIEWER',
            }),
        } as never,
        undefined,
      );

      const summary = await service.getSummary(
        new Types.ObjectId().toString(),
        projectId.toString(),
        30,
      );
      expect(summary.totalTokens).toBe(1_650_000);
      expect(summary.actualCostUsd).toBeNull();
      expect(summary.estimatedCostUsd).toBeCloseTo(1.25, 5);
      expect(summary.unpricedTokens).toBe(150_000);
    });
  });

  describe('Security Intelligence (Feature 10)', () => {
    it('detects repeated failed logins and secret patterns with redacted evidence', async () => {
      const projectId = new Types.ObjectId();
      const loginFailTraces = Array.from({ length: 12 }, () => ({
        serviceName: 'auth-api',
        operationName: 'POST /auth/login',
        statusCode: 401,
        startedAt: new Date(),
      }));
      const leakyLogs = [
        {
          serviceName: 'billing-api',
          level: 'error',
          message: 'Failed with token sk-1234567890abcdefghijklmnop in header',
          timestamp: new Date(),
        },
      ];

      const upsertMock = jest.fn().mockReturnValue({
        exec: jest.fn<() => Promise<Record<string, never>>>().mockResolvedValue({}),
      });
      const db = {
        collection: (name: string) => ({
          find: () => ({
            limit: () => ({
              toArray: async () => (name === 'traces' ? loginFailTraces : leakyLogs),
            }),
          }),
        }),
      };

      const service = new SecurityIntelligenceService(
        { findOneAndUpdate: upsertMock } as never,
        {
          assertProjectAccess: jest
            .fn<() => Promise<{ project: { _id: Types.ObjectId }; role: string }>>()
            .mockResolvedValue({
              project: { _id: projectId },
              role: 'OWNER',
            }),
        } as never,
        { db } as never,
      );

      const res = await service.analyzeProject(
        new Types.ObjectId().toString(),
        projectId.toString(),
        24,
      );
      expect(res.findingsCreatedOrUpdated).toBe(2);
      const calls = upsertMock.mock.calls as Array<[unknown, { $set: Record<string, unknown> }]>;
      const secretCall = calls.find((c) => c[1].$set.category === 'sensitive_data_exposure');
      expect(secretCall).toBeDefined();
      const sampleExcerpt = JSON.stringify(secretCall?.[1].$set.evidence);
      expect(sampleExcerpt).not.toContain('sk-1234567890abcdefghijklmnop');
    });
  });
});
