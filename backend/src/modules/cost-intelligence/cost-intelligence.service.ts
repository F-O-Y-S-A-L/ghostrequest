import {
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, Model, Types } from 'mongoose';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  RecordAiUsageDto,
  UpsertAiPricingConfigDto,
} from './dto/cost-intelligence.dto.js';
import {
  AiPricingConfig,
  AiPricingConfigDocument,
} from './schemas/ai-pricing-config.schema.js';
import {
  AiUsageRecord,
  AiUsageRecordDocument,
} from './schemas/ai-usage-record.schema.js';

interface UsageEntry {
  provider: string;
  model: string;
  serviceName: string;
  inputTokens: number;
  outputTokens: number;
  actualCostUsd: number | null;
  source: 'investigation' | 'recorded';
  timestamp: Date;
}

@Injectable()
export class CostIntelligenceService {
  constructor(
    @InjectModel(AiUsageRecord.name)
    private readonly usageModel: Model<AiUsageRecordDocument>,
    @InjectModel(AiPricingConfig.name)
    private readonly pricingModel: Model<AiPricingConfigDocument>,
    private readonly projectsService: ProjectsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async recordUsage(
    userId: string,
    projectId: string,
    dto: RecordAiUsageDto,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    const saved = await this.usageModel.create({
      projectId: project._id,
      serviceName: (dto.serviceName ?? 'unknown').trim(),
      provider: dto.provider.trim().toLowerCase(),
      model: dto.model.trim(),
      inputTokens: Math.max(0, Math.round(dto.inputTokens)),
      outputTokens: Math.max(0, Math.round(dto.outputTokens)),
      actualCostUsd: dto.actualCostUsd ?? null,
      externalRequestId: dto.externalRequestId?.trim() || null,
      recordedAt: dto.recordedAt ? new Date(dto.recordedAt) : new Date(),
    });
    return {
      id: saved._id.toString(),
      projectId: saved.projectId.toString(),
      serviceName: saved.serviceName,
      provider: saved.provider,
      model: saved.model,
      inputTokens: saved.inputTokens,
      outputTokens: saved.outputTokens,
      actualCostUsd: saved.actualCostUsd,
      recordedAt: saved.recordedAt.toISOString(),
    };
  }

  async upsertPricing(
    userId: string,
    projectId: string,
    dto: UpsertAiPricingConfigDto,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'ADMIN',
    );
    const provider = dto.provider.trim().toLowerCase();
    const model = dto.model.trim();
    const saved = await this.pricingModel
      .findOneAndUpdate(
        { projectId: project._id, provider, model },
        {
          $set: {
            inputUsdPerMillion: dto.inputUsdPerMillion,
            outputUsdPerMillion: dto.outputUsdPerMillion,
            sourceLabel: (dto.sourceLabel ?? 'User configured').trim(),
          },
        },
        { new: true, upsert: true },
      )
      .exec();
    return {
      id: saved._id.toString(),
      provider: saved.provider,
      model: saved.model,
      inputUsdPerMillion: saved.inputUsdPerMillion,
      outputUsdPerMillion: saved.outputUsdPerMillion,
      sourceLabel: saved.sourceLabel,
    };
  }

  async deletePricing(userId: string, projectId: string, configId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'ADMIN',
    );
    if (!Types.ObjectId.isValid(configId)) {
      throw new NotFoundException('Pricing config not found.');
    }
    const res = await this.pricingModel
      .deleteOne({ _id: new Types.ObjectId(configId), projectId: project._id })
      .exec();
    if (res.deletedCount === 0) {
      throw new NotFoundException('Pricing config not found.');
    }
    return { deleted: true, id: configId };
  }

  async getSummary(userId: string, projectId: string, days = 30) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    const safeDays = Math.max(1, Math.min(days, 365));
    const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);

    const [recordedDocs, pricingDocs, investigations] = await Promise.all([
      this.usageModel
        .find({ projectId: project._id, recordedAt: { $gte: since } })
        .sort({ recordedAt: -1 })
        .limit(5000)
        .exec(),
      this.pricingModel.find({ projectId: project._id }).sort({ provider: 1, model: 1 }).exec(),
      this.connection?.db
        ? this.connection.db
            .collection<{
              provider?: string;
              model?: string;
              inputTokensEstimate?: number;
              outputTokensEstimate?: number;
              completedAt?: Date;
              createdAt?: Date;
              status?: string;
            }>('issue_investigations')
            .find({
              projectId: project._id,
              status: 'completed',
              createdAt: { $gte: since },
            })
            .limit(5000)
            .toArray()
        : Promise.resolve([]),
    ]);

    const pricingMap = new Map<string, AiPricingConfigDocument>();
    for (const p of pricingDocs) {
      pricingMap.set(`${p.provider.toLowerCase()}::${p.model}`, p);
    }

    const entries: UsageEntry[] = [];
    for (const r of recordedDocs) {
      entries.push({
        provider: r.provider.toLowerCase(),
        model: r.model,
        serviceName: r.serviceName || 'unknown',
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        actualCostUsd: r.actualCostUsd,
        source: 'recorded',
        timestamp: r.recordedAt,
      });
    }
    for (const inv of investigations) {
      const inTok = inv.inputTokensEstimate ?? 0;
      const outTok = inv.outputTokensEstimate ?? 0;
      if (inTok === 0 && outTok === 0) continue;
      entries.push({
        provider: (inv.provider ?? 'unknown').toLowerCase(),
        model: inv.model ?? 'unknown',
        serviceName: 'ai-investigation',
        inputTokens: inTok,
        outputTokens: outTok,
        actualCostUsd: null,
        source: 'investigation',
        timestamp: inv.completedAt ?? inv.createdAt ?? new Date(),
      });
    }

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalActualCostUsd = 0;
    let hasActualCost = false;
    let totalEstimatedCostUsd = 0;
    let hasEstimatedCost = false;
    let unpricedTokens = 0;

    const byModelMap = new Map<
      string,
      {
        provider: string;
        model: string;
        requests: number;
        inputTokens: number;
        outputTokens: number;
        actualCostUsd: number | null;
        estimatedCostUsd: number | null;
        pricingConfigured: boolean;
      }
    >();
    const byServiceMap = new Map<
      string,
      { serviceName: string; requests: number; totalTokens: number }
    >();
    const dailyMap = new Map<
      string,
      { date: string; inputTokens: number; outputTokens: number; requests: number }
    >();

    for (const e of entries) {
      totalInputTokens += e.inputTokens;
      totalOutputTokens += e.outputTokens;
      const modelKey = `${e.provider}::${e.model}`;
      const price = pricingMap.get(modelKey);

      let entryEst: number | null = null;
      if (price) {
        entryEst =
          (e.inputTokens / 1_000_000) * price.inputUsdPerMillion +
          (e.outputTokens / 1_000_000) * price.outputUsdPerMillion;
        totalEstimatedCostUsd += entryEst;
        hasEstimatedCost = true;
      } else if (e.actualCostUsd === null) {
        unpricedTokens += e.inputTokens + e.outputTokens;
      }

      if (e.actualCostUsd !== null) {
        totalActualCostUsd += e.actualCostUsd;
        hasActualCost = true;
      }

      const mb = byModelMap.get(modelKey) ?? {
        provider: e.provider,
        model: e.model,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        actualCostUsd: null,
        estimatedCostUsd: null,
        pricingConfigured: Boolean(price),
      };
      mb.requests += 1;
      mb.inputTokens += e.inputTokens;
      mb.outputTokens += e.outputTokens;
      if (e.actualCostUsd !== null) {
        mb.actualCostUsd = (mb.actualCostUsd ?? 0) + e.actualCostUsd;
      }
      if (entryEst !== null) {
        mb.estimatedCostUsd = (mb.estimatedCostUsd ?? 0) + entryEst;
      }
      byModelMap.set(modelKey, mb);

      const sb = byServiceMap.get(e.serviceName) ?? {
        serviceName: e.serviceName,
        requests: 0,
        totalTokens: 0,
      };
      sb.requests += 1;
      sb.totalTokens += e.inputTokens + e.outputTokens;
      byServiceMap.set(e.serviceName, sb);

      const dayKey = e.timestamp.toISOString().slice(0, 10);
      const dbBucket = dailyMap.get(dayKey) ?? {
        date: dayKey,
        inputTokens: 0,
        outputTokens: 0,
        requests: 0,
      };
      dbBucket.inputTokens += e.inputTokens;
      dbBucket.outputTokens += e.outputTokens;
      dbBucket.requests += 1;
      dailyMap.set(dayKey, dbBucket);
    }

    const dailyTrend = Array.from(dailyMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const warnings: string[] = [];
    if (dailyTrend.length >= 4) {
      const latest = dailyTrend[dailyTrend.length - 1];
      const previous = dailyTrend.slice(0, -1);
      const avgPrev =
        previous.reduce((acc, d) => acc + d.inputTokens + d.outputTokens, 0) /
        previous.length;
      const latestTotal = latest.inputTokens + latest.outputTokens;
      if (avgPrev > 0 && latestTotal > avgPrev * 2.5) {
        warnings.push(
          `Token usage on ${latest.date} (${latestTotal.toLocaleString()}) is ${(latestTotal / avgPrev).toFixed(1)}x the prior daily average.`,
        );
      }
    }

    return {
      windowDays: safeDays,
      hasData: entries.length > 0,
      totalRequests: entries.length,
      totalInputTokens,
      totalOutputTokens,
      totalTokens: totalInputTokens + totalOutputTokens,
      actualCostUsd: hasActualCost ? Number(totalActualCostUsd.toFixed(6)) : null,
      estimatedCostUsd: hasEstimatedCost ? Number(totalEstimatedCostUsd.toFixed(6)) : null,
      unpricedTokens,
      byModel: Array.from(byModelMap.values()).map((m) => ({
        ...m,
        actualCostUsd: m.actualCostUsd !== null ? Number(m.actualCostUsd.toFixed(6)) : null,
        estimatedCostUsd:
          m.estimatedCostUsd !== null ? Number(m.estimatedCostUsd.toFixed(6)) : null,
      })),
      byService: Array.from(byServiceMap.values()).sort(
        (a, b) => b.totalTokens - a.totalTokens,
      ),
      dailyTrend,
      warnings,
      pricingConfigs: pricingDocs.map((p) => ({
        id: p._id.toString(),
        provider: p.provider,
        model: p.model,
        inputUsdPerMillion: p.inputUsdPerMillion,
        outputUsdPerMillion: p.outputUsdPerMillion,
        sourceLabel: p.sourceLabel,
      })),
    };
  }
}
