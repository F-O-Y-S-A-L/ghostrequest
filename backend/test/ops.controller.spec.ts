import { describe, expect, it } from '@jest/globals';
import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { MetricsService } from '../src/modules/observability/metrics.service.js';
import { OpsController } from '../src/modules/observability/ops.controller.js';

describe('OpsController authorization & metrics scoping', () => {
  const buildController = (betaAdminEmails: string[]) => {
    const metrics = new MetricsService();
    metrics.recordHttpRequest(200, 12);
    metrics.recordIngestionBatch({ accepted: 2, duplicates: 0, rejected: 0, durationMs: 5 });

    const configService = {
      getOrThrow: () => ({
        betaAdminEmails,
        appVersion: '0.1.0-test',
        ingestMaxBatchSize: 100,
        ingestMaxBodyBytes: 524288,
        ingestMaxMetadataBytes: 16384,
        ingestMaxStackTraceChars: 4096,
        ingestThrottleLimit: 300,
        ingestEventsPerWindow: 5000,
        ingestThrottleTtlMs: 60000,
        throttleLimit: 120,
        throttleTtlMs: 60000,
        authThrottleLimit: 10,
        authThrottleTtlMs: 60000,
        traceRetentionDays: 30,
        notificationRetentionDays: 90,
        resolvedErrorRetentionDays: 90,
        retentionCleanupEnabled: false,
        retentionCleanupIntervalMs: 3600000,
      }),
    } as unknown as ConfigService;

    const controller = new OpsController(metrics, configService, {} as Connection);
    return { controller, metrics };
  };

  it('denies ordinary authenticated users access to instance-wide operational metrics', () => {
    const { controller } = buildController(['admin@ghostrequest.io']);
    expect(() =>
      controller.getMetrics({
        sub: '507f1f77bcf86cd799439011',
        email: 'tenant-user@example.com',
      }),
    ).toThrow(ForbiddenException);
  });

  it('denies all users when BETA_ADMIN_EMAILS is empty (fail-closed)', () => {
    const { controller } = buildController([]);
    expect(() =>
      controller.getMetrics({
        sub: '507f1f77bcf86cd799439011',
        email: 'anyone@example.com',
      }),
    ).toThrow(ForbiddenException);
  });

  it('allows configured platform admins and discloses per-instance in-memory scope', () => {
    const { controller } = buildController(['admin@ghostrequest.io']);
    const snapshot = controller.getMetrics({
      sub: '507f1f77bcf86cd799439012',
      email: 'ADMIN@GhostRequest.io',
    });
    expect(snapshot.scope).toBe('per-api-instance-in-memory');
    expect(snapshot.isMultiInstanceAggregated).toBe(false);
    expect(snapshot.http.requestsTotal).toBe(1);
    expect(snapshot.ingestion.acceptedTotal).toBe(2);
  });
});
