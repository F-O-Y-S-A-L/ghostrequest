import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken, getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Connection, Model } from 'mongoose';
import { Types } from 'mongoose';
import { createTestMongoServer, stopTestMongoServer } from './helpers/mongo-memory.js';
import type { AppConfig } from '../src/config/app.config.js';
import { DataDeletionService } from '../src/modules/deletion/data-deletion.service.js';
import { FeedbackService } from '../src/modules/feedback/feedback.service.js';
import {
  Feedback,
  FeedbackDocument,
  FeedbackSchema,
} from '../src/modules/feedback/schemas/feedback.schema.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import {
  Project,
  ProjectDocument,
  ProjectSchema,
} from '../src/modules/projects/schemas/project.schema.js';

describe('Phase 8 Beta Feedback & Cascading Data Deletion', () => {
  let mongod: MongoMemoryServer | undefined;
  let moduleRef: TestingModule | undefined;
  let feedbackService: FeedbackService;
  let deletionService: DataDeletionService;
  let projectModel: Model<ProjectDocument>;
  let feedbackModel: Model<FeedbackDocument>;
  let connection: Connection;

  beforeAll(async () => {
    mongod = await createTestMongoServer();
    const mockAppConfig: Partial<AppConfig> = {
      appVersion: '0.1.0-beta.1',
      betaAdminEmails: ['admin@ghostrequest.test'],
    };

    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri('ghost_p8_test')),
        MongooseModule.forFeature([
          { name: Project.name, schema: ProjectSchema },
          { name: Feedback.name, schema: FeedbackSchema },
        ]),
      ],
      providers: [
        ProjectsService,
        FeedbackService,
        DataDeletionService,
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => mockAppConfig },
        },
      ],
    }).compile();

    feedbackService = moduleRef.get(FeedbackService);
    deletionService = moduleRef.get(DataDeletionService);
    projectModel = moduleRef.get(getModelToken(Project.name));
    feedbackModel = moduleRef.get(getModelToken(Feedback.name));
    connection = moduleRef.get(getConnectionToken());
  });

  afterAll(async () => {
    if (moduleRef) {
      await moduleRef.close();
    }
    await stopTestMongoServer(mongod);
  });

  afterEach(async () => {
    const db = connection?.db;
    if (db) {
      const collections = await db.collections();
      await Promise.all(collections.map((c) => c.deleteMany({})));
    }
  });

  it('scrubs secrets, enforces owner-scoped history & project check, and restricts admin queue to BETA_ADMIN_EMAILS', async () => {
    const userA = new Types.ObjectId().toString();
    const userB = new Types.ObjectId().toString();

    const projectA = await projectModel.create({
      name: 'User A Project',
      slug: 'user-a-proj',
      ownerId: new Types.ObjectId(userA),
    });

    const created = await feedbackService.create(userA, {
      category: 'bug',
      title: 'SDK retry header issue',
      description: 'Happened with key gr_1234abcd_supersecretvalue and Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      projectId: projectA._id.toString(),
    });

    expect(created.description).not.toContain('gr_1234abcd_supersecretvalue');
    expect(created.description).toContain('[REDACTED_API_KEY]');
    expect(created.description).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(created.description).toContain('Bearer [REDACTED]');

    // Cross-user projectId must be rejected with 404
    await expect(
      feedbackService.create(userB, {
        category: 'general',
        title: 'Cross project attempt',
        description: 'Trying to attach someone else project id.',
        projectId: projectA._id.toString(),
      }),
    ).rejects.toThrow(NotFoundException);

    // Owner history isolation
    const listA = await feedbackService.listMine(userA, { page: 1, limit: 20 });
    const listB = await feedbackService.listMine(userB, { page: 1, limit: 20 });
    expect(listA.items).toHaveLength(1);
    expect(listB.items).toHaveLength(0);

    // Non-admin email cannot access admin queue or update status
    expect(feedbackService.isAdminEmail('ordinary@example.com')).toBe(false);
    await expect(
      feedbackService.listAllForAdmin('ordinary@example.com', { page: 1, limit: 20 }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      feedbackService.updateStatusForAdmin('ordinary@example.com', created.id, 'closed'),
    ).rejects.toThrow(ForbiddenException);

    // Configured BETA_ADMIN_EMAILS member can review and update status
    expect(feedbackService.isAdminEmail('ADMIN@ghostrequest.test')).toBe(true);
    const adminList = await feedbackService.listAllForAdmin('admin@ghostrequest.test', {
      page: 1,
      limit: 20,
    });
    expect(adminList.items).toHaveLength(1);

    const updated = await feedbackService.updateStatusForAdmin(
      'admin@ghostrequest.test',
      created.id,
      'reviewing',
    );
    expect(updated.status).toBe('reviewing');
  });

  it('permanently deletes a project cascading across all dependent collections without leaving orphans', async () => {
    const db = connection.db!;
    const ownerId = new Types.ObjectId();
    const otherOwnerId = new Types.ObjectId();

    const targetProject = await projectModel.create({
      name: 'Delete Me',
      slug: 'delete-me',
      ownerId,
    });
    const keepProject = await projectModel.create({
      name: 'Keep Me',
      slug: 'keep-me',
      ownerId: otherOwnerId,
    });

    const seedFor = async (projId: Types.ObjectId, uid: Types.ObjectId) => {
      await db.collection('api_keys').insertOne({ projectId: projId, prefix: 'aaaa1111' });
      await db.collection('traces').insertOne({ projectId: projId, traceId: 't1' });
      await db.collection('spans').insertOne({ projectId: projId, traceId: 't1', spanId: 's1' });
      await db.collection('error_groups').insertOne({ projectId: projId, fingerprint: 'f1' });
      await db.collection('error_occurrences').insertOne({ projectId: projId, traceId: 't1' });
      await db.collection('alert_rules').insertOne({ projectId: projId, ownerId: uid });
      await db.collection('alert_events').insertOne({ projectId: projId, ownerId: uid });
      await db.collection('notifications').insertOne({ projectId: projId, ownerId: uid });
      await feedbackModel.create({
        category: 'bug',
        title: 'Linked feedback',
        description: 'This feedback references a project being deleted.',
        userId: uid,
        projectId: projId,
      });
    };

    await seedFor(targetProject._id, ownerId);
    await seedFor(keepProject._id, otherOwnerId);

    // Non-owner cannot delete targetProject
    await expect(
      deletionService.deleteProjectPermanently(otherOwnerId.toString(), targetProject._id.toString()),
    ).rejects.toThrow(NotFoundException);

    const report = await deletionService.deleteProjectPermanently(
      ownerId.toString(),
      targetProject._id.toString(),
    );
    expect(report.deleted.project).toBe(1);
    expect(report.deleted.apiKeys).toBe(1);
    expect(report.deleted.traces).toBe(1);
    expect(report.deleted.spans).toBe(1);
    expect(report.deleted.errorGroups).toBe(1);
    expect(report.deleted.errorOccurrences).toBe(1);
    expect(report.deleted.alertRules).toBe(1);
    expect(report.deleted.alertEvents).toBe(1);
    expect(report.deleted.notifications).toBe(1);
    expect(report.deleted.feedbackUnlinked).toBe(1);

    // Unrelated project data remains untouched
    expect(await db.collection('traces').countDocuments({ projectId: keepProject._id })).toBe(1);
    expect(await db.collection('traces').countDocuments({ projectId: targetProject._id })).toBe(0);
    expect(await db.collection('spans').countDocuments({ projectId: targetProject._id })).toBe(0);
    expect(await db.collection('api_keys').countDocuments({ projectId: targetProject._id })).toBe(0);
    const unlinkedFeedback = await feedbackModel.findOne({ userId: ownerId }).lean();
    expect(unlinkedFeedback?.projectId).toBeNull();
  });

  it('permanently deletes a user account cascading across all owned projects, preferences, feedback, and user row', async () => {
    const db = connection.db!;
    const userId = new Types.ObjectId();
    await db.collection('users').insertOne({ _id: userId, email: 'bye@example.com' });
    const proj = await projectModel.create({
      name: 'Owned Project',
      slug: 'owned-proj',
      ownerId: userId,
    });
    await db.collection('api_keys').insertOne({ projectId: proj._id });
    await db.collection('traces').insertOne({ projectId: proj._id });
    await db.collection('spans').insertOne({ projectId: proj._id });
    await db.collection('error_groups').insertOne({ projectId: proj._id });
    await db.collection('error_occurrences').insertOne({ projectId: proj._id });
    await db.collection('alert_rules').insertOne({ projectId: proj._id, ownerId: userId });
    await db.collection('alert_events').insertOne({ projectId: proj._id, ownerId: userId });
    await db.collection('notifications').insertOne({ projectId: proj._id, ownerId: userId });
    await db.collection('notification_preferences').insertOne({ userId });
    await db.collection('feedback').insertOne({ userId, projectId: proj._id, title: 'bye' });

    const report = await deletionService.deleteAccountPermanently(userId.toString());
    expect(report.projectsDeleted).toBe(1);
    expect(report.deleted.user).toBe(1);
    expect(report.deleted.notificationPreferences).toBe(1);
    expect(report.deleted.feedback).toBe(1);
    expect(report.deleted.traces).toBe(1);

    for (const coll of [
      'users',
      'projects',
      'api_keys',
      'traces',
      'spans',
      'error_groups',
      'error_occurrences',
      'alert_rules',
      'alert_events',
      'notifications',
      'notification_preferences',
      'feedback',
    ]) {
      expect(await db.collection(coll).countDocuments({})).toBe(0);
    }
  });
});
