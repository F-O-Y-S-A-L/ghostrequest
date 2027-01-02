import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, SortOrder, Types } from 'mongoose';
import { ProjectsService } from '../projects/projects.service.js';
import { Span, SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import type {
  ErrorTracesQueryDto,
  ListErrorsQueryDto,
  UpdateErrorStatusDto,
} from './dto/errors.dto.js';
import { computeErrorFingerprint } from './error-fingerprint.util.js';
import {
  type ErrorCategory,
  ErrorGroup,
  ErrorGroupDocument,
  type ErrorGroupStatus,
} from './schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  ErrorOccurrenceDocument,
} from './schemas/error-occurrence.schema.js';

export interface ErrorGroupView {
  id: string;
  projectId: string;
  fingerprint: string;
  name: string;
  title: string;
  message: string;
  normalizedMessage: string;
  operationName: string;
  sampleStackTrace: string | null;
  affectedServices: string[];
  affectedEnvironments: string[];
  status: ErrorGroupStatus;
  errorCategory: ErrorCategory;
  statusCode: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
  affectedTraceCount: number;
  latestTraceId: string;
  resolvedAt: string | null;
  reopenedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecordErrorSpanInput {
  projectId: Types.ObjectId;
  eventId: string;
  traceId: string;
  serviceName: string;
  environment: string;
  operationName: string;
  occurredAt: Date;
  eventType?: string;
  statusCode?: number | null;
  unhandled?: boolean;
  error: {
    name: string;
    message: string;
    stackTrace?: string;
  };
}

export function classifyErrorCategory(input: {
  statusCode?: number | null;
  unhandled?: boolean;
  eventType?: string;
}): ErrorCategory {
  if (input.unhandled === true) return 'unexpected_app';
  const code = input.statusCode;
  if (typeof code === 'number' && Number.isFinite(code)) {
    if (code >= 400 && code < 500) return 'expected_http';
    if (code >= 500) return 'unexpected_app';
  }
  return 'unexpected_app';
}

export interface RecordErrorResult {
  errorGroupId: string;
  fingerprint: string;
  isNewGroup: boolean;
  reopened: boolean;
}

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class ErrorsService {
  constructor(
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    @InjectModel(ErrorOccurrence.name)
    private readonly occurrenceModel: Model<ErrorOccurrenceDocument>,
    @InjectModel(Trace.name)
    private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name)
    private readonly spanModel: Model<SpanDocument>,
    private readonly projectsService: ProjectsService,
  ) {}

  toView(doc: ErrorGroupDocument): ErrorGroupView {
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      fingerprint: doc.fingerprint,
      name: doc.name,
      title: doc.title,
      message: doc.message,
      normalizedMessage: doc.normalizedMessage,
      operationName: doc.operationName,
      sampleStackTrace: doc.sampleStackTrace ?? null,
      affectedServices: doc.affectedServices ?? [],
      affectedEnvironments: doc.affectedEnvironments ?? [],
      status: doc.status,
      errorCategory: doc.errorCategory ?? 'unknown',
      statusCode: typeof doc.statusCode === 'number' ? doc.statusCode : null,
      firstSeenAt: doc.firstSeenAt.toISOString(),
      lastSeenAt: doc.lastSeenAt.toISOString(),
      occurrenceCount: doc.occurrenceCount,
      affectedTraceCount: doc.affectedTraceCount,
      latestTraceId: doc.latestTraceId,
      resolvedAt: doc.resolvedAt ? doc.resolvedAt.toISOString() : null,
      reopenedAt: doc.reopenedAt ? doc.reopenedAt.toISOString() : null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  /**
   * Groups an accepted error span into a project-scoped ErrorGroup using deterministic
   * fingerprinting. Safe under concurrent arrivals and duplicate event replays.
   */
  async recordErrorFromSpan(
    input: RecordErrorSpanInput,
  ): Promise<RecordErrorResult | null> {
    const fp = computeErrorFingerprint({
      errorName: input.error.name,
      message: input.error.message,
      stackTrace: input.error.stackTrace,
      serviceName: input.serviceName,
      operationName: input.operationName,
    });

    const title = `${input.error.name}: ${fp.normalizedMessage}`.slice(0, 512);
    const serviceName = input.serviceName.trim();
    const environment = input.environment.trim().toLowerCase();
    const errorCategory = classifyErrorCategory({
      statusCode: input.statusCode,
      unhandled: input.unhandled,
      eventType: input.eventType,
    });
    const statusCode =
      typeof input.statusCode === 'number' && Number.isFinite(input.statusCode)
        ? input.statusCode
        : null;

    // Step 1: Upsert the ErrorGroup (retry once on concurrent E11000 upsert race)
    let group: ErrorGroupDocument | null = null;
    let isNewGroup = false;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existing = await this.errorGroupModel
        .findOne({ projectId: input.projectId, fingerprint: fp.fingerprint })
        .exec();

      if (existing) {
        group = existing;
        break;
      }

      try {
        group = await this.errorGroupModel.create({
          projectId: input.projectId,
          fingerprint: fp.fingerprint,
          name: input.error.name.slice(0, 128),
          title,
          message: input.error.message.slice(0, 2048),
          normalizedMessage: fp.normalizedMessage,
          operationName: fp.normalizedOperation,
          sampleStackTrace: input.error.stackTrace ?? null,
          affectedServices: [serviceName],
          affectedEnvironments: [environment],
          status: 'open',
          errorCategory,
          statusCode,
          firstSeenAt: input.occurredAt,
          lastSeenAt: input.occurredAt,
          occurrenceCount: 0,
          affectedTraceCount: 0,
          latestTraceId: input.traceId,
          resolvedAt: null,
          reopenedAt: null,
        });
        isNewGroup = true;
        break;
      } catch (err) {
        const mongoErr = err as { code?: number };
        if (mongoErr.code === 11000) {
          continue;
        }
        throw err;
      }
    }

    if (!group) {
      group = await this.errorGroupModel
        .findOne({ projectId: input.projectId, fingerprint: fp.fingerprint })
        .exec();
    }
    if (!group) return null;

    // Step 2: Insert deduplicated ErrorOccurrence (unique on { projectId, eventId })
    let insertedNewOccurrence = false;
    try {
      await this.occurrenceModel.create({
        projectId: input.projectId,
        errorGroupId: group._id,
        eventId: input.eventId,
        traceId: input.traceId,
        serviceName,
        environment,
        occurredAt: input.occurredAt,
      });
      insertedNewOccurrence = true;
    } catch (err) {
      const mongoErr = err as { code?: number };
      if (mongoErr.code !== 11000) {
        throw err;
      }
      return {
        errorGroupId: group._id.toString(),
        fingerprint: fp.fingerprint,
        isNewGroup: false,
        reopened: false,
      };
    }

    if (!insertedNewOccurrence) return null;

    // Step 3: Check if this occurrence re-opens a previously resolved error group
    const reopened = group.status === 'resolved';

    // Step 4: Check if this traceId is new for this error group
    const priorTraceOccurrences = await this.occurrenceModel
      .countDocuments({
        errorGroupId: group._id,
        traceId: input.traceId,
      })
      .exec();
    const isNewTraceForGroup = priorTraceOccurrences === 1;

    const update: Record<string, unknown> = {
      $inc: {
        occurrenceCount: 1,
        ...(isNewTraceForGroup ? { affectedTraceCount: 1 } : {}),
      },
      $min: { firstSeenAt: input.occurredAt },
      $max: { lastSeenAt: input.occurredAt },
      $addToSet: {
        affectedServices: serviceName,
        affectedEnvironments: environment,
      },
    };

    const setFields: Record<string, unknown> = {};
    if (input.occurredAt >= group.lastSeenAt) {
      setFields.latestTraceId = input.traceId;
      setFields.message = input.error.message.slice(0, 2048);
      if (input.error.stackTrace) {
        setFields.sampleStackTrace = input.error.stackTrace;
      }
      if (statusCode !== null) {
        setFields.statusCode = statusCode;
      }
    }
    const existingCategory = group.errorCategory ?? 'unknown';
    if (
      existingCategory === 'unknown' ||
      (existingCategory === 'expected_http' && errorCategory === 'unexpected_app')
    ) {
      setFields.errorCategory = errorCategory;
    }
    if (reopened) {
      setFields.status = 'open';
      setFields.reopenedAt = input.occurredAt;
      setFields.resolvedAt = null;
    }
    if (Object.keys(setFields).length > 0) {
      update.$set = setFields;
    }

    await this.errorGroupModel.updateOne({ _id: group._id }, update).exec();

    return {
      errorGroupId: group._id.toString(),
      fingerprint: fp.fingerprint,
      isNewGroup,
      reopened,
    };
  }

  async list(ownerId: string, query: ListErrorsQueryDto) {
    const project = await this.projectsService.assertOwnedProject(
      ownerId,
      query.projectId,
    );

    const projectFilter: Record<string, unknown> = { projectId: project._id };
    const filter: Record<string, unknown> = { projectId: project._id };

    if (query.status) {
      filter.status = query.status;
    }
    if (query.category) {
      filter.errorCategory = query.category;
    }
    if (query.serviceName) {
      filter.affectedServices = query.serviceName.trim();
    }
    if (query.environment) {
      filter.affectedEnvironments = query.environment.trim().toLowerCase();
    }
    if (query.from || query.to) {
      const range: Record<string, Date> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.lastSeenAt = range;
    }
    if (query.search && query.search.trim()) {
      const pattern = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [
        { name: pattern },
        { message: pattern },
        { title: pattern },
        { operationName: pattern },
        { fingerprint: pattern },
      ];
    }

    const sortDir: SortOrder = query.sortOrder === 'asc' ? 1 : -1;
    const sort: Record<string, SortOrder> = {
      [query.sortBy]: sortDir,
      _id: sortDir,
    };
    const skip = (query.page - 1) * query.limit;

    const [docs, total, services, environments] = await Promise.all([
      this.errorGroupModel
        .find(filter)
        .sort(sort)
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.errorGroupModel.countDocuments(filter).exec(),
      this.errorGroupModel.distinct('affectedServices', projectFilter).exec(),
      this.errorGroupModel.distinct('affectedEnvironments', projectFilter).exec(),
    ]);

    return {
      items: docs.map((d) => this.toView(d)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
      facets: {
        services: (services as string[]).filter(Boolean).sort(),
        environments: (environments as string[]).filter(Boolean).sort(),
      },
    };
  }

  private async assertOwnedGroup(
    ownerId: string,
    projectId: string,
    errorId: string,
  ): Promise<ErrorGroupDocument> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    if (!Types.ObjectId.isValid(errorId)) {
      throw new NotFoundException('Error group not found.');
    }
    const group = await this.errorGroupModel
      .findOne({
        _id: new Types.ObjectId(errorId),
        projectId: project._id,
      })
      .exec();
    if (!group) {
      throw new NotFoundException('Error group not found.');
    }
    return group;
  }

  async getDetail(ownerId: string, projectId: string, errorId: string) {
    const group = await this.assertOwnedGroup(ownerId, projectId, errorId);

    const [historyBuckets, recentOccurrences] = await Promise.all([
      this.occurrenceModel
        .aggregate<{ _id: string; count: number }>([
          { $match: { errorGroupId: group._id } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: '%Y-%m-%dT%H:00:00.000Z',
                  date: '$occurredAt',
                  timezone: 'UTC',
                },
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: 48 },
        ])
        .exec(),
      this.occurrenceModel
        .find({ errorGroupId: group._id })
        .sort({ occurredAt: -1 })
        .limit(10)
        .exec(),
    ]);

    return {
      error: this.toView(group),
      occurrenceHistory: historyBuckets.map((b) => ({
        timestamp: b._id,
        label: b._id.slice(11, 16),
        count: b.count,
      })),
      recentOccurrences: recentOccurrences.map((o) => ({
        eventId: o.eventId,
        traceId: o.traceId,
        serviceName: o.serviceName,
        environment: o.environment,
        occurredAt: o.occurredAt.toISOString(),
      })),
    };
  }

  async updateStatus(
    ownerId: string,
    errorId: string,
    dto: UpdateErrorStatusDto,
  ): Promise<ErrorGroupView> {
    const group = await this.assertOwnedGroup(ownerId, dto.projectId, errorId);
    group.status = dto.status;
    if (dto.status === 'resolved') {
      group.resolvedAt = new Date();
    } else if (dto.status === 'open') {
      group.resolvedAt = null;
    }
    const saved = await group.save();
    return this.toView(saved);
  }

  async getOccurrences(
    ownerId: string,
    errorId: string,
    query: ErrorTracesQueryDto,
  ) {
    const group = await this.assertOwnedGroup(ownerId, query.projectId, errorId);
    const filter = { errorGroupId: group._id };
    const skip = (query.page - 1) * query.limit;

    const [occurrences, total] = await Promise.all([
      this.occurrenceModel
        .find(filter)
        .sort({ occurredAt: -1, _id: -1 })
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.occurrenceModel.countDocuments(filter).exec(),
    ]);

    const eventIds = occurrences.map((o) => o.eventId);
    const spans =
      eventIds.length > 0
        ? await this.spanModel
            .find({
              projectId: group.projectId,
              eventId: { $in: eventIds },
            })
            .select(
              'eventId spanId traceId eventType operationName duration status request response error metadata',
            )
            .exec()
        : [];

    const spanByEventId = new Map(spans.map((s) => [s.eventId, s]));

    return {
      items: occurrences.map((o) => {
        const sp = spanByEventId.get(o.eventId);
        return {
          eventId: o.eventId,
          traceId: o.traceId,
          spanId: sp?.spanId ?? null,
          serviceName: o.serviceName,
          environment: o.environment,
          occurredAt: o.occurredAt.toISOString(),
          eventType: sp?.eventType ?? null,
          operationName: sp?.operationName ?? null,
          duration: typeof sp?.duration === 'number' ? sp.duration : null,
          request: sp?.request ?? null,
          response: sp?.response ?? null,
          error: sp?.error ?? null,
          metadata: sp?.metadata ?? null,
        };
      }),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async getAffectedTraces(
    ownerId: string,
    errorId: string,
    query: ErrorTracesQueryDto,
  ) {
    const group = await this.assertOwnedGroup(ownerId, query.projectId, errorId);

    const distinctTraceIds = (await this.occurrenceModel
      .distinct('traceId', { errorGroupId: group._id })
      .exec()) as string[];

    if (distinctTraceIds.length === 0) {
      return {
        items: [],
        meta: { page: query.page, limit: query.limit, total: 0, totalPages: 1 },
      };
    }

    const filter = {
      projectId: group.projectId,
      traceId: { $in: distinctTraceIds },
    };
    const skip = (query.page - 1) * query.limit;

    const [traces, total, latestErrorSpans] = await Promise.all([
      this.traceModel
        .find(filter)
        .sort({ startedAt: -1, _id: -1 })
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.traceModel.countDocuments(filter).exec(),
      this.spanModel
        .find({
          projectId: group.projectId,
          traceId: { $in: distinctTraceIds.slice(0, 100) },
          status: 'error',
        })
        .sort({ startedAt: -1 })
        .select({ traceId: 1, error: 1, operationName: 1 })
        .limit(100)
        .exec(),
    ]);

    const errorSpanByTrace = new Map<string, { name?: string; message?: string }>();
    for (const sp of latestErrorSpans) {
      if (!errorSpanByTrace.has(sp.traceId) && sp.error) {
        errorSpanByTrace.set(sp.traceId, {
          name: sp.error.name,
          message: sp.error.message,
        });
      }
    }

    return {
      items: traces.map((t) => ({
        id: t._id.toString(),
        traceId: t.traceId,
        serviceName: t.serviceName,
        environment: t.environment,
        operationName: t.operationName,
        httpMethod: t.httpMethod ?? null,
        statusCode: t.statusCode ?? null,
        startedAt: t.startedAt.toISOString(),
        duration: t.duration,
        status: t.status,
        errorCount: t.errorCount,
        errorSummary: errorSpanByTrace.get(t.traceId) ?? null,
      })),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }
}
