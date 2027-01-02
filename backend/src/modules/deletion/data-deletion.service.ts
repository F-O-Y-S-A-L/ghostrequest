import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { Types } from 'mongoose';

const DEFAULT_DELETE_BATCH_SIZE = 500;

export interface ProjectDeletionReport {
  projectId: string;
  deleted: {
    apiKeys: number;
    spans: number;
    logs: number;
    traces: number;
    errorOccurrences: number;
    errorGroups: number;
    issues: number;
    issueInvestigations: number;
    serviceDependencies: number;
    detectionRules: number;
    notifications: number;
    notificationIntegrations: number;
    alertEvents: number;
    alertRules: number;
    incidents: number;
    releases: number;
    feedbackUnlinked: number;
    project: number;
  };
}

export interface AccountDeletionReport {
  userId: string;
  projectsDeleted: number;
  deleted: {
    apiKeys: number;
    spans: number;
    logs: number;
    traces: number;
    errorOccurrences: number;
    errorGroups: number;
    issues: number;
    issueInvestigations: number;
    serviceDependencies: number;
    detectionRules: number;
    notifications: number;
    notificationIntegrations: number;
    alertEvents: number;
    alertRules: number;
    incidents: number;
    releases: number;
    notificationPreferences: number;
    feedback: number;
    projects: number;
    user: number;
  };
}

function isTransactionsUnsupportedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: number; message?: string };
  if (e.code === 20 || e.code === 263) return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return (
    msg.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    msg.includes('sessions are not supported') ||
    msg.includes('does not support retryable')
  );
}

/**
 * Coordinates safe cascading permanent deletion across all MongoDB collections
 * owned by a project or user account. Always deletes dependent children before
 * parent documents so zero orphaned records remain.
 */
@Injectable()
export class DataDeletionService {
  private readonly logger = new Logger(DataDeletionService.name);

  constructor(@InjectConnection() private readonly connection: Connection) {}

  private async deleteInBatches(
    db: NonNullable<Connection['db']>,
    collectionName: string,
    filter: Record<string, unknown>,
    batchSize = DEFAULT_DELETE_BATCH_SIZE,
    session?: ClientSession,
  ): Promise<number> {
    let totalDeleted = 0;
    const coll = db.collection(collectionName);
    const opts = session ? { session } : undefined;

    while (true) {
      const batch = await coll
        .find(filter, { projection: { _id: 1 }, ...(session ? { session } : {}) })
        .limit(batchSize)
        .toArray();
      if (batch.length === 0) break;
      const ids = batch.map((doc) => doc._id);
      const res = await coll.deleteMany({ _id: { $in: ids } }, opts);
      totalDeleted += res.deletedCount;
      if (batch.length < batchSize) break;
    }

    return totalDeleted;
  }

  async deleteProjectPermanently(
    ownerId: string,
    projectId: string,
  ): Promise<ProjectDeletionReport> {
    if (!Types.ObjectId.isValid(projectId) || !Types.ObjectId.isValid(ownerId)) {
      throw new NotFoundException('Project not found.');
    }

    const db = this.connection.db;
    if (!db) {
      throw new Error('Database connection is not ready.');
    }

    const projObjId = new Types.ObjectId(projectId);
    const ownerObjId = new Types.ObjectId(ownerId);

    const project = await db.collection('projects').findOne({
      _id: projObjId,
      ownerId: ownerObjId,
    });
    if (!project) {
      throw new NotFoundException('Project not found.');
    }

    const [
      apiKeys,
      spans,
      logs,
      errorOccurrences,
      errorGroups,
      issues,
      issueInvestigations,
      serviceDependencies,
      detectionRules,
      notifications,
      notificationIntegrations,
      alertEvents,
      alertRules,
      incidents,
      releases,
      traces,
      feedbackUnlinked,
    ] = await Promise.all([
      this.deleteInBatches(db, 'api_keys', { projectId: projObjId }),
      this.deleteInBatches(db, 'spans', { projectId: projObjId }),
      this.deleteInBatches(db, 'logs', { projectId: projObjId }),
      this.deleteInBatches(db, 'error_occurrences', { projectId: projObjId }),
      this.deleteInBatches(db, 'error_groups', { projectId: projObjId }),
      this.deleteInBatches(db, 'issues', { projectId: projObjId }),
      this.deleteInBatches(db, 'issue_investigations', { projectId: projObjId }),
      this.deleteInBatches(db, 'service_dependencies', { projectId: projObjId }),
      this.deleteInBatches(db, 'detection_rules', { projectId: projObjId }),
      this.deleteInBatches(db, 'notifications', { projectId: projObjId }),
      this.deleteInBatches(db, 'notification_integrations', { projectId: projObjId }),
      this.deleteInBatches(db, 'alert_events', { projectId: projObjId }),
      this.deleteInBatches(db, 'alert_rules', { projectId: projObjId }),
      this.deleteInBatches(db, 'incidents', { projectId: projObjId }),
      this.deleteInBatches(db, 'releases', { projectId: projObjId }),
      this.deleteInBatches(db, 'traces', { projectId: projObjId }),
      db
        .collection('feedback')
        .updateMany({ projectId: projObjId, userId: ownerObjId }, { $set: { projectId: null } }),
    ]);

    await Promise.all([
      this.deleteInBatches(db, 'otel_metric_points', { projectId: projObjId }),
      this.deleteInBatches(db, 'synthetic_check_results', { projectId: projObjId }),
      this.deleteInBatches(db, 'synthetic_checks', { projectId: projObjId }),
      this.deleteInBatches(db, 'slo_targets', { projectId: projObjId }),
      this.deleteInBatches(db, 'ai_usage_records', { projectId: projObjId }),
      this.deleteInBatches(db, 'ai_pricing_configs', { projectId: projObjId }),
      this.deleteInBatches(db, 'custom_dashboards', { projectId: projObjId }),
      this.deleteInBatches(db, 'security_findings', { projectId: projObjId }),
    ]);

    const projectDel = await db
      .collection('projects')
      .deleteOne({ _id: projObjId, ownerId: ownerObjId });

    return {
      projectId,
      deleted: {
        apiKeys,
        spans,
        logs,
        traces,
        errorOccurrences,
        errorGroups,
        issues,
        issueInvestigations,
        serviceDependencies,
        detectionRules,
        notifications,
        notificationIntegrations,
        alertEvents,
        alertRules,
        incidents,
        releases,
        feedbackUnlinked: feedbackUnlinked.modifiedCount,
        project: projectDel.deletedCount,
      },
    };
  }

  async deleteAccountPermanently(
    userId: string,
    options?: { batchSize?: number },
  ): Promise<AccountDeletionReport> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Account not found.');
    }
    const db = this.connection.db;
    if (!db) {
      throw new Error('Database connection is not ready.');
    }

    const batchSize = Math.max(10, Math.min(options?.batchSize ?? DEFAULT_DELETE_BATCH_SIZE, 5000));
    const ownerObjId = new Types.ObjectId(userId);
    const ownedProjects = await db
      .collection('projects')
      .find({ ownerId: ownerObjId })
      .project({ _id: 1 })
      .toArray();
    const projectIds = ownedProjects.map((p) => p._id);

    const projectTotals = {
      apiKeys: 0,
      spans: 0,
      logs: 0,
      traces: 0,
      errorOccurrences: 0,
      errorGroups: 0,
      issues: 0,
      issueInvestigations: 0,
      serviceDependencies: 0,
      detectionRules: 0,
      notifications: 0,
      notificationIntegrations: 0,
      alertEvents: 0,
      alertRules: 0,
      incidents: 0,
      releases: 0,
    };

    // Phase 1: Delete potentially large child collections in bounded batches.
    if (projectIds.length > 0) {
      const [
        apiKeys,
        spans,
        logs,
        errorOccurrences,
        errorGroups,
        issues,
        issueInvestigations,
        serviceDependencies,
        detectionRules,
        notifications,
        notificationIntegrations,
        alertEvents,
        alertRules,
        incidents,
        releases,
        traces,
      ] = await Promise.all([
        this.deleteInBatches(
          db,
          'api_keys',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(db, 'spans', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'logs', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(
          db,
          'error_occurrences',
          { projectId: { $in: projectIds } },
          batchSize,
        ),
        this.deleteInBatches(db, 'error_groups', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'issues', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(
          db,
          'issue_investigations',
          { projectId: { $in: projectIds } },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'service_dependencies',
          { projectId: { $in: projectIds } },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'detection_rules',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'notifications',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'notification_integrations',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'alert_events',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'alert_rules',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'incidents',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(
          db,
          'releases',
          { $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }] },
          batchSize,
        ),
        this.deleteInBatches(db, 'traces', { projectId: { $in: projectIds } }, batchSize),
      ]);

      projectTotals.apiKeys = apiKeys;
      projectTotals.spans = spans;
      projectTotals.logs = logs;
      projectTotals.traces = traces;
      projectTotals.errorOccurrences = errorOccurrences;
      projectTotals.errorGroups = errorGroups;
      projectTotals.issues = issues;
      projectTotals.issueInvestigations = issueInvestigations;
      projectTotals.serviceDependencies = serviceDependencies;
      projectTotals.detectionRules = detectionRules;
      projectTotals.notifications = notifications;
      projectTotals.notificationIntegrations = notificationIntegrations;
      projectTotals.alertEvents = alertEvents;
      projectTotals.alertRules = alertRules;
      projectTotals.incidents = incidents;
      projectTotals.releases = releases;

      await Promise.all([
        this.deleteInBatches(db, 'otel_metric_points', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'synthetic_check_results', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'synthetic_checks', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'slo_targets', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'ai_usage_records', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'ai_pricing_configs', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'custom_dashboards', { projectId: { $in: projectIds } }, batchSize),
        this.deleteInBatches(db, 'security_findings', { projectId: { $in: projectIds } }, batchSize),
      ]);
    } else {
      const [
        apiKeys,
        detectionRules,
        notifications,
        notificationIntegrations,
        alertEvents,
        alertRules,
        incidents,
        releases,
      ] = await Promise.all([
        this.deleteInBatches(db, 'api_keys', { ownerId: ownerObjId }, batchSize),
        this.deleteInBatches(db, 'detection_rules', { ownerId: ownerObjId }, batchSize),
        this.deleteInBatches(db, 'notifications', { ownerId: ownerObjId }, batchSize),
        this.deleteInBatches(db, 'notification_integrations', { ownerId: ownerObjId }, batchSize),
        this.deleteInBatches(db, 'alert_events', { ownerId: ownerObjId }, batchSize),
        this.deleteInBatches(db, 'alert_rules', { ownerId: ownerObjId }, batchSize),
        this.deleteInBatches(db, 'incidents', { ownerId: ownerObjId }, batchSize),
        this.deleteInBatches(db, 'releases', { ownerId: ownerObjId }, batchSize),
      ]);
      projectTotals.apiKeys = apiKeys;
      projectTotals.detectionRules = detectionRules;
      projectTotals.notifications = notifications;
      projectTotals.notificationIntegrations = notificationIntegrations;
      projectTotals.alertEvents = alertEvents;
      projectTotals.alertRules = alertRules;
      projectTotals.incidents = incidents;
      projectTotals.releases = releases;
    }

    await db.collection('organization_members').deleteMany({ userId: ownerObjId });

    // Phase 2: Delete account metadata, projects, tokens, oauth states, and user document.
    // Use a MongoDB transaction when supported (Atlas/replica set); fall back cleanly on standalone mongod.
    const deleteFinalRecords = async (session?: ClientSession) => {
      const opts = session ? { session } : undefined;
      const prefs = await db
        .collection('notification_preferences')
        .deleteMany({ userId: ownerObjId }, opts);
      const feedback = await db.collection('feedback').deleteMany({ userId: ownerObjId }, opts);
      const projectsDel = await db
        .collection('projects')
        .deleteMany({ ownerId: ownerObjId }, opts);
      await db.collection('auth_tokens').deleteMany({ userId: ownerObjId }, opts);
      await db.collection('oauth_states').deleteMany({ targetUserId: ownerObjId }, opts);
      const userDel = await db.collection('users').deleteOne({ _id: ownerObjId }, opts);

      return {
        notificationPreferences: prefs.deletedCount,
        feedback: feedback.deletedCount,
        projects: projectsDel.deletedCount,
        user: userDel.deletedCount,
      };
    };

    let finalTotals: {
      notificationPreferences: number;
      feedback: number;
      projects: number;
      user: number;
    };

    const startSession = (
      this.connection as unknown as {
        startSession?: () => Promise<ClientSession>;
      }
    ).startSession;

    if (typeof startSession === 'function') {
      let session: ClientSession | null = null;
      try {
        session = await this.connection.startSession();
        let txResult: typeof finalTotals | null = null;
        await session.withTransaction(async () => {
          txResult = await deleteFinalRecords(session!);
        });
        finalTotals = txResult ?? {
          notificationPreferences: 0,
          feedback: 0,
          projects: 0,
          user: 0,
        };
      } catch (err) {
        if (!isTransactionsUnsupportedError(err)) {
          throw err;
        }
        this.logger.debug(
          'MongoDB transactions unavailable on this topology; completing final account deletion sequentially.',
        );
        finalTotals = await deleteFinalRecords();
      } finally {
        await session?.endSession().catch(() => undefined);
      }
    } else {
      finalTotals = await deleteFinalRecords();
    }

    return {
      userId,
      projectsDeleted: finalTotals.projects,
      deleted: {
        ...projectTotals,
        notificationPreferences: finalTotals.notificationPreferences,
        feedback: finalTotals.feedback,
        projects: finalTotals.projects,
        user: finalTotals.user,
      },
    };
  }
}
