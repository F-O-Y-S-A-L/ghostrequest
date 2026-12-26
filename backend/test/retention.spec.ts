import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { createTestMongoServer, stopTestMongoServer } from './helpers/mongo-memory.js';
import type { AppConfig } from '../src/config/app.config.js';
import {
  ErrorGroup,
  ErrorGroupDocument,
  ErrorGroupSchema,
} from '../src/modules/errors/schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  ErrorOccurrenceDocument,
  ErrorOccurrenceSchema,
} from '../src/modules/errors/schemas/error-occurrence.schema.js';
import {
  Notification,
  NotificationDocument,
  NotificationSchema,
} from '../src/modules/notifications/schemas/notification.schema.js';
import {
  Project,
  ProjectDocument,
  ProjectSchema,
} from '../src/modules/projects/schemas/project.schema.js';
import { RetentionService } from '../src/modules/retention/retention.service.js';
import {
  Span,
  SpanDocument,
  SpanSchema,
} from '../src/modules/telemetry/schemas/span.schema.js';
import {
  Trace,
  TraceDocument,
  TraceSchema,
} from '../src/modules/telemetry/schemas/trace.schema.js';

describe('RetentionService (MongoDB coordinated cleanup)', () => {
  let mongod: MongoMemoryServer | undefined;
  let moduleRef: TestingModule | undefined;
  let service: RetentionService;
  let projectModel: Model<ProjectDocument>;
  let traceModel: Model<TraceDocument>;
  let spanModel: Model<SpanDocument>;
  let errorGroupModel: Model<ErrorGroupDocument>;
  let errorOccurrenceModel: Model<ErrorOccurrenceDocument>;
  let notificationModel: Model<NotificationDocument>;

  beforeAll(async () => {
    mongod = await createTestMongoServer();
    const mockAppConfig: Partial<AppConfig> = {
      traceRetentionDays: 30,
      notificationRetentionDays: 90,
      resolvedErrorRetentionDays: 90,
      retentionBatchSize: 100,
    };

    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri('ghost_retention_test')),
        MongooseModule.forFeature([
          { name: Project.name, schema: ProjectSchema },
          { name: Trace.name, schema: TraceSchema },
          { name: Span.name, schema: SpanSchema },
          { name: ErrorGroup.name, schema: ErrorGroupSchema },
          { name: ErrorOccurrence.name, schema: ErrorOccurrenceSchema },
          { name: Notification.name, schema: NotificationSchema },
        ]),
      ],
      providers: [
        RetentionService,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: () => mockAppConfig,
          },
        },
      ],
    }).compile();

    service = moduleRef.get(RetentionService);
    projectModel = moduleRef.get(getModelToken(Project.name));
    traceModel = moduleRef.get(getModelToken(Trace.name));
    spanModel = moduleRef.get(getModelToken(Span.name));
    errorGroupModel = moduleRef.get(getModelToken(ErrorGroup.name));
    errorOccurrenceModel = moduleRef.get(getModelToken(ErrorOccurrence.name));
    notificationModel = moduleRef.get(getModelToken(Notification.name));
  });

  afterAll(async () => {
    if (moduleRef) {
      await moduleRef.close();
    }
    await stopTestMongoServer(mongod);
  });

  afterEach(async () => {
    if (
      !projectModel ||
      !traceModel ||
      !spanModel ||
      !errorGroupModel ||
      !errorOccurrenceModel ||
      !notificationModel
    ) {
      return;
    }
    await Promise.all([
      projectModel.deleteMany({}),
      traceModel.deleteMany({}),
      spanModel.deleteMany({}),
      errorGroupModel.deleteMany({}),
      errorOccurrenceModel.deleteMany({}),
      notificationModel.deleteMany({}),
    ]);
  });

  it('honors per-project retention override, deletes child spans/occurrences with traces, and preserves active/open/pending rows', async () => {
    const now = new Date('2026-12-22T00:00:00.000Z');
    const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
    const ownerId = new Types.ObjectId();

    const shortProject = await projectModel.create({
      name: 'Short Retention',
      slug: 'short-retention',
      ownerId,
      traceRetentionDays: 7,
    });
    const defaultProject = await projectModel.create({
      name: 'Default Retention',
      slug: 'default-retention',
      ownerId,
      traceRetentionDays: null,
    });

    // Traces: 10d old in shortProject (expired), 10d old in defaultProject (kept), 2d old in shortProject (kept)
    await traceModel.insertMany([
      {
        traceId: 'tr_short_old',
        projectId: shortProject._id,
        serviceName: 'api',
        environment: 'prod',
        operationName: 'GET /old',
        startedAt: daysAgo(10),
        completedAt: daysAgo(10),
        duration: 50,
        status: 'error',
        eventCount: 1,
        errorCount: 1,
      },
      {
        traceId: 'tr_short_fresh',
        projectId: shortProject._id,
        serviceName: 'api',
        environment: 'prod',
        operationName: 'GET /fresh',
        startedAt: daysAgo(2),
        completedAt: daysAgo(2),
        duration: 20,
        status: 'ok',
        eventCount: 1,
        errorCount: 0,
      },
      {
        traceId: 'tr_default_10d',
        projectId: defaultProject._id,
        serviceName: 'api',
        environment: 'prod',
        operationName: 'GET /kept',
        startedAt: daysAgo(10),
        completedAt: daysAgo(10),
        duration: 25,
        status: 'ok',
        eventCount: 1,
        errorCount: 0,
      },
    ]);

    await spanModel.insertMany([
      {
        schemaVersion: '1.0',
        eventId: 'evt_old_span',
        traceId: 'tr_short_old',
        spanId: 'sp_old',
        parentSpanId: null,
        projectId: shortProject._id,
        serviceName: 'api',
        environment: 'prod',
        eventType: 'http.request',
        operationName: 'GET /old',
        startedAt: daysAgo(10),
        completedAt: daysAgo(10),
        duration: 50,
        status: 'error',
      },
      {
        schemaVersion: '1.0',
        eventId: 'evt_fresh_span',
        traceId: 'tr_short_fresh',
        spanId: 'sp_fresh',
        parentSpanId: null,
        projectId: shortProject._id,
        serviceName: 'api',
        environment: 'prod',
        eventType: 'http.request',
        operationName: 'GET /fresh',
        startedAt: daysAgo(2),
        completedAt: daysAgo(2),
        duration: 20,
        status: 'ok',
      },
    ]);

    const openGroup = await errorGroupModel.create({
      projectId: shortProject._id,
      fingerprint: 'fp_open_old',
      name: 'OpenError',
      title: 'Open old error',
      message: 'Still open',
      normalizedMessage: 'Still open',
      operationName: 'GET /old',
      status: 'open',
      firstSeenAt: daysAgo(120),
      lastSeenAt: daysAgo(120),
      occurrenceCount: 1,
      affectedTraceCount: 1,
      latestTraceId: 'tr_short_old',
    });

    const resolvedGroup = await errorGroupModel.create({
      projectId: shortProject._id,
      fingerprint: 'fp_resolved_old',
      name: 'ResolvedError',
      title: 'Resolved old error',
      message: 'Already fixed',
      normalizedMessage: 'Already fixed',
      operationName: 'GET /old',
      status: 'resolved',
      firstSeenAt: daysAgo(120),
      lastSeenAt: daysAgo(100),
      resolvedAt: daysAgo(100),
      occurrenceCount: 1,
      affectedTraceCount: 1,
      latestTraceId: 'tr_old_closed',
    });

    await errorOccurrenceModel.insertMany([
      {
        projectId: shortProject._id,
        errorGroupId: openGroup._id,
        eventId: 'evt_occ_old_trace',
        traceId: 'tr_short_old',
        spanId: 'sp_old',
        serviceName: 'api',
        environment: 'prod',
        occurredAt: daysAgo(10),
      },
      {
        projectId: shortProject._id,
        errorGroupId: resolvedGroup._id,
        eventId: 'evt_occ_resolved',
        traceId: 'tr_old_closed',
        spanId: 'sp_old_closed',
        serviceName: 'api',
        environment: 'prod',
        occurredAt: daysAgo(100),
      },
    ]);

    const alertEventId = new Types.ObjectId();
    await notificationModel.collection.insertMany([
      {
        projectId: shortProject._id,
        ownerId,
        alertEventId,
        channel: 'in_app',
        recipient: 'user@example.com',
        severity: 'warning',
        title: 'Old sent',
        message: 'Done',
        status: 'sent',
        createdAt: daysAgo(100),
        updatedAt: daysAgo(100),
      },
      {
        projectId: shortProject._id,
        ownerId,
        alertEventId,
        channel: 'email',
        recipient: 'user@example.com',
        severity: 'critical',
        title: 'Old pending retry',
        message: 'Must stay for retry',
        status: 'pending',
        createdAt: daysAgo(100),
        updatedAt: daysAgo(100),
      },
    ]);

    const result = await service.runCleanup(now, 50);
    expect(result.tracesDeleted).toBe(1);
    expect(result.spansDeleted).toBe(1);
    expect(result.errorOccurrencesDeleted).toBe(2);
    expect(result.notificationsDeleted).toBe(1);
    expect(result.errorGroupsDeleted).toBe(1);

    const remainingTraces = await traceModel.find({}).select({ traceId: 1 }).lean();
    expect(remainingTraces.map((t) => t.traceId).sort()).toEqual([
      'tr_default_10d',
      'tr_short_fresh',
    ]);

    // Open error group must never be deleted even when older than 90 days
    const remainingGroups = await errorGroupModel.find({}).select({ fingerprint: 1 }).lean();
    expect(remainingGroups.map((g) => g.fingerprint)).toEqual(['fp_open_old']);

    // Pending notification retry must be preserved
    const remainingNotifs = await notificationModel.find({}).select({ status: 1 }).lean();
    expect(remainingNotifs.map((n) => n.status)).toEqual(['pending']);
  });

  it('bounds deletions to batchSize per run', async () => {
    const now = new Date('2026-12-22T00:00:00.000Z');
    const oldDate = new Date(now.getTime() - 45 * 86_400_000);
    const project = await projectModel.create({
      name: 'Batch Cap Project',
      slug: 'batch-cap',
      ownerId: new Types.ObjectId(),
      traceRetentionDays: 10,
    });

    await traceModel.insertMany(
      [1, 2, 3, 4].map((n) => ({
        traceId: `tr_cap_${n}`,
        projectId: project._id,
        serviceName: 'api',
        environment: 'prod',
        operationName: `GET /cap/${n}`,
        startedAt: new Date(oldDate.getTime() + n * 1000),
        completedAt: new Date(oldDate.getTime() + n * 1000),
        duration: 10,
        status: 'ok',
        eventCount: 0,
        errorCount: 0,
      })),
    );

    const firstPass = await service.runCleanup(now, 2);
    expect(firstPass.tracesDeleted).toBe(2);
    expect(await traceModel.countDocuments({ projectId: project._id })).toBe(2);

    const secondPass = await service.runCleanup(now, 2);
    expect(secondPass.tracesDeleted).toBe(2);
    expect(await traceModel.countDocuments({ projectId: project._id })).toBe(0);
  });
});
