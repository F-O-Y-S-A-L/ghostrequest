import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, Model, Types } from 'mongoose';
import { CostIntelligenceService } from '../cost-intelligence/cost-intelligence.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SyntheticsService } from '../synthetics/synthetics.service.js';
import type { CreateDashboardDto, UpdateDashboardDto } from './dto/dashboards.dto.js';
import {
  CustomDashboard,
  CustomDashboardDocument,
  type DashboardTimeRange,
  type DashboardWidgetConfig,
} from './schemas/custom-dashboard.schema.js';

function rangeToMs(range: DashboardTimeRange): number {
  if (range === '7d') return 7 * 24 * 60 * 60 * 1000;
  if (range === '30d') return 30 * 24 * 60 * 60 * 1000;
  return 24 * 60 * 60 * 1000;
}

@Injectable()
export class DashboardsService {
  constructor(
    @InjectModel(CustomDashboard.name)
    private readonly dashboardModel: Model<CustomDashboardDocument>,
    private readonly projectsService: ProjectsService,
    @Optional() private readonly syntheticsService?: SyntheticsService,
    @Optional() private readonly costService?: CostIntelligenceService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  private toView(doc: CustomDashboardDocument) {
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      createdBy: doc.createdBy.toString(),
      name: doc.name,
      description: doc.description,
      timeRange: doc.timeRange,
      widgets: [...(doc.widgets ?? [])].sort((a, b) => a.order - b.order),
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  async create(userId: string, projectId: string, dto: CreateDashboardDto) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    const created = await this.dashboardModel.create({
      projectId: project._id,
      createdBy: new Types.ObjectId(userId),
      name: dto.name.trim(),
      description: (dto.description ?? '').trim(),
      timeRange: dto.timeRange ?? '24h',
      widgets: dto.widgets ?? [],
    });
    return this.toView(created);
  }

  async list(userId: string, projectId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    const docs = await this.dashboardModel
      .find({ projectId: project._id })
      .sort({ updatedAt: -1 })
      .exec();
    return { items: docs.map((d) => this.toView(d)) };
  }

  async update(
    userId: string,
    projectId: string,
    dashboardId: string,
    dto: UpdateDashboardDto,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(dashboardId)) {
      throw new NotFoundException('Dashboard not found.');
    }
    const doc = await this.dashboardModel
      .findOne({ _id: new Types.ObjectId(dashboardId), projectId: project._id })
      .exec();
    if (!doc) throw new NotFoundException('Dashboard not found.');

    if (dto.name !== undefined) doc.name = dto.name.trim();
    if (dto.description !== undefined) doc.description = dto.description.trim();
    if (dto.timeRange !== undefined) doc.timeRange = dto.timeRange;
    if (dto.widgets !== undefined) {
      doc.widgets = dto.widgets.map((w, idx) => ({ ...w, order: w.order ?? idx }));
    }

    const saved = await doc.save();
    return this.toView(saved);
  }

  async remove(userId: string, projectId: string, dashboardId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(dashboardId)) {
      throw new NotFoundException('Dashboard not found.');
    }
    const res = await this.dashboardModel
      .deleteOne({ _id: new Types.ObjectId(dashboardId), projectId: project._id })
      .exec();
    if (res.deletedCount === 0) {
      throw new NotFoundException('Dashboard not found.');
    }
    return { deleted: true, id: dashboardId };
  }

  async getData(userId: string, projectId: string, dashboardId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    if (!Types.ObjectId.isValid(dashboardId)) {
      throw new NotFoundException('Dashboard not found.');
    }
    const doc = await this.dashboardModel
      .findOne({ _id: new Types.ObjectId(dashboardId), projectId: project._id })
      .exec();
    if (!doc) throw new NotFoundException('Dashboard not found.');

    const since = new Date(Date.now() - rangeToMs(doc.timeRange));
    const days = doc.timeRange === '30d' ? 30 : doc.timeRange === '7d' ? 7 : 1;
    const db = this.connection?.db;
    const widgets = [...(doc.widgets ?? [])].sort((a, b) => a.order - b.order);

    const results: Record<string, unknown> = {};
    for (const widget of widgets) {
      results[widget.id] = await this.resolveWidget(
        userId,
        projectId,
        project._id,
        widget,
        since,
        days,
        db,
      );
    }

    return {
      dashboard: this.toView(doc),
      generatedAt: new Date().toISOString(),
      widgetData: results,
    };
  }

  private async resolveWidget(
    userId: string,
    projectId: string,
    projectObjId: Types.ObjectId,
    widget: DashboardWidgetConfig,
    since: Date,
    days: number,
    db?: Connection['db'],
  ): Promise<unknown> {
    if (!db) return { status: 'no_data' };
    const serviceMatch = widget.serviceName?.trim()
      ? { serviceName: widget.serviceName.trim() }
      : {};

    switch (widget.type) {
      case 'errors': {
        const [total, recent] = await Promise.all([
          db.collection('error_groups').countDocuments({
            projectId: projectObjId,
            lastSeenAt: { $gte: since },
            ...serviceMatch,
          }),
          db
            .collection('error_groups')
            .find({
              projectId: projectObjId,
              lastSeenAt: { $gte: since },
              ...serviceMatch,
            })
            .sort({ occurrenceCount: -1 })
            .limit(5)
            .toArray(),
        ]);
        return {
          total,
          topErrors: recent.map((e) => ({
            id: String(e._id),
            name: String(e.errorName ?? e.name ?? 'Error'),
            message: String(e.message ?? '').slice(0, 140),
            occurrences: Number(e.occurrenceCount ?? 0),
          })),
        };
      }
      case 'traces':
      case 'throughput': {
        const rows = await db
          .collection('traces')
          .aggregate<{ _id: string; count: number; errors: number }>([
            { $match: { projectId: projectObjId, startedAt: { $gte: since }, ...serviceMatch } },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: days === 1 ? '%Y-%m-%dT%H:00Z' : '%Y-%m-%d',
                    date: '$startedAt',
                  },
                },
                count: { $sum: 1 },
                errors: {
                  $sum: {
                    $cond: [{ $eq: ['$status', 'error'] }, 1, 0],
                  },
                },
              },
            },
            { $sort: { _id: 1 } },
          ])
          .toArray();
        const total = rows.reduce((acc, r) => acc + r.count, 0);
        const errors = rows.reduce((acc, r) => acc + r.errors, 0);
        return { total, errors, series: rows.map((r) => ({ bucket: r._id, count: r.count, errors: r.errors })) };
      }
      case 'api_performance': {
        const rows = await db
          .collection<{ duration?: number; operationName?: string }>('traces')
          .find(
            { projectId: projectObjId, startedAt: { $gte: since }, ...serviceMatch },
            { projection: { duration: 1, operationName: 1 } },
          )
          .limit(2000)
          .toArray();
        const durations = rows
          .map((r) => r.duration)
          .filter((d): d is number => typeof d === 'number')
          .sort((a, b) => a - b);
        const pct = (p: number) =>
          durations.length > 0
            ? Math.round(durations[Math.min(durations.length - 1, Math.ceil((p / 100) * durations.length) - 1)])
            : null;
        return {
          samples: durations.length,
          p50: pct(50),
          p95: pct(95),
          p99: pct(99),
          avgMs:
            durations.length > 0
              ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
              : null,
        };
      }
      case 'service_health': {
        const rows = await db
          .collection('traces')
          .aggregate<{ _id: string; total: number; errors: number; avgMs: number }>([
            { $match: { projectId: projectObjId, startedAt: { $gte: since } } },
            {
              $group: {
                _id: '$serviceName',
                total: { $sum: 1 },
                errors: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
                avgMs: { $avg: '$duration' },
              },
            },
            { $sort: { total: -1 } },
            { $limit: 10 },
          ])
          .toArray();
        return {
          services: rows.map((r) => ({
            serviceName: r._id || 'unknown',
            total: r.total,
            errorRate: r.total > 0 ? Number(((r.errors / r.total) * 100).toFixed(2)) : 0,
            avgLatencyMs: Math.round(r.avgMs ?? 0),
          })),
        };
      }
      case 'uptime': {
        if (!this.syntheticsService) return { overallStatus: 'insufficient_data', totalChecks: 0 };
        const summary = await this.syntheticsService.getUptimeSummary(userId, projectId);
        return {
          overallStatus: summary.overallStatus,
          overallUptime24h: summary.overallUptime24h,
          totalChecks: summary.totalChecks,
        };
      }
      case 'incidents': {
        const rows = await db
          .collection('incidents')
          .find({
            projectId: projectObjId,
            status: { $in: ['open', 'investigating', 'identified', 'monitoring'] },
          })
          .sort({ detectedAt: -1 })
          .limit(6)
          .toArray();
        return {
          activeCount: rows.length,
          items: rows.map((i) => ({
            id: String(i._id),
            title: String(i.title ?? 'Incident'),
            severity: String(i.severity ?? 'medium'),
            status: String(i.status ?? 'open'),
          })),
        };
      }
      case 'ai_cost': {
        if (!this.costService) return { hasData: false, totalTokens: 0 };
        const summary = await this.costService.getSummary(userId, projectId, days);
        return {
          hasData: summary.hasData,
          totalTokens: summary.totalTokens,
          actualCostUsd: summary.actualCostUsd,
          estimatedCostUsd: summary.estimatedCostUsd,
          unpricedTokens: summary.unpricedTokens,
        };
      }
      default:
        return { status: 'unsupported' };
    }
  }
}
