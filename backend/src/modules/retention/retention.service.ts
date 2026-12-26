import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import {
  ErrorGroup,
  ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  ErrorOccurrenceDocument,
} from '../errors/schemas/error-occurrence.schema.js';
import {
  Notification,
  NotificationDocument,
} from '../notifications/schemas/notification.schema.js';
import { Project, ProjectDocument } from '../projects/schemas/project.schema.js';
import { Span, SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';

export interface RetentionCleanupResult {
  tracesDeleted: number;
  spansDeleted: number;
  errorOccurrencesDeleted: number;
  notificationsDeleted: number;
  errorGroupsDeleted: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);
  private readonly appConfig: AppConfig;

  constructor(
    @InjectModel(Project.name)
    private readonly projectModel: Model<ProjectDocument>,
    @InjectModel(Trace.name)
    private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name)
    private readonly spanModel: Model<SpanDocument>,
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    @InjectModel(ErrorOccurrence.name)
    private readonly errorOccurrenceModel: Model<ErrorOccurrenceDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  /**
   * Performs safe, coordinated, bounded-batch retention cleanup across traces,
   * spans, error occurrences, settled notifications, and closed error groups.
   * Never deletes open error groups or pending notification retries.
   */
  async runCleanup(
    now = new Date(),
    batchSizeOverride?: number,
  ): Promise<RetentionCleanupResult> {
    const batchSize = Math.max(
      1,
      Math.min(5000, batchSizeOverride ?? this.appConfig.retentionBatchSize),
    );
    const result: RetentionCleanupResult = {
      tracesDeleted: 0,
      spansDeleted: 0,
      errorOccurrencesDeleted: 0,
      notificationsDeleted: 0,
      errorGroupsDeleted: 0,
    };

    // 1. Per-project coordinated trace -> spans -> error_occurrences cleanup
    const projects = await this.projectModel
      .find({})
      .select({ _id: 1, traceRetentionDays: 1 })
      .lean()
      .exec();

    for (const project of projects) {
      const retentionDays =
        project.traceRetentionDays && project.traceRetentionDays > 0
          ? project.traceRetentionDays
          : this.appConfig.traceRetentionDays;
      const cutoff = new Date(now.getTime() - retentionDays * MS_PER_DAY);

      // Select expired parent traces using startedAt < cutoff (bounded batch).
      const expiredTraces = await this.traceModel
        .find({
          projectId: project._id,
          startedAt: { $lt: cutoff },
        })
        .select({ _id: 1, traceId: 1 })
        .sort({ startedAt: 1 })
        .limit(batchSize)
        .lean()
        .exec();

      if (expiredTraces.length > 0) {
        const traceIds = expiredTraces.map((t) => t.traceId);
        const traceObjectIds = expiredTraces.map((t) => t._id);

        // Delete dependent children BEFORE deleting parent traces.
        const [spanDel, occDel] = await Promise.all([
          this.spanModel
            .deleteMany({
              projectId: project._id,
              traceId: { $in: traceIds },
            })
            .exec(),
          this.errorOccurrenceModel
            .deleteMany({
              projectId: project._id,
              traceId: { $in: traceIds },
            })
            .exec(),
        ]);

        const traceDel = await this.traceModel
          .deleteMany({ _id: { $in: traceObjectIds } })
          .exec();

        result.spansDeleted += spanDel.deletedCount ?? 0;
        result.errorOccurrencesDeleted += occDel.deletedCount ?? 0;
        result.tracesDeleted += traceDel.deletedCount ?? 0;
      }

      // Clean any orphaned old spans past the retention cutoff (bounded batch).
      const orphanSpans = await this.spanModel
        .find({
          projectId: project._id,
          startedAt: { $lt: cutoff },
        })
        .select({ _id: 1 })
        .limit(batchSize)
        .lean()
        .exec();

      if (orphanSpans.length > 0) {
        const orphanDel = await this.spanModel
          .deleteMany({ _id: { $in: orphanSpans.map((s) => s._id) } })
          .exec();
        result.spansDeleted += orphanDel.deletedCount ?? 0;
      }
    }

    // 2. Clean old settled notifications (preserve pending retry rows).
    const notifCutoff = new Date(
      now.getTime() - this.appConfig.notificationRetentionDays * MS_PER_DAY,
    );
    const oldNotifs = await this.notificationModel
      .find({
        status: { $in: ['sent', 'failed', 'skipped'] },
        createdAt: { $lt: notifCutoff },
      })
      .select({ _id: 1 })
      .limit(batchSize)
      .lean()
      .exec();

    if (oldNotifs.length > 0) {
      const del = await this.notificationModel
        .deleteMany({ _id: { $in: oldNotifs.map((n) => n._id) } })
        .exec();
      result.notificationsDeleted = del.deletedCount ?? 0;
    }

    // 3. Clean old resolved/ignored error groups (NEVER delete open groups).
    const errorCutoff = new Date(
      now.getTime() - this.appConfig.resolvedErrorRetentionDays * MS_PER_DAY,
    );
    const oldGroups = await this.errorGroupModel
      .find({
        status: { $in: ['resolved', 'ignored'] },
        lastSeenAt: { $lt: errorCutoff },
      })
      .select({ _id: 1 })
      .limit(batchSize)
      .lean()
      .exec();

    if (oldGroups.length > 0) {
      const groupIds = oldGroups.map((g) => g._id);
      const occDel = await this.errorOccurrenceModel
        .deleteMany({ errorGroupId: { $in: groupIds } })
        .exec();
      const groupDel = await this.errorGroupModel
        .deleteMany({ _id: { $in: groupIds } })
        .exec();
      result.errorOccurrencesDeleted += occDel.deletedCount ?? 0;
      result.errorGroupsDeleted = groupDel.deletedCount ?? 0;
    }

    const totalDeleted =
      result.tracesDeleted +
      result.spansDeleted +
      result.errorOccurrencesDeleted +
      result.notificationsDeleted +
      result.errorGroupsDeleted;

    if (totalDeleted > 0) {
      this.logger.log(
        `Retention cleanup removed ${result.tracesDeleted} traces, ${result.spansDeleted} spans, ${result.errorOccurrencesDeleted} occurrences, ${result.notificationsDeleted} notifications, ${result.errorGroupsDeleted} closed error groups.`,
      );
    }

    return result;
  }
}
