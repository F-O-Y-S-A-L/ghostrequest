import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants.js';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { ErrorGroup } from '../src/modules/errors/schemas/error-group.schema.js';
import { ErrorOccurrence } from '../src/modules/errors/schemas/error-occurrence.schema.js';
import { IssueDetectionService } from '../src/modules/issues/issue-detection.service.js';
import {
  buildIssueFingerprint,
  calculateIssuePriority,
  classifyIssueCategory,
  computePercentChange,
  extractDeploymentCorrelation,
} from '../src/modules/issues/issue-intelligence.util.js';
import { IssuesController } from '../src/modules/issues/issues.controller.js';
import { IssuesService } from '../src/modules/issues/issues.service.js';
import { DetectionRule } from '../src/modules/issues/schemas/detection-rule.schema.js';
import { Issue } from '../src/modules/issues/schemas/issue.schema.js';
import { LogEntry } from '../src/modules/logs/schemas/log-entry.schema.js';
import { LiveEventsService } from '../src/modules/observability/live-events.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { Span } from '../src/modules/telemetry/schemas/span.schema.js';
import { Trace } from '../src/modules/telemetry/schemas/trace.schema.js';

describe('Intelligent Issue Detection Phase 3', () => {
  const ownerA = new Types.ObjectId().toString();
  const ownerB = new Types.ObjectId().toString();
  const projectAId = new Types.ObjectId();

  const projectsService = {
    assertOwnedProject: jest.fn<
      (owner: string, projId: string) => Promise<{
        _id: Types.ObjectId;
        ownerId: Types.ObjectId;
        status: string;
        slowTraceThresholdMs: number;
      }>
    >(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    projectsService.assertOwnedProject.mockImplementation(async (owner, projId) => {
      if (owner === ownerA && projId === projectAId.toString()) {
        return {
          _id: projectAId,
          ownerId: new Types.ObjectId(ownerA),
          status: 'active',
          slowTraceThresholdMs: 500,
        };
      }
      throw new NotFoundException('Project not found.');
    });
  });

  describe('Smart Error Classification', () => {
    it('classifies all 8 categories from real error context instead of HTTP status code alone', () => {
      expect(
        classifyIssueCategory({
          errorName: 'MongoServerError',
          message: 'E11000 duplicate key error',
          statusCode: 500,
        }),
      ).toBe('database_error');

      expect(
        classifyIssueCategory({
          errorName: 'Error',
          message: 'Missing required environment variable STRIPE_SECRET',
          statusCode: 500,
        }),
      ).toBe('configuration_error');

      expect(
        classifyIssueCategory({
          errorName: 'TokenExpiredError',
          message: 'jwt expired',
          statusCode: 400,
        }),
      ).toBe('authentication_error');

      expect(
        classifyIssueCategory({
          eventType: 'http.client',
          errorName: 'Error',
          message: 'Upstream Stripe webhook failed',
          statusCode: 502,
        }),
      ).toBe('external_api_error');

      expect(
        classifyIssueCategory({
          errorName: 'Error',
          message: 'connect ECONNREFUSED 10.0.0.5:8080',
        }),
      ).toBe('network_error');

      expect(
        classifyIssueCategory({
          errorName: 'Error',
          message: 'Latency exceeded P95 budget',
        }),
      ).toBe('performance_issue');

      expect(
        classifyIssueCategory({
          errorName: 'TypeError',
          message: 'Cannot read properties of undefined',
        }),
      ).toBe('application_error');

      expect(
        classifyIssueCategory({
          errorName: 'CustomNotice',
          message: 'Something unusual happened',
        }),
      ).toBe('unknown');
    });
  });

  describe('Prioritization & Deployment Correlation', () => {
    it('scores multi-factor severity and caps warnings below critical', () => {
      const highImpact = calculateIssuePriority({
        issueType: 'regression',
        category: 'database_error',
        occurrenceCount: 150,
        affectedServiceCount: 3,
        isUserFacing: true,
        changePercent: 280,
        durationMinutes: 90,
        isRegression: true,
        isReopened: true,
        isProduction: true,
        errorRatePercent: 32,
      });
      expect(highImpact.severity).toBe('critical');
      expect(highImpact.score).toBeGreaterThanOrEqual(75);

      const warning = calculateIssuePriority({
        issueType: 'warning',
        category: 'performance_issue',
        occurrenceCount: 200,
        affectedServiceCount: 3,
        isUserFacing: true,
        changePercent: 250,
        durationMinutes: 120,
        isProduction: true,
      });
      expect(warning.severity).not.toBe('critical');

      const minor = calculateIssuePriority({
        issueType: 'error',
        category: 'unknown',
        occurrenceCount: 1,
        affectedServiceCount: 1,
        isUserFacing: false,
        changePercent: null,
        durationMinutes: 1,
        isProduction: false,
      });
      expect(minor.severity).toBe('low');
    });

    it('computes safe percent changes and never fabricates deployment correlations', () => {
      expect(computePercentChange(150, 100)).toBe(50);
      expect(computePercentChange(50, 0)).toBeNull();
      expect(computePercentChange(0, 0)).toBe(0);

      const now = new Date('2026-12-29T12:00:00.000Z');
      expect(extractDeploymentCorrelation([{ startedAt: now, metadata: {} }], now)).toBeNull();

      const correlated = extractDeploymentCorrelation(
        [
          { startedAt: now, metadata: { deploymentId: 'dep_42', version: '2.4.1' } },
          { startedAt: now, metadata: { deploymentId: 'dep_42', version: '2.4.1' } },
        ],
        now,
      );
      expect(correlated?.deploymentId).toBe('dep_42');
      expect(correlated?.version).toBe('2.4.1');
      expect(correlated?.confidence).toBe('medium');
      expect(correlated?.evidence).toContain('does not prove causation');
    });

    it('builds stable idempotent fingerprints scoped by project and environment', () => {
      const a = buildIssueFingerprint({
        projectId: 'p1',
        issueType: 'error',
        category: 'database_error',
        environment: 'PRODUCTION',
        serviceName: 'Orders',
        endpoint: 'POST /orders',
        key: 'errgrp:abc',
      });
      const b = buildIssueFingerprint({
        projectId: 'p1',
        issueType: 'error',
        category: 'database_error',
        environment: 'production',
        serviceName: 'orders',
        endpoint: 'post /orders',
        key: 'errgrp:abc',
      });
      const c = buildIssueFingerprint({
        projectId: 'p1',
        issueType: 'error',
        category: 'database_error',
        environment: 'staging',
        serviceName: 'orders',
        endpoint: 'post /orders',
        key: 'errgrp:abc',
      });
      expect(a).toBe(b);
      expect(a).not.toBe(c);
    });
  });

  describe('Detection Engine (Deduplication, Locks, Baseline, Reopen)', () => {
    function createInMemoryIssueModel() {
      const store: Array<Record<string, unknown> & { _id: Types.ObjectId; save: () => Promise<void> }> = [];
      return {
        store,
        findOne: jest.fn((filter: Record<string, unknown>) => ({
          exec: async () =>
            store.find(
              (doc) =>
                String(doc.projectId) === String(filter.projectId) &&
                doc.fingerprint === filter.fingerprint,
            ) ?? null,
        })),
        create: jest.fn(async (data: Record<string, unknown>) => {
          const doc = {
            ...data,
            _id: new Types.ObjectId(),
            save: async () => undefined,
          };
          store.push(doc);
          return doc;
        }),
      };
    }

    it('skips locked rules and respects evaluation intervals when force is false', async () => {
      const now = new Date('2026-12-29T12:00:00.000Z');
      const ruleInterval = {
        _id: new Types.ObjectId(),
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        name: 'Interval rule',
        ruleType: 'error_spike',
        enabled: true,
        evaluationWindowMinutes: 15,
        baselineWindowMinutes: 360,
        evaluationIntervalMinutes: 10,
        cooldownMinutes: 30,
        lastEvaluatedAt: new Date(now.getTime() - 2 * 60_000),
        thresholds: {},
      };
      const ruleLocked = {
        _id: new Types.ObjectId(),
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        name: 'Locked rule',
        ruleType: 'latency_anomaly',
        enabled: true,
        evaluationWindowMinutes: 15,
        baselineWindowMinutes: 360,
        evaluationIntervalMinutes: 5,
        cooldownMinutes: 30,
        lastEvaluatedAt: null,
        thresholds: {},
      };

      const ruleModel = {
        countDocuments: jest.fn(() => ({ exec: async () => 2 })),
        find: jest.fn(() => ({ exec: async () => [ruleInterval, ruleLocked] })),
        findOneAndUpdate: jest.fn(() => ({ exec: async () => null })),
        updateOne: jest.fn(() => ({ exec: async () => ({}) })),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          IssueDetectionService,
          LiveEventsService,
          { provide: getModelToken(Issue.name), useValue: createInMemoryIssueModel() },
          { provide: getModelToken(DetectionRule.name), useValue: ruleModel },
          { provide: getModelToken(Trace.name), useValue: {} },
          { provide: getModelToken(Span.name), useValue: {} },
          { provide: getModelToken(ErrorGroup.name), useValue: {} },
          { provide: getModelToken(ErrorOccurrence.name), useValue: {} },
          { provide: getModelToken(LogEntry.name), useValue: {} },
        ],
      }).compile();

      const detector = moduleRef.get(IssueDetectionService);
      const summary = await detector.runForProject({
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        now,
        force: false,
      });

      expect(summary.skippedIntervalRules).toBe(1);
      expect(summary.skippedLockedRules).toBe(1);
      expect(summary.evaluatedRules).toBe(0);
    });

    it('creates issues idempotently, skips latency anomalies without baseline, and reopens resolved issues on fresh occurrences', async () => {
      const now = new Date('2026-12-29T12:00:00.000Z');
      const issueModel = createInMemoryIssueModel();
      const errGroupId = new Types.ObjectId();

      const errClassRule = {
        _id: new Types.ObjectId(),
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        name: 'Smart Error Classification',
        ruleType: 'error_classification',
        enabled: true,
        environment: 'production',
        serviceName: null,
        evaluationWindowMinutes: 60,
        baselineWindowMinutes: 1440,
        evaluationIntervalMinutes: 5,
        cooldownMinutes: 30,
        thresholds: { minErrorCount: 1 },
        lastEvaluatedAt: null,
      };
      const latRule = {
        _id: new Types.ObjectId(),
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        name: 'Latency Anomaly',
        ruleType: 'latency_anomaly',
        enabled: true,
        environment: 'production',
        serviceName: null,
        evaluationWindowMinutes: 15,
        baselineWindowMinutes: 360,
        evaluationIntervalMinutes: 5,
        cooldownMinutes: 30,
        thresholds: { latencyMultiplier: 2, latencyThresholdMs: 400, minSampleCount: 10 },
        lastEvaluatedAt: null,
      };

      const ruleModel = {
        countDocuments: jest.fn(() => ({ exec: async () => 2 })),
        find: jest.fn(() => ({ exec: async () => [errClassRule, latRule] })),
        findOneAndUpdate: jest.fn((filter: { _id: Types.ObjectId }) => ({
          exec: async () =>
            String(filter._id) === String(errClassRule._id) ? errClassRule : latRule,
        })),
        updateOne: jest.fn(() => ({ exec: async () => ({}) })),
      };

      const errorGroupDoc = {
        _id: errGroupId,
        fingerprint: 'fp_db_1',
        name: 'MongoTimeoutError',
        title: 'MongoTimeoutError: Query timed out',
        message: 'MongoDB query timed out',
        normalizedMessage: 'MongoDB query timed out',
        operationName: 'users.find',
        sampleStackTrace: 'at users.find (db.ts:12)',
        affectedServices: ['auth-api'],
        affectedEnvironments: ['production'],
        statusCode: 500,
        occurrenceCount: 4,
        firstSeenAt: new Date(now.getTime() - 10 * 60_000),
        lastSeenAt: new Date(now.getTime() - 1 * 60_000),
        latestTraceId: 'tr_db_99',
      };

      const errorGroupModel = {
        find: jest.fn(() => ({
          sort: () => ({ limit: () => ({ exec: async () => [errorGroupDoc] }) }),
        })),
      };
      const spanModel = {
        find: jest.fn(() => ({
          sort: () => ({
            limit: () => ({
              select: () => ({
                exec: async () => [
                  {
                    eventType: 'db.query',
                    status: 'error',
                    error: { name: 'MongoTimeoutError', message: 'timeout' },
                    startedAt: now,
                    metadata: { deploymentId: 'rel_101', version: '1.2.0' },
                    response: { statusCode: 500 },
                  },
                ],
              }),
            }),
          }),
        })),
      };
      const logModel = {
        find: jest.fn(() => ({
          sort: () => ({ limit: () => ({ select: () => ({ exec: async () => [] }) }) }),
        })),
      };
      let traceAggCall = 0;
      const traceModel = {
        aggregate: jest.fn(() => ({
          exec: async () => {
            traceAggCall += 1;
            // First call = current window has slow endpoint; second call = empty baseline!
            if (traceAggCall === 1) {
              return [
                {
                  _id: { serviceName: 'auth-api', operationName: 'POST /login' },
                  count: 25,
                  avgDuration: 800,
                  p95: [1200],
                  sampleTraceId: 'tr_slow',
                  lastAt: now,
                },
              ];
            }
            return [];
          },
        })),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          IssueDetectionService,
          LiveEventsService,
          { provide: getModelToken(Issue.name), useValue: issueModel },
          { provide: getModelToken(DetectionRule.name), useValue: ruleModel },
          { provide: getModelToken(Trace.name), useValue: traceModel },
          { provide: getModelToken(Span.name), useValue: spanModel },
          { provide: getModelToken(ErrorGroup.name), useValue: errorGroupModel },
          { provide: getModelToken(ErrorOccurrence.name), useValue: {} },
          { provide: getModelToken(LogEntry.name), useValue: logModel },
        ],
      }).compile();

      const detector = moduleRef.get(IssueDetectionService);

      // Run 1: creates 1 DB error issue with deployment correlation; skips latency anomaly (no baseline!)
      const r1 = await detector.runForProject({
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        now,
        force: true,
      });
      expect(r1.issuesCreated).toBe(1);
      expect(issueModel.store).toHaveLength(1);
      expect(issueModel.store[0].category).toBe('database_error');
      expect(
        (issueModel.store[0].deploymentCorrelation as { deploymentId: string }).deploymentId,
      ).toBe('rel_101');

      // Run 2: same telemetry updates existing issue instead of duplicating
      traceAggCall = 0;
      const r2 = await detector.runForProject({
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        now: new Date(now.getTime() + 60_000),
        force: true,
      });
      expect(r2.issuesCreated).toBe(0);
      expect(r2.issuesUpdated).toBe(1);
      expect(issueModel.store).toHaveLength(1);

      // Mark resolved, then simulate newer occurrence after resolvedAt -> reopens and records history
      issueModel.store[0].status = 'resolved';
      issueModel.store[0].resolvedAt = new Date(now.getTime() + 120_000);
      errorGroupDoc.lastSeenAt = new Date(now.getTime() + 180_000);
      traceAggCall = 0;
      const r3 = await detector.runForProject({
        projectId: projectAId,
        ownerId: new Types.ObjectId(ownerA),
        now: new Date(now.getTime() + 200_000),
        force: true,
      });
      expect(r3.issuesReopened).toBe(1);
      expect(issueModel.store[0].status).toBe('open');
      expect((issueModel.store[0].statusHistory as unknown[]).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('IssuesService State Management & Route Safety', () => {
    it('tracks status history transitions and enforces project ownership', async () => {
      const issueId = new Types.ObjectId();
      const now = new Date('2026-12-29T12:00:00.000Z');
      const issueDoc: Record<string, unknown> = {
        _id: issueId,
        projectId: projectAId,
        fingerprint: 'fp_1',
        issueType: 'error',
        category: 'database_error',
        severity: 'high',
        priorityScore: 68,
        priorityFactors: null,
        status: 'open',
        title: 'DB timeout',
        summary: 'Query exceeded timeout',
        environment: 'production',
        serviceName: 'auth-api',
        endpoint: 'users.find',
        affectedServices: ['auth-api'],
        affectedEnvironments: ['production'],
        occurrenceCount: 5,
        firstSeenAt: now,
        lastSeenAt: now,
        lastEvaluatedAt: now,
        resolvedAt: null,
        reopenedAt: null,
        ruleId: null,
        linkedErrorGroupIds: [],
        sampleTraceIds: [],
        deploymentCorrelation: null,
        evidence: {
          reason: 'Detected',
          detectionTime: now.toISOString(),
          windowMinutes: 15,
          baselineWindowMinutes: null,
          currentValue: 5,
          baselineValue: null,
          changePercent: null,
          unit: 'occurrences',
          confidence: 'medium',
          sampleCount: 5,
          baselineSampleCount: null,
          affectedEndpoint: 'users.find',
          affectedService: 'auth-api',
          relevantTelemetry: [],
        },
        statusHistory: [
          { fromStatus: null, toStatus: 'open', reason: 'Detected', changedAt: now, actorId: null },
        ],
        createdAt: now,
        updatedAt: now,
        save: async () => undefined,
      };

      const issueModel = {
        findOne: jest.fn(() => ({ exec: async () => issueDoc })),
      };

      const moduleRef = await Test.createTestingModule({
        providers: [
          IssuesService,
          { provide: getModelToken(Issue.name), useValue: issueModel },
          { provide: getModelToken(DetectionRule.name), useValue: {} },
          { provide: ProjectsService, useValue: projectsService },
          { provide: IssueDetectionService, useValue: {} },
        ],
      }).compile();

      const service = moduleRef.get(IssuesService);

      await expect(
        service.getIssueDetail(ownerB, projectAId.toString(), issueId.toString()),
      ).rejects.toBeInstanceOf(NotFoundException);

      const investigating = await service.updateIssueStatus(ownerA, issueId.toString(), {
        projectId: projectAId.toString(),
        status: 'investigating',
        reason: 'Checking replica lag',
      });
      expect(investigating.status).toBe('investigating');
      expect(investigating.statusHistory).toHaveLength(2);
      expect(investigating.statusHistory[1].reason).toBe('Checking replica lag');

      const resolved = await service.updateIssueStatus(ownerA, issueId.toString(), {
        projectId: projectAId.toString(),
        status: 'resolved',
      });
      expect(resolved.status).toBe('resolved');
      expect(resolved.resolvedAt).not.toBeNull();
      expect(resolved.statusHistory).toHaveLength(3);
    });

    it('registers rules and detect routes before :issueId on IssuesController', () => {
      const proto = IssuesController.prototype;
      const methods = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor');
      const paths = methods.map((n) =>
        Reflect.getMetadata(PATH_METADATA, (proto as unknown as Record<string, object>)[n]),
      );
      const detailIdx = paths.indexOf(':issueId');
      expect(detailIdx).toBeGreaterThan(-1);
      expect(paths.indexOf('rules')).toBeGreaterThan(-1);
      expect(paths.indexOf('rules')).toBeLessThan(detailIdx);
      expect(paths.indexOf('detect')).toBeGreaterThan(-1);
      expect(paths.indexOf('detect')).toBeLessThan(detailIdx);
    });
  });
});
