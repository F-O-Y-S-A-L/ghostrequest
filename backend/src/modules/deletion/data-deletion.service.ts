import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { Types } from 'mongoose';

export interface ProjectDeletionReport {
  projectId: string;
  deleted: {
    apiKeys: number;
    spans: number;
    traces: number;
    errorOccurrences: number;
    errorGroups: number;
    notifications: number;
    alertEvents: number;
    alertRules: number;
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
    traces: number;
    errorOccurrences: number;
    errorGroups: number;
    notifications: number;
    alertEvents: number;
    alertRules: number;
    notificationPreferences: number;
    feedback: number;
    projects: number;
    user: number;
  };
}

/**
 * Coordinates safe cascading permanent deletion across all MongoDB collections
 * owned by a project or user account. Always deletes dependent children before
 * parent documents so zero orphaned records remain.
 */
@Injectable()
export class DataDeletionService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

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
      errorOccurrences,
      errorGroups,
      notifications,
      alertEvents,
      alertRules,
      traces,
      feedbackUnlinked,
    ] = await Promise.all([
      db.collection('api_keys').deleteMany({ projectId: projObjId }),
      db.collection('spans').deleteMany({ projectId: projObjId }),
      db.collection('error_occurrences').deleteMany({ projectId: projObjId }),
      db.collection('error_groups').deleteMany({ projectId: projObjId }),
      db.collection('notifications').deleteMany({ projectId: projObjId }),
      db.collection('alert_events').deleteMany({ projectId: projObjId }),
      db.collection('alert_rules').deleteMany({ projectId: projObjId }),
      db.collection('traces').deleteMany({ projectId: projObjId }),
      db
        .collection('feedback')
        .updateMany({ projectId: projObjId, userId: ownerObjId }, { $set: { projectId: null } }),
    ]);

    const projectDel = await db
      .collection('projects')
      .deleteOne({ _id: projObjId, ownerId: ownerObjId });

    return {
      projectId,
      deleted: {
        apiKeys: apiKeys.deletedCount,
        spans: spans.deletedCount,
        traces: traces.deletedCount,
        errorOccurrences: errorOccurrences.deletedCount,
        errorGroups: errorGroups.deletedCount,
        notifications: notifications.deletedCount,
        alertEvents: alertEvents.deletedCount,
        alertRules: alertRules.deletedCount,
        feedbackUnlinked: feedbackUnlinked.modifiedCount,
        project: projectDel.deletedCount,
      },
    };
  }

  async deleteAccountPermanently(userId: string): Promise<AccountDeletionReport> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Account not found.');
    }
    const db = this.connection.db;
    if (!db) {
      throw new Error('Database connection is not ready.');
    }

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
      traces: 0,
      errorOccurrences: 0,
      errorGroups: 0,
      notifications: 0,
      alertEvents: 0,
      alertRules: 0,
    };

    if (projectIds.length > 0) {
      const [
        apiKeys,
        spans,
        errorOccurrences,
        errorGroups,
        notifications,
        alertEvents,
        alertRules,
        traces,
      ] = await Promise.all([
        db.collection('api_keys').deleteMany({ projectId: { $in: projectIds } }),
        db.collection('spans').deleteMany({ projectId: { $in: projectIds } }),
        db.collection('error_occurrences').deleteMany({ projectId: { $in: projectIds } }),
        db.collection('error_groups').deleteMany({ projectId: { $in: projectIds } }),
        db.collection('notifications').deleteMany({
          $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }],
        }),
        db.collection('alert_events').deleteMany({
          $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }],
        }),
        db.collection('alert_rules').deleteMany({
          $or: [{ projectId: { $in: projectIds } }, { ownerId: ownerObjId }],
        }),
        db.collection('traces').deleteMany({ projectId: { $in: projectIds } }),
      ]);

      projectTotals.apiKeys = apiKeys.deletedCount;
      projectTotals.spans = spans.deletedCount;
      projectTotals.traces = traces.deletedCount;
      projectTotals.errorOccurrences = errorOccurrences.deletedCount;
      projectTotals.errorGroups = errorGroups.deletedCount;
      projectTotals.notifications = notifications.deletedCount;
      projectTotals.alertEvents = alertEvents.deletedCount;
      projectTotals.alertRules = alertRules.deletedCount;
    } else {
      const [notifications, alertEvents, alertRules] = await Promise.all([
        db.collection('notifications').deleteMany({ ownerId: ownerObjId }),
        db.collection('alert_events').deleteMany({ ownerId: ownerObjId }),
        db.collection('alert_rules').deleteMany({ ownerId: ownerObjId }),
      ]);
      projectTotals.notifications = notifications.deletedCount;
      projectTotals.alertEvents = alertEvents.deletedCount;
      projectTotals.alertRules = alertRules.deletedCount;
    }

    const [prefs, feedback, projectsDel] = await Promise.all([
      db.collection('notification_preferences').deleteMany({ userId: ownerObjId }),
      db.collection('feedback').deleteMany({ userId: ownerObjId }),
      db.collection('projects').deleteMany({ ownerId: ownerObjId }),
      db.collection('auth_tokens').deleteMany({ userId: ownerObjId }),
    ]);

    const userDel = await db.collection('users').deleteOne({ _id: ownerObjId });

    return {
      userId,
      projectsDeleted: projectsDel.deletedCount,
      deleted: {
        ...projectTotals,
        notificationPreferences: prefs.deletedCount,
        feedback: feedback.deletedCount,
        projects: projectsDel.deletedCount,
        user: userDel.deletedCount,
      },
    };
  }
}
