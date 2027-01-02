import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, Model, Types } from 'mongoose';
import { ProjectsService } from '../projects/projects.service.js';
import type { CreateSloTargetDto, UpdateSloTargetDto } from './dto/slos.dto.js';
import {
  SloTarget,
  SloTargetDocument,
  type SloWindow,
} from './schemas/slo-target.schema.js';

export function windowToMs(window: SloWindow): number {
  if (window === '24h') return 24 * 60 * 60 * 1000;
  if (window === '7d') return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

export function percentileFromSorted(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx]);
}

@Injectable()
export class SlosService {
  constructor(
    @InjectModel(SloTarget.name)
    private readonly sloModel: Model<SloTargetDocument>,
    private readonly projectsService: ProjectsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async create(userId: string, projectId: string, dto: CreateSloTargetDto) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (dto.type === 'availability' && dto.targetPercent === undefined) {
      throw new BadRequestException('targetPercent is required for availability SLOs.');
    }
    if (dto.type === 'latency' && dto.targetLatencyMs === undefined) {
      throw new BadRequestException('targetLatencyMs is required for latency SLOs.');
    }

    const doc = await this.sloModel.create({
      projectId: project._id,
      name: dto.name.trim(),
      description: (dto.description ?? '').trim(),
      type: dto.type,
      source: dto.source ?? 'traces',
      window: dto.window ?? '30d',
      serviceName: (dto.serviceName ?? '').trim(),
      syntheticCheckId: dto.syntheticCheckId
        ? new Types.ObjectId(dto.syntheticCheckId)
        : null,
      targetPercent: dto.type === 'availability' ? dto.targetPercent ?? 99.9 : null,
      targetLatencyMs: dto.type === 'latency' ? dto.targetLatencyMs ?? 500 : null,
      percentile: dto.percentile ?? 95,
      enabled: dto.enabled ?? true,
    });
    return this.evaluateTarget(doc);
  }

  async list(userId: string, projectId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    const docs = await this.sloModel
      .find({ projectId: project._id })
      .sort({ createdAt: -1 })
      .exec();
    const items = await Promise.all(docs.map((doc) => this.evaluateTarget(doc)));
    return {
      total: items.length,
      violated: items.filter((i) => i.evaluation.status === 'violated').length,
      compliant: items.filter((i) => i.evaluation.status === 'compliant').length,
      insufficientData: items.filter((i) => i.evaluation.status === 'insufficient_data')
        .length,
      items,
    };
  }

  async update(
    userId: string,
    projectId: string,
    sloId: string,
    dto: UpdateSloTargetDto,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(sloId)) {
      throw new NotFoundException('SLO target not found.');
    }
    const doc = await this.sloModel
      .findOne({ _id: new Types.ObjectId(sloId), projectId: project._id })
      .exec();
    if (!doc) throw new NotFoundException('SLO target not found.');

    if (dto.name !== undefined) doc.name = dto.name.trim();
    if (dto.description !== undefined) doc.description = dto.description.trim();
    if (dto.window !== undefined) doc.window = dto.window;
    if (dto.serviceName !== undefined) doc.serviceName = dto.serviceName.trim();
    if (dto.targetPercent !== undefined) doc.targetPercent = dto.targetPercent;
    if (dto.targetLatencyMs !== undefined) doc.targetLatencyMs = dto.targetLatencyMs;
    if (dto.percentile !== undefined) doc.percentile = dto.percentile;
    if (dto.enabled !== undefined) doc.enabled = dto.enabled;

    const saved = await doc.save();
    return this.evaluateTarget(saved);
  }

  async remove(userId: string, projectId: string, sloId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(sloId)) {
      throw new NotFoundException('SLO target not found.');
    }
    const res = await this.sloModel
      .deleteOne({ _id: new Types.ObjectId(sloId), projectId: project._id })
      .exec();
    if (res.deletedCount === 0) {
      throw new NotFoundException('SLO target not found.');
    }
    return { deleted: true, id: sloId };
  }

  private async computeExactPercentile(
    db: NonNullable<Connection['db']>,
    collectionName: string,
    filter: Record<string, unknown>,
    field: 'duration' | 'latencyMs',
    numericCount: number,
    p: number,
  ): Promise<number | null> {
    if (numericCount <= 0) return null;
    const skip = Math.min(
      numericCount - 1,
      Math.max(0, Math.ceil((p / 100) * numericCount) - 1),
    );
    const docs = await db
      .collection(collectionName)
      .aggregate<{ val: number }>(
        [
          { $match: { ...filter, [field]: { $type: 'number' } } },
          { $sort: { [field]: 1 } },
          { $skip: skip },
          { $limit: 1 },
          { $project: { _id: 0, val: `$${field}` } },
        ],
        { allowDiskUse: true },
      )
      .toArray();
    const val = docs[0]?.val;
    return typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : null;
  }

  async evaluateTarget(doc: SloTargetDocument) {
    const windowMs = windowToMs(doc.window);
    const since = new Date(Date.now() - windowMs);
    const db = this.connection?.db;
    const targetMs = doc.targetLatencyMs ?? 500;

    let totalSamples = 0;
    let goodSamples = 0;
    let badSamples = 0;
    let latencySampleCount = 0;
    let withinBudgetCount = 0;
    let earliestSampleAt: Date | null = null;
    let latestSampleAt: Date | null = null;
    let p50: number | null = null;
    let p95: number | null = null;
    let p99: number | null = null;

    if (db) {
      const isSynthetics = doc.source === 'synthetics';
      const collectionName = isSynthetics ? 'synthetic_check_results' : 'traces';
      const timeField = isSynthetics ? 'checkedAt' : 'startedAt';
      const latencyField: 'duration' | 'latencyMs' = isSynthetics
        ? 'latencyMs'
        : 'duration';

      const filter: Record<string, unknown> = isSynthetics
        ? {
            projectId: doc.projectId,
            checkedAt: { $gte: since },
            ...(doc.syntheticCheckId ? { checkId: doc.syntheticCheckId } : {}),
          }
        : {
            projectId: doc.projectId,
            startedAt: { $gte: since },
            ...(doc.serviceName ? { serviceName: doc.serviceName } : {}),
          };

      const isGoodExpr = isSynthetics
        ? { $eq: ['$success', true] }
        : {
            $not: [
              {
                $or: [
                  { $eq: ['$status', 'error'] },
                  {
                    $and: [
                      { $isNumber: '$statusCode' },
                      { $gte: ['$statusCode', 500] },
                    ],
                  },
                ],
              },
            ],
          };

      const isNumericLatencyExpr = { $isNumber: `$${latencyField}` };
      const isWithinLatencyBudgetExpr = {
        $and: [
          isNumericLatencyExpr,
          { $lte: [`$${latencyField}`, targetMs] },
        ],
      };

      const aggRows = await db
        .collection(collectionName)
        .aggregate<{
          totalSamples: number;
          goodSamples: number;
          badSamples: number;
          latencySampleCount: number;
          withinBudgetCount: number;
          earliestSampleAt: Date | null;
          latestSampleAt: Date | null;
        }>(
          [
            { $match: filter },
            {
              $group: {
                _id: null,
                totalSamples: { $sum: 1 },
                goodSamples: { $sum: { $cond: [isGoodExpr, 1, 0] } },
                badSamples: { $sum: { $cond: [isGoodExpr, 0, 1] } },
                latencySampleCount: {
                  $sum: { $cond: [isNumericLatencyExpr, 1, 0] },
                },
                withinBudgetCount: {
                  $sum: { $cond: [isWithinLatencyBudgetExpr, 1, 0] },
                },
                earliestSampleAt: { $min: `$${timeField}` },
                latestSampleAt: { $max: `$${timeField}` },
              },
            },
          ],
          { allowDiskUse: true },
        )
        .toArray();

      const summary = aggRows[0];
      if (summary) {
        totalSamples = summary.totalSamples;
        goodSamples = summary.goodSamples;
        badSamples = summary.badSamples;
        latencySampleCount = summary.latencySampleCount;
        withinBudgetCount = summary.withinBudgetCount;
        earliestSampleAt = summary.earliestSampleAt ?? null;
        latestSampleAt = summary.latestSampleAt ?? null;
      }

      if (latencySampleCount > 0) {
        [p50, p95, p99] = await Promise.all([
          this.computeExactPercentile(db, collectionName, filter, latencyField, latencySampleCount, 50),
          this.computeExactPercentile(db, collectionName, filter, latencyField, latencySampleCount, 95),
          this.computeExactPercentile(db, collectionName, filter, latencyField, latencySampleCount, 99),
        ]);
      }
    }

    let linkedIssues = 0;
    let linkedIncidents = 0;
    if (db) {
      const serviceFilter = doc.serviceName ? { serviceName: doc.serviceName } : {};
      const incidentFilter = doc.serviceName
        ? { affectedServices: doc.serviceName }
        : {};
      const [issuesCount, incidentsCount] = await Promise.all([
        db.collection('issues').countDocuments({
          projectId: doc.projectId,
          status: { $in: ['open', 'investigating', 'regressed'] },
          ...serviceFilter,
        }),
        db.collection('incidents').countDocuments({
          projectId: doc.projectId,
          status: { $in: ['open', 'investigating', 'identified', 'monitoring'] },
          ...incidentFilter,
        }),
      ]);
      linkedIssues = issuesCount;
      linkedIncidents = incidentsCount;
    }

    const baseTarget = {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      name: doc.name,
      description: doc.description,
      type: doc.type,
      source: doc.source,
      window: doc.window,
      serviceName: doc.serviceName,
      syntheticCheckId: doc.syntheticCheckId ? doc.syntheticCheckId.toString() : null,
      targetPercent: doc.targetPercent,
      targetLatencyMs: doc.targetLatencyMs,
      percentile: doc.percentile,
      enabled: doc.enabled,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };

    const observedSpanMs =
      earliestSampleAt && latestSampleAt
        ? Math.max(0, latestSampleAt.getTime() - earliestSampleAt.getTime())
        : 0;
    const windowCoveragePercent =
      totalSamples > 0
        ? Number(Math.min(100, (observedSpanMs / windowMs) * 100).toFixed(1))
        : 0;
    const isWindowIncomplete = totalSamples === 0 || observedSpanMs < windowMs * 0.9;

    if (totalSamples === 0 || (doc.type === 'latency' && latencySampleCount === 0)) {
      return {
        ...baseTarget,
        evaluation: {
          status: 'insufficient_data' as const,
          calculationMethod: 'mongodb_exact_aggregation' as const,
          isSampleCapped: false,
          totalSamples,
          goodSamples: doc.type === 'latency' ? 0 : goodSamples,
          badSamples: doc.type === 'latency' ? 0 : badSamples,
          actualPercent: null,
          actualLatencyMs: null,
          percentiles: { p50: null, p95: null, p99: null },
          errorBudgetRemainingPercent: null,
          errorBudgetConsumedPercent: null,
          burnRate: null,
          errorBudgetMinutesAllowed: null,
          errorBudgetMinutesRemaining: null,
          earliestSampleAt: earliestSampleAt ? earliestSampleAt.toISOString() : null,
          latestSampleAt: latestSampleAt ? latestSampleAt.toISOString() : null,
          windowCoveragePercent,
          isWindowIncomplete: true,
          linkedOpenIssues: linkedIssues,
          linkedActiveIncidents: linkedIncidents,
        },
      };
    }

    if (doc.type === 'availability') {
      const target = doc.targetPercent ?? 99.9;
      const actualRatio = goodSamples / totalSamples;
      const actualPercent = Number((actualRatio * 100).toFixed(4));
      const allowedErrorRate = Math.max(0, (100 - target) / 100);
      const actualErrorRate = Math.max(0, 1 - actualRatio);
      const windowMinutes = windowMs / 60_000;

      let consumedPct: number;
      let remainingPct: number;
      let burnRate: number | null;
      let errorBudgetMinutesAllowed: number;
      let errorBudgetMinutesRemaining: number;

      if (allowedErrorRate === 0) {
        consumedPct = badSamples > 0 ? 100 : 0;
        remainingPct = badSamples > 0 ? 0 : 100;
        burnRate = badSamples > 0 ? null : 0;
        errorBudgetMinutesAllowed = 0;
        errorBudgetMinutesRemaining = 0;
      } else {
        const rawBurn = actualErrorRate / allowedErrorRate;
        burnRate = Number(rawBurn.toFixed(2));
        consumedPct = Number(Math.min(100, rawBurn * 100).toFixed(2));
        remainingPct = Number(Math.max(0, 100 - consumedPct).toFixed(2));
        errorBudgetMinutesAllowed = Number((windowMinutes * allowedErrorRate).toFixed(2));
        errorBudgetMinutesRemaining = Number(
          Math.max(0, errorBudgetMinutesAllowed - windowMinutes * actualErrorRate).toFixed(2),
        );
      }

      const status =
        actualPercent >= target
          ? consumedPct >= 75
            ? 'at_risk'
            : 'compliant'
          : 'violated';

      return {
        ...baseTarget,
        evaluation: {
          status: status as 'compliant' | 'at_risk' | 'violated',
          calculationMethod: 'mongodb_exact_aggregation' as const,
          isSampleCapped: false,
          totalSamples,
          goodSamples,
          badSamples,
          actualPercent,
          actualLatencyMs: p95,
          percentiles: { p50, p95, p99 },
          errorBudgetRemainingPercent: remainingPct,
          errorBudgetConsumedPercent: consumedPct,
          burnRate,
          errorBudgetMinutesAllowed,
          errorBudgetMinutesRemaining,
          earliestSampleAt: earliestSampleAt ? earliestSampleAt.toISOString() : null,
          latestSampleAt: latestSampleAt ? latestSampleAt.toISOString() : null,
          windowCoveragePercent,
          isWindowIncomplete,
          linkedOpenIssues: linkedIssues,
          linkedActiveIncidents: linkedIncidents,
        },
      };
    }

    const actualLatencyMs =
      doc.percentile === 50 ? p50 : doc.percentile === 99 ? p99 : p95;
    const actualPercent = Number(
      ((withinBudgetCount / latencySampleCount) * 100).toFixed(2),
    );
    const status =
      actualLatencyMs !== null && actualLatencyMs <= targetMs
        ? actualLatencyMs >= targetMs * 0.85
          ? 'at_risk'
          : 'compliant'
        : 'violated';

    return {
      ...baseTarget,
      evaluation: {
        status: status as 'compliant' | 'at_risk' | 'violated',
        calculationMethod: 'mongodb_exact_aggregation' as const,
        isSampleCapped: false,
        totalSamples: latencySampleCount,
        goodSamples: withinBudgetCount,
        badSamples: Math.max(0, latencySampleCount - withinBudgetCount),
        actualPercent,
        actualLatencyMs,
        percentiles: { p50, p95, p99 },
        errorBudgetRemainingPercent: null,
        errorBudgetConsumedPercent: null,
        burnRate: null,
        errorBudgetMinutesAllowed: null,
        errorBudgetMinutesRemaining: null,
        earliestSampleAt: earliestSampleAt ? earliestSampleAt.toISOString() : null,
        latestSampleAt: latestSampleAt ? latestSampleAt.toISOString() : null,
        windowCoveragePercent,
        isWindowIncomplete,
        linkedOpenIssues: linkedIssues,
        linkedActiveIncidents: linkedIncidents,
      },
    };
  }
}
