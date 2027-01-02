import { randomUUID } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  Model,
  Types,
  type Connection,
  type PipelineStage,
} from 'mongoose';
import {
  ErrorGroup,
  ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  ErrorOccurrenceDocument,
} from '../errors/schemas/error-occurrence.schema.js';
import { LogEntry, LogEntryDocument } from '../logs/schemas/log-entry.schema.js';
import { LiveEventsService } from '../observability/live-events.service.js';
import { Span, SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceDocument } from '../telemetry/schemas/trace.schema.js';
import {
  buildIssueFingerprint,
  calculateIssuePriority,
  classifyIssueCategory,
  computeConfidence,
  computePercentChange,
  extractDeploymentCorrelation,
} from './issue-intelligence.util.js';
import {
  DetectionRule,
  DetectionRuleDocument,
  type DetectionRuleType,
  type DetectionThresholds,
} from './schemas/detection-rule.schema.js';
import {
  Issue,
  IssueDocument,
  type IssueCategory,
  type IssueDeploymentCorrelation,
  type IssueEvidence,
  type IssueTelemetryRef,
  type IssueType,
} from './schemas/issue.schema.js';

export interface DetectionRunSummary {
  evaluatedRules: number;
  skippedLockedRules: number;
  skippedIntervalRules: number;
  issuesCreated: number;
  issuesUpdated: number;
  issuesReopened: number;
  ranAt: string;
}

interface CandidateIssue {
  issueType: IssueType;
  category: IssueCategory;
  fingerprintKey: string;
  title: string;
  summary: string;
  environment: string;
  serviceName: string | null;
  endpoint: string | null;
  affectedServices: string[];
  occurrenceCount: number;
  isUserFacing: boolean;
  errorRatePercent: number | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  linkedErrorGroupIds: string[];
  sampleTraceIds: string[];
  deploymentCorrelation: IssueDeploymentCorrelation | null;
  evidence: IssueEvidence;
  isRegression?: boolean;
}

interface DefaultRuleSpec {
  name: string;
  description: string;
  ruleType: DetectionRuleType;
  evaluationWindowMinutes: number;
  baselineWindowMinutes: number;
  evaluationIntervalMinutes: number;
  cooldownMinutes: number;
  thresholds: DetectionThresholds;
}

export const DEFAULT_DETECTION_RULES: DefaultRuleSpec[] = [
  {
    name: 'Smart Error Classification',
    description:
      'Converts grouped runtime failures into classified issues using error name, stack traces, span context, and logs.',
    ruleType: 'error_classification',
    evaluationWindowMinutes: 60,
    baselineWindowMinutes: 1440,
    evaluationIntervalMinutes: 5,
    cooldownMinutes: 30,
    thresholds: { minErrorCount: 1 },
  },
  {
    name: 'Error Spike Detection',
    description:
      'Detects sudden increases in repeated errors compared to the historical occurrence frequency baseline.',
    ruleType: 'error_spike',
    evaluationWindowMinutes: 15,
    baselineWindowMinutes: 360,
    evaluationIntervalMinutes: 5,
    cooldownMinutes: 30,
    thresholds: { spikeMultiplier: 3, minErrorCount: 5 },
  },
  {
    name: 'Latency Anomaly Detection',
    description:
      'Flags endpoints whose P95 latency materially exceeds the historical baseline window.',
    ruleType: 'latency_anomaly',
    evaluationWindowMinutes: 15,
    baselineWindowMinutes: 360,
    evaluationIntervalMinutes: 5,
    cooldownMinutes: 30,
    thresholds: { latencyMultiplier: 2, latencyThresholdMs: 400, minSampleCount: 10 },
  },
  {
    name: 'Abnormal Error Rate Detection',
    description:
      'Detects abnormal spikes in service error rate compared with baseline performance.',
    ruleType: 'error_rate_anomaly',
    evaluationWindowMinutes: 15,
    baselineWindowMinutes: 360,
    evaluationIntervalMinutes: 5,
    cooldownMinutes: 30,
    thresholds: { errorRatePercent: 5, errorRateMultiplier: 2, minSampleCount: 10 },
  },
  {
    name: 'Request Volume Anomaly',
    description:
      'Detects unusual traffic surges or drops relative to baseline requests per minute.',
    ruleType: 'volume_anomaly',
    evaluationWindowMinutes: 15,
    baselineWindowMinutes: 360,
    evaluationIntervalMinutes: 5,
    cooldownMinutes: 60,
    thresholds: { volumeChangePercent: 100, minSampleCount: 20 },
  },
  {
    name: 'Database Performance Degradation',
    description:
      'Monitors db.query spans for slowdowns or elevated failure rates against baseline.',
    ruleType: 'db_degradation',
    evaluationWindowMinutes: 15,
    baselineWindowMinutes: 360,
    evaluationIntervalMinutes: 5,
    cooldownMinutes: 30,
    thresholds: { latencyMultiplier: 2, latencyThresholdMs: 150, minSampleCount: 5 },
  },
  {
    name: 'Regression Detection',
    description:
      'Detects newly introduced errors and endpoints whose latency or error rate regressed compared to the previous window, correlating deployment metadata when present.',
    ruleType: 'regression',
    evaluationWindowMinutes: 60,
    baselineWindowMinutes: 360,
    evaluationIntervalMinutes: 10,
    cooldownMinutes: 60,
    thresholds: {
      latencyMultiplier: 1.5,
      errorRatePercent: 3,
      minSampleCount: 10,
      minErrorCount: 2,
    },
  },
  {
    name: 'Smart Early Warnings',
    description:
      'Surfaces repeated slow requests, external API failures, approaching thresholds, and MongoDB connection pool pressure.',
    ruleType: 'smart_warning',
    evaluationWindowMinutes: 15,
    baselineWindowMinutes: 360,
    evaluationIntervalMinutes: 5,
    cooldownMinutes: 45,
    thresholds: {
      slowRequestCount: 5,
      externalApiFailureCount: 3,
      latencyThresholdMs: 500,
      errorRatePercent: 5,
      warningThresholdRatio: 0.8,
      dbPoolUtilizationRatio: 0.8,
    },
  },
];

const LOCK_TTL_MS = 2 * 60_000;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

@Injectable()
export class IssueDetectionService {
  private readonly logger = new Logger(IssueDetectionService.name);
  private readonly inProcessLocks = new Set<string>();
  private readonly instanceId = `det_${randomUUID().slice(0, 8)}`;

  constructor(
    @InjectModel(Issue.name) private readonly issueModel: Model<IssueDocument>,
    @InjectModel(DetectionRule.name)
    private readonly ruleModel: Model<DetectionRuleDocument>,
    @InjectModel(Trace.name) private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name) private readonly spanModel: Model<SpanDocument>,
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    @InjectModel(ErrorOccurrence.name)
    private readonly occurrenceModel: Model<ErrorOccurrenceDocument>,
    @InjectModel(LogEntry.name) private readonly logModel: Model<LogEntryDocument>,
    @Optional() @InjectConnection() private readonly connection?: Connection,
    @Optional() private readonly liveEventsService?: LiveEventsService,
  ) {}

  async ensureDefaultRules(
    projectId: Types.ObjectId,
    ownerId: Types.ObjectId,
  ): Promise<void> {
    const existingCount = await this.ruleModel.countDocuments({ projectId }).exec();
    if (existingCount > 0) return;

    try {
      await this.ruleModel.insertMany(
        DEFAULT_DETECTION_RULES.map((spec) => ({
          projectId,
          ownerId,
          name: spec.name,
          description: spec.description,
          ruleType: spec.ruleType,
          enabled: true,
          environment: null,
          serviceName: null,
          evaluationWindowMinutes: spec.evaluationWindowMinutes,
          baselineWindowMinutes: spec.baselineWindowMinutes,
          evaluationIntervalMinutes: spec.evaluationIntervalMinutes,
          cooldownMinutes: spec.cooldownMinutes,
          thresholds: spec.thresholds,
          lastEvaluatedAt: null,
          lastTriggeredAt: null,
          lockOwner: null,
          lockExpiresAt: null,
        })),
        { ordered: false },
      );
    } catch {
      // Safe under concurrent initialization races.
    }
  }

  async runForProject(params: {
    projectId: Types.ObjectId;
    ownerId: Types.ObjectId;
    now?: Date;
    force?: boolean;
    environment?: string;
    slowThresholdMs?: number;
  }): Promise<DetectionRunSummary> {
    const now = params.now ?? new Date();
    await this.ensureDefaultRules(params.projectId, params.ownerId);

    const rules = await this.ruleModel
      .find({ projectId: params.projectId, enabled: true })
      .exec();

    return this.evaluateRules(rules, {
      now,
      force: Boolean(params.force),
      environmentOverride: params.environment?.trim().toLowerCase() || undefined,
      slowThresholdMs: params.slowThresholdMs ?? 500,
    });
  }

  async runAllEnabledRules(now = new Date()): Promise<DetectionRunSummary> {
    const rules = await this.ruleModel.find({ enabled: true }).exec();
    if (rules.length === 0) {
      return {
        evaluatedRules: 0,
        skippedLockedRules: 0,
        skippedIntervalRules: 0,
        issuesCreated: 0,
        issuesUpdated: 0,
        issuesReopened: 0,
        ranAt: now.toISOString(),
      };
    }

    let activeRules = rules;
    if (this.connection?.db) {
      const ownerIds = [...new Set(rules.map((r) => r.ownerId.toString()))]
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id));
      if (ownerIds.length > 0) {
        const inactive = await this.connection.db
          .collection<{ _id: Types.ObjectId }>('users')
          .find(
            {
              _id: { $in: ownerIds },
              accountStatus: { $in: ['pending_deletion', 'deleting'] },
            },
            { projection: { _id: 1 } },
          )
          .toArray();
        const inactiveSet = new Set(inactive.map((u) => u._id.toString()));
        activeRules = rules.filter((r) => !inactiveSet.has(r.ownerId.toString()));
      }
    }

    return this.evaluateRules(activeRules, {
      now,
      force: false,
      slowThresholdMs: 500,
    });
  }

  private async evaluateRules(
    rules: DetectionRuleDocument[],
    opts: {
      now: Date;
      force: boolean;
      environmentOverride?: string;
      slowThresholdMs: number;
    },
  ): Promise<DetectionRunSummary> {
    const summary: DetectionRunSummary = {
      evaluatedRules: 0,
      skippedLockedRules: 0,
      skippedIntervalRules: 0,
      issuesCreated: 0,
      issuesUpdated: 0,
      issuesReopened: 0,
      ranAt: opts.now.toISOString(),
    };

    for (const rule of rules) {
      const intervalMs = Math.max(1, rule.evaluationIntervalMinutes) * 60_000;
      if (
        !opts.force &&
        rule.lastEvaluatedAt &&
        opts.now.getTime() - rule.lastEvaluatedAt.getTime() < intervalMs
      ) {
        summary.skippedIntervalRules += 1;
        continue;
      }

      const memLockKey = `${rule.projectId.toString()}:${rule._id.toString()}`;
      if (this.inProcessLocks.has(memLockKey)) {
        summary.skippedLockedRules += 1;
        continue;
      }

      const lockToken = `${this.instanceId}:${randomUUID().slice(0, 8)}`;
      const lockExpiresAt = new Date(opts.now.getTime() + LOCK_TTL_MS);
      const locked = await this.ruleModel
        .findOneAndUpdate(
          {
            _id: rule._id,
            enabled: true,
            $or: [{ lockExpiresAt: null }, { lockExpiresAt: { $lte: opts.now } }],
          },
          {
            $set: { lockOwner: lockToken, lockExpiresAt },
          },
          { new: true },
        )
        .exec();

      if (!locked) {
        summary.skippedLockedRules += 1;
        continue;
      }

      this.inProcessLocks.add(memLockKey);
      let triggered = false;
      try {
        summary.evaluatedRules += 1;
        const targetEnvs = await this.resolveEnvironments(
          locked,
          opts.now,
          opts.environmentOverride,
        );

        for (const env of targetEnvs) {
          const candidates = await this.executeDetector(
            locked,
            env,
            opts.now,
            opts.slowThresholdMs,
          );
          for (const candidate of candidates) {
            const outcome = await this.upsertIssue(locked, candidate, opts.now);
            if (outcome === 'created') {
              summary.issuesCreated += 1;
              triggered = true;
            } else if (outcome === 'reopened') {
              summary.issuesReopened += 1;
              triggered = true;
            } else if (outcome === 'updated') {
              summary.issuesUpdated += 1;
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown detection error';
        this.logger.error(`Detection rule ${locked._id.toString()} (${locked.ruleType}) failed: ${msg}`);
      } finally {
        await this.ruleModel
          .updateOne(
            { _id: locked._id, lockOwner: lockToken },
            {
              $set: {
                lastEvaluatedAt: opts.now,
                ...(triggered ? { lastTriggeredAt: opts.now } : {}),
                lockOwner: null,
                lockExpiresAt: null,
              },
            },
          )
          .exec();
        this.inProcessLocks.delete(memLockKey);
      }
    }

    return summary;
  }

  private async resolveEnvironments(
    rule: DetectionRuleDocument,
    now: Date,
    override?: string,
  ): Promise<string[]> {
    if (override) return [override];
    if (rule.environment) return [rule.environment.trim().toLowerCase()];

    const since = new Date(
      now.getTime() - Math.max(rule.evaluationWindowMinutes, 60) * 60_000,
    );
    const [traceEnvs, errorEnvs, spanEnvs] = await Promise.all([
      this.traceModel
        .distinct('environment', {
          projectId: rule.projectId,
          startedAt: { $gte: since, $lte: now },
        })
        .exec(),
      this.errorGroupModel
        .distinct('affectedEnvironments', {
          projectId: rule.projectId,
          lastSeenAt: { $gte: since, $lte: now },
        })
        .exec(),
      this.spanModel
        .distinct('environment', {
          projectId: rule.projectId,
          startedAt: { $gte: since, $lte: now },
        })
        .exec(),
    ]);

    const envs = Array.from(
      new Set(
        [...(traceEnvs as string[]), ...(errorEnvs as string[]), ...(spanEnvs as string[])]
          .filter(Boolean)
          .map((e) => e.trim().toLowerCase()),
      ),
    ).sort();

    return envs.length > 0 ? envs : [];
  }

  private async executeDetector(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
    slowThresholdMs: number,
  ): Promise<CandidateIssue[]> {
    switch (rule.ruleType) {
      case 'error_classification':
        return this.detectClassifiedErrors(rule, env, now);
      case 'error_spike':
        return this.detectErrorSpikes(rule, env, now);
      case 'latency_anomaly':
        return this.detectLatencyAnomalies(rule, env, now);
      case 'error_rate_anomaly':
        return this.detectErrorRateAnomalies(rule, env, now);
      case 'volume_anomaly':
        return this.detectVolumeAnomalies(rule, env, now);
      case 'db_degradation':
        return this.detectDbDegradation(rule, env, now);
      case 'regression':
        return this.detectRegressions(rule, env, now);
      case 'smart_warning':
        return this.detectSmartWarnings(rule, env, now, slowThresholdMs);
      default:
        return [];
    }
  }

  private async detectClassifiedErrors(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
  ): Promise<CandidateIssue[]> {
    const windowStart = new Date(now.getTime() - rule.evaluationWindowMinutes * 60_000);
    const minErrors = rule.thresholds?.minErrorCount ?? 1;
    const filter: Record<string, unknown> = {
      projectId: rule.projectId,
      affectedEnvironments: env,
      lastSeenAt: { $gte: windowStart, $lte: now },
      occurrenceCount: { $gte: minErrors },
    };
    if (rule.serviceName) filter.affectedServices = rule.serviceName.trim();

    const groups = await this.errorGroupModel
      .find(filter)
      .sort({ lastSeenAt: -1 })
      .limit(25)
      .exec();

    const candidates: CandidateIssue[] = [];
    for (const group of groups) {
      const recentSpans = await this.spanModel
        .find({
          projectId: rule.projectId,
          traceId: group.latestTraceId,
        })
        .sort({ startedAt: -1 })
        .limit(10)
        .select('eventType operationName traceId spanId startedAt error metadata response')
        .exec();

      const recentLogs = await this.logModel
        .find({
          projectId: rule.projectId,
          traceId: group.latestTraceId,
          level: { $in: ['warn', 'error'] },
        })
        .sort({ timestamp: -1 })
        .limit(5)
        .select('message timestamp')
        .exec();

      const errSpan = recentSpans.find((s) => s.status === 'error' || Boolean(s.error)) ?? recentSpans[0];
      const category = classifyIssueCategory({
        errorName: group.name,
        message: group.message,
        stackTrace: group.sampleStackTrace,
        operationName: group.operationName,
        eventType: errSpan?.eventType,
        statusCode: group.statusCode ?? errSpan?.response?.statusCode,
        serviceName: group.affectedServices[0] ?? null,
        logMessages: recentLogs.map((l) => l.message),
        metadata: errSpan?.metadata ?? null,
        issueType: 'error',
      });

      const deployment = extractDeploymentCorrelation(
        recentSpans.map((s) => ({ startedAt: s.startedAt, metadata: s.metadata })),
        group.firstSeenAt,
      );

      const refs: IssueTelemetryRef[] = [
        {
          kind: 'error_group',
          id: group._id.toString(),
          label: `${group.name}: ${group.normalizedMessage}`.slice(0, 120),
          timestamp: group.lastSeenAt.toISOString(),
        },
        {
          kind: 'trace',
          id: group.latestTraceId,
          label: `${group.operationName} (${group.affectedServices[0] ?? 'service'})`,
          timestamp: group.lastSeenAt.toISOString(),
        },
      ];
      if (recentLogs[0]) {
        refs.push({
          kind: 'log',
          id: recentLogs[0]._id.toString(),
          label: recentLogs[0].message.slice(0, 120),
          timestamp: recentLogs[0].timestamp.toISOString(),
        });
      }

      candidates.push({
        issueType: 'error',
        category,
        fingerprintKey: `errgrp:${group.fingerprint}`,
        title: `${group.name} on ${group.operationName}`.slice(0, 240),
        summary: group.normalizedMessage.slice(0, 1024),
        environment: env,
        serviceName: group.affectedServices[0] ?? null,
        endpoint: group.operationName,
        affectedServices: group.affectedServices,
        occurrenceCount: group.occurrenceCount,
        isUserFacing: errSpan?.eventType === 'http.request',
        errorRatePercent: null,
        firstSeenAt: group.firstSeenAt,
        lastSeenAt: group.lastSeenAt,
        linkedErrorGroupIds: [group._id.toString()],
        sampleTraceIds: [group.latestTraceId],
        deploymentCorrelation: deployment,
        evidence: {
          reason: `Classified as ${category.replace(/_/g, ' ')} from error name, message, stack trace, and correlated span/log context (${group.occurrenceCount} occurrence${group.occurrenceCount === 1 ? '' : 's'}).`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: null,
          currentValue: group.occurrenceCount,
          baselineValue: null,
          changePercent: null,
          unit: 'occurrences',
          confidence: computeConfidence({ sampleCount: group.occurrenceCount }),
          sampleCount: group.occurrenceCount,
          baselineSampleCount: null,
          affectedEndpoint: group.operationName,
          affectedService: group.affectedServices[0] ?? null,
          relevantTelemetry: refs,
        },
      });
    }

    return candidates;
  }

  private async detectErrorSpikes(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
  ): Promise<CandidateIssue[]> {
    const windowMs = rule.evaluationWindowMinutes * 60_000;
    const baselineMs = rule.baselineWindowMinutes * 60_000;
    const windowStart = new Date(now.getTime() - windowMs);
    const baselineStart = new Date(windowStart.getTime() - baselineMs);
    const multiplier = rule.thresholds?.spikeMultiplier ?? 3;
    const minErrors = rule.thresholds?.minErrorCount ?? 5;

    const baseMatch: Record<string, unknown> = {
      projectId: rule.projectId,
      environment: env,
    };
    if (rule.serviceName) baseMatch.serviceName = rule.serviceName.trim();

    const [currentRows, baselineRows] = await Promise.all([
      this.occurrenceModel
        .aggregate<{
          _id: Types.ObjectId;
          count: number;
          services: string[];
          traceIds: string[];
          firstAt: Date;
          lastAt: Date;
        }>([
          { $match: { ...baseMatch, occurredAt: { $gte: windowStart, $lte: now } } },
          {
            $group: {
              _id: '$errorGroupId',
              count: { $sum: 1 },
              services: { $addToSet: '$serviceName' },
              traceIds: { $addToSet: '$traceId' },
              firstAt: { $min: '$occurredAt' },
              lastAt: { $max: '$occurredAt' },
            },
          },
          { $match: { count: { $gte: minErrors } } },
          { $sort: { count: -1 } },
          { $limit: 15 },
        ])
        .exec(),
      this.occurrenceModel
        .aggregate<{ _id: Types.ObjectId; count: number }>([
          {
            $match: {
              ...baseMatch,
              occurredAt: { $gte: baselineStart, $lt: windowStart },
            },
          },
          { $group: { _id: '$errorGroupId', count: { $sum: 1 } } },
        ])
        .exec(),
    ]);

    if (currentRows.length === 0) return [];
    const baselineByGroup = new Map(
      baselineRows.map((r) => [r._id.toString(), r.count]),
    );
    const windowRatio = Math.max(1, baselineMs / windowMs);
    const groupDocs = await this.errorGroupModel
      .find({ _id: { $in: currentRows.map((r) => r._id) } })
      .exec();
    const groupById = new Map(groupDocs.map((g) => [g._id.toString(), g]));

    const candidates: CandidateIssue[] = [];
    for (const row of currentRows) {
      const group = groupById.get(row._id.toString());
      if (!group) continue;
      const baselineRaw = baselineByGroup.get(row._id.toString()) ?? 0;
      const baselineNormalized = baselineRaw / windowRatio;
      const isSpike =
        baselineNormalized === 0
          ? row.count >= Math.max(minErrors, 5)
          : row.count >= baselineNormalized * multiplier;
      if (!isSpike) continue;

      const changePercent = computePercentChange(row.count, baselineNormalized);
      const category = classifyIssueCategory({
        errorName: group.name,
        message: group.message,
        stackTrace: group.sampleStackTrace,
        operationName: group.operationName,
        statusCode: group.statusCode,
        issueType: 'spike',
      });

      const sampleTraces = row.traceIds.slice(0, 5);
      candidates.push({
        issueType: 'spike',
        category,
        fingerprintKey: `spike:${group.fingerprint}`,
        title: `Error spike: ${group.name} on ${group.operationName}`.slice(0, 240),
        summary: `${row.count} occurrences in ${rule.evaluationWindowMinutes}m (${baselineNormalized > 0 ? `${round2(baselineNormalized)} expected from baseline` : 'new burst vs empty baseline'}).`,
        environment: env,
        serviceName: row.services[0] ?? null,
        endpoint: group.operationName,
        affectedServices: row.services,
        occurrenceCount: row.count,
        isUserFacing: true,
        errorRatePercent: null,
        firstSeenAt: row.firstAt,
        lastSeenAt: row.lastAt,
        linkedErrorGroupIds: [group._id.toString()],
        sampleTraceIds: sampleTraces,
        deploymentCorrelation: null,
        evidence: {
          reason: `Repeated error count (${row.count}) exceeded ${multiplier}x baseline frequency (${round2(baselineNormalized)} per ${rule.evaluationWindowMinutes}m).`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: rule.baselineWindowMinutes,
          currentValue: row.count,
          baselineValue: round2(baselineNormalized),
          changePercent,
          unit: 'occurrences',
          confidence: computeConfidence({
            sampleCount: row.count,
            baselineSampleCount: baselineRaw,
            magnitudeRatio: baselineNormalized > 0 ? row.count / baselineNormalized : row.count,
          }),
          sampleCount: row.count,
          baselineSampleCount: baselineRaw,
          affectedEndpoint: group.operationName,
          affectedService: row.services[0] ?? null,
          relevantTelemetry: [
            {
              kind: 'error_group',
              id: group._id.toString(),
              label: group.title.slice(0, 120),
              timestamp: row.lastAt.toISOString(),
            },
            ...sampleTraces.slice(0, 3).map((tid) => ({
              kind: 'trace' as const,
              id: tid,
              label: `Trace ${tid}`,
              timestamp: row.lastAt.toISOString(),
            })),
          ],
        },
      });
    }

    return candidates;
  }

  private async detectLatencyAnomalies(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
  ): Promise<CandidateIssue[]> {
    const windowStart = new Date(now.getTime() - rule.evaluationWindowMinutes * 60_000);
    const baselineStart = new Date(
      windowStart.getTime() - rule.baselineWindowMinutes * 60_000,
    );
    const minSamples = rule.thresholds?.minSampleCount ?? 10;
    const multiplier = rule.thresholds?.latencyMultiplier ?? 2;
    const absFloor = rule.thresholds?.latencyThresholdMs ?? 400;

    const baseMatch: Record<string, unknown> = {
      projectId: rule.projectId,
      environment: env,
    };
    if (rule.serviceName) baseMatch.serviceName = rule.serviceName.trim();

    const buildAgg = (range: Record<string, Date>) =>
      this.traceModel
        .aggregate<{
          _id: { serviceName: string; operationName: string };
          count: number;
          avgDuration: number;
          p95: Array<number | null>;
          sampleTraceId: string;
          lastAt: Date;
        }>(([
          { $match: { ...baseMatch, startedAt: range } },
          {
            $group: {
              _id: { serviceName: '$serviceName', operationName: '$operationName' },
              count: { $sum: 1 },
              avgDuration: { $avg: '$duration' },
              p95: {
                $percentile: {
                  input: '$duration',
                  p: [0.95],
                  method: 'approximate',
                },
              },
              sampleTraceId: { $last: '$traceId' },
              lastAt: { $max: '$startedAt' },
            },
          },
          { $match: { count: { $gte: minSamples } } },
        ] as unknown) as PipelineStage[])
        .exec();

    const [current, baseline] = await Promise.all([
      buildAgg({ $gte: windowStart, $lte: now }),
      buildAgg({ $gte: baselineStart, $lt: windowStart }),
    ]);

    const baselineMap = new Map(
      baseline.map((b) => [`${b._id.serviceName}|${b._id.operationName}`, b]),
    );

    const candidates: CandidateIssue[] = [];
    for (const row of current) {
      const key = `${row._id.serviceName}|${row._id.operationName}`;
      const base = baselineMap.get(key);
      if (!base) continue; // Require sufficient baseline history to avoid false positives.

      const currentP95 = round2(row.p95?.[0] ?? row.avgDuration);
      const baseP95 = round2(base.p95?.[0] ?? base.avgDuration);
      if (baseP95 <= 0) continue;

      if (currentP95 < absFloor || currentP95 < baseP95 * multiplier) continue;
      const changePercent = computePercentChange(currentP95, baseP95);

      candidates.push({
        issueType: 'anomaly',
        category: 'performance_issue',
        fingerprintKey: `lat:${row._id.serviceName}:${row._id.operationName}`,
        title: `Latency anomaly on ${row._id.operationName}`.slice(0, 240),
        summary: `P95 latency reached ${currentP95}ms vs ${baseP95}ms baseline (+${changePercent ?? 0}%) across ${row.count} requests.`,
        environment: env,
        serviceName: row._id.serviceName,
        endpoint: row._id.operationName,
        affectedServices: [row._id.serviceName],
        occurrenceCount: row.count,
        isUserFacing: true,
        errorRatePercent: null,
        firstSeenAt: windowStart,
        lastSeenAt: row.lastAt,
        linkedErrorGroupIds: [],
        sampleTraceIds: [row.sampleTraceId],
        deploymentCorrelation: null,
        evidence: {
          reason: `Current P95 latency (${currentP95}ms) exceeded ${multiplier}x historical baseline (${baseP95}ms) and floor (${absFloor}ms).`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: rule.baselineWindowMinutes,
          currentValue: currentP95,
          baselineValue: baseP95,
          changePercent,
          unit: 'ms',
          confidence: computeConfidence({
            sampleCount: row.count,
            baselineSampleCount: base.count,
            magnitudeRatio: currentP95 / baseP95,
          }),
          sampleCount: row.count,
          baselineSampleCount: base.count,
          affectedEndpoint: row._id.operationName,
          affectedService: row._id.serviceName,
          relevantTelemetry: [
            {
              kind: 'trace',
              id: row.sampleTraceId,
              label: `Sample trace on ${row._id.operationName}`,
              timestamp: row.lastAt.toISOString(),
            },
          ],
        },
      });
    }

    return candidates;
  }

  private async detectErrorRateAnomalies(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
  ): Promise<CandidateIssue[]> {
    const windowStart = new Date(now.getTime() - rule.evaluationWindowMinutes * 60_000);
    const baselineStart = new Date(
      windowStart.getTime() - rule.baselineWindowMinutes * 60_000,
    );
    const minSamples = rule.thresholds?.minSampleCount ?? 10;
    const minRate = rule.thresholds?.errorRatePercent ?? 5;
    const multiplier = rule.thresholds?.errorRateMultiplier ?? 2;

    const baseMatch: Record<string, unknown> = {
      projectId: rule.projectId,
      environment: env,
    };
    if (rule.serviceName) baseMatch.serviceName = rule.serviceName.trim();

    const buildAgg = (range: Record<string, Date>) =>
      this.traceModel
        .aggregate<{
          _id: string;
          total: number;
          failed: number;
          sampleTraceId: string;
          lastAt: Date;
        }>([
          { $match: { ...baseMatch, startedAt: range } },
          {
            $group: {
              _id: '$serviceName',
              total: { $sum: 1 },
              failed: {
                $sum: {
                  $cond: [
                    {
                      $or: [
                        { $eq: ['$status', 'error'] },
                        { $gt: ['$errorCount', 0] },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
              sampleTraceId: { $last: '$traceId' },
              lastAt: { $max: '$startedAt' },
            },
          },
          { $match: { total: { $gte: minSamples } } },
        ])
        .exec();

    const [current, baseline] = await Promise.all([
      buildAgg({ $gte: windowStart, $lte: now }),
      buildAgg({ $gte: baselineStart, $lt: windowStart }),
    ]);

    const baselineMap = new Map(baseline.map((b) => [b._id, b]));
    const candidates: CandidateIssue[] = [];

    for (const row of current) {
      const rate = round2((row.failed / row.total) * 100);
      if (rate < minRate) continue;

      const base = baselineMap.get(row._id);
      const baseRate = base ? round2((base.failed / base.total) * 100) : null;
      if (baseRate !== null && baseRate > 0 && rate < baseRate * multiplier) {
        continue;
      }

      const changePercent = baseRate !== null ? computePercentChange(rate, baseRate) : null;
      candidates.push({
        issueType: 'anomaly',
        category: 'application_error',
        fingerprintKey: `errrate:${row._id}`,
        title: `Abnormal error rate in ${row._id}`.slice(0, 240),
        summary: `Error rate rose to ${rate}% (${row.failed}/${row.total})${baseRate !== null ? ` vs ${baseRate}% baseline` : ''}.`,
        environment: env,
        serviceName: row._id,
        endpoint: null,
        affectedServices: [row._id],
        occurrenceCount: row.failed,
        isUserFacing: true,
        errorRatePercent: rate,
        firstSeenAt: windowStart,
        lastSeenAt: row.lastAt,
        linkedErrorGroupIds: [],
        sampleTraceIds: [row.sampleTraceId],
        deploymentCorrelation: null,
        evidence: {
          reason:
            baseRate !== null && baseRate > 0
              ? `Service error rate (${rate}%) exceeded both ${minRate}% floor and ${multiplier}x baseline (${baseRate}%).`
              : `Service error rate (${rate}%) exceeded configured ${minRate}% threshold across ${row.total} requests.`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: base ? rule.baselineWindowMinutes : null,
          currentValue: rate,
          baselineValue: baseRate,
          changePercent,
          unit: '%',
          confidence: computeConfidence({
            sampleCount: row.total,
            baselineSampleCount: base?.total ?? null,
            magnitudeRatio: baseRate && baseRate > 0 ? rate / baseRate : 2,
          }),
          sampleCount: row.total,
          baselineSampleCount: base?.total ?? null,
          affectedEndpoint: null,
          affectedService: row._id,
          relevantTelemetry: [
            {
              kind: 'trace',
              id: row.sampleTraceId,
              label: `Trace in ${row._id}`,
              timestamp: row.lastAt.toISOString(),
            },
          ],
        },
      });
    }

    return candidates;
  }

  private async detectVolumeAnomalies(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
  ): Promise<CandidateIssue[]> {
    const windowMs = rule.evaluationWindowMinutes * 60_000;
    const baselineMs = rule.baselineWindowMinutes * 60_000;
    const windowStart = new Date(now.getTime() - windowMs);
    const baselineStart = new Date(windowStart.getTime() - baselineMs);
    const minSamples = rule.thresholds?.minSampleCount ?? 20;
    const changeThreshold = rule.thresholds?.volumeChangePercent ?? 100;

    const baseMatch: Record<string, unknown> = {
      projectId: rule.projectId,
      environment: env,
    };
    if (rule.serviceName) baseMatch.serviceName = rule.serviceName.trim();

    const [currentCount, baselineCount] = await Promise.all([
      this.traceModel
        .countDocuments({ ...baseMatch, startedAt: { $gte: windowStart, $lte: now } })
        .exec(),
      this.traceModel
        .countDocuments({
          ...baseMatch,
          startedAt: { $gte: baselineStart, $lt: windowStart },
        })
        .exec(),
    ]);

    if (baselineCount < minSamples) return []; // Insufficient historical baseline.

    const currentRpm = round2(currentCount / Math.max(1, rule.evaluationWindowMinutes));
    const baselineRpm = round2(baselineCount / Math.max(1, rule.baselineWindowMinutes));
    if (baselineRpm <= 0) return [];

    const changePercent = computePercentChange(currentRpm, baselineRpm);
    if (changePercent === null || Math.abs(changePercent) < changeThreshold) {
      return [];
    }

    const direction = changePercent > 0 ? 'surge' : 'drop';
    return [
      {
        issueType: 'anomaly',
        category: 'performance_issue',
        fingerprintKey: `volume:${direction}:${rule.serviceName ?? 'all'}`,
        title: `Unusual traffic ${direction} (${env})`.slice(0, 240),
        summary: `Request volume shifted to ${currentRpm} rpm vs ${baselineRpm} rpm baseline (${changePercent > 0 ? '+' : ''}${changePercent}%).`,
        environment: env,
        serviceName: rule.serviceName ?? null,
        endpoint: null,
        affectedServices: rule.serviceName ? [rule.serviceName] : [],
        occurrenceCount: currentCount,
        isUserFacing: true,
        errorRatePercent: null,
        firstSeenAt: windowStart,
        lastSeenAt: now,
        linkedErrorGroupIds: [],
        sampleTraceIds: [],
        deploymentCorrelation: null,
        evidence: {
          reason: `Traffic RPM changed by ${changePercent}% compared to baseline (threshold: ±${changeThreshold}%).`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: rule.baselineWindowMinutes,
          currentValue: currentRpm,
          baselineValue: baselineRpm,
          changePercent,
          unit: 'rpm',
          confidence: computeConfidence({
            sampleCount: currentCount,
            baselineSampleCount: baselineCount,
            magnitudeRatio: Math.abs(changePercent) / 100 + 1,
          }),
          sampleCount: currentCount,
          baselineSampleCount: baselineCount,
          affectedEndpoint: null,
          affectedService: rule.serviceName ?? null,
          relevantTelemetry: [],
        },
      },
    ];
  }

  private async detectDbDegradation(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
  ): Promise<CandidateIssue[]> {
    const windowStart = new Date(now.getTime() - rule.evaluationWindowMinutes * 60_000);
    const baselineStart = new Date(
      windowStart.getTime() - rule.baselineWindowMinutes * 60_000,
    );
    const minSamples = rule.thresholds?.minSampleCount ?? 5;
    const multiplier = rule.thresholds?.latencyMultiplier ?? 2;
    const absFloor = rule.thresholds?.latencyThresholdMs ?? 150;

    const baseMatch: Record<string, unknown> = {
      projectId: rule.projectId,
      environment: env,
      eventType: 'db.query',
    };
    if (rule.serviceName) baseMatch.serviceName = rule.serviceName.trim();

    const buildAgg = (range: Record<string, Date>) =>
      this.spanModel
        .aggregate<{
          _id: { serviceName: string; operationName: string };
          count: number;
          failed: number;
          avgDuration: number;
          sampleTraceId: string;
          lastAt: Date;
        }>([
          { $match: { ...baseMatch, startedAt: range } },
          {
            $group: {
              _id: { serviceName: '$serviceName', operationName: '$operationName' },
              count: { $sum: 1 },
              failed: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
              avgDuration: { $avg: '$duration' },
              sampleTraceId: { $last: '$traceId' },
              lastAt: { $max: '$startedAt' },
            },
          },
          { $match: { count: { $gte: minSamples } } },
        ])
        .exec();

    const [current, baseline] = await Promise.all([
      buildAgg({ $gte: windowStart, $lte: now }),
      buildAgg({ $gte: baselineStart, $lt: windowStart }),
    ]);

    const baselineMap = new Map(
      baseline.map((b) => [`${b._id.serviceName}|${b._id.operationName}`, b]),
    );

    const candidates: CandidateIssue[] = [];
    for (const row of current) {
      const base = baselineMap.get(`${row._id.serviceName}|${row._id.operationName}`);
      if (!base) continue;

      const curAvg = round2(row.avgDuration);
      const baseAvg = round2(base.avgDuration);
      const errorRate = round2((row.failed / row.count) * 100);
      const baseErrorRate = round2((base.failed / base.count) * 100);

      const latencyDegraded = baseAvg > 0 && curAvg >= absFloor && curAvg >= baseAvg * multiplier;
      const errorsDegraded = errorRate >= 5 && errorRate >= Math.max(baseErrorRate * 2, 5);
      if (!latencyDegraded && !errorsDegraded) continue;

      const changePercent = latencyDegraded
        ? computePercentChange(curAvg, baseAvg)
        : computePercentChange(errorRate, baseErrorRate);

      candidates.push({
        issueType: 'anomaly',
        category: 'database_error',
        fingerprintKey: `dbdeg:${row._id.serviceName}:${row._id.operationName}`,
        title: `Database degradation: ${row._id.operationName}`.slice(0, 240),
        summary: latencyDegraded
          ? `DB operation avg latency rose to ${curAvg}ms vs ${baseAvg}ms baseline.`
          : `DB operation error rate rose to ${errorRate}% vs ${baseErrorRate}% baseline.`,
        environment: env,
        serviceName: row._id.serviceName,
        endpoint: row._id.operationName,
        affectedServices: [row._id.serviceName],
        occurrenceCount: row.count,
        isUserFacing: false,
        errorRatePercent: errorsDegraded ? errorRate : null,
        firstSeenAt: windowStart,
        lastSeenAt: row.lastAt,
        linkedErrorGroupIds: [],
        sampleTraceIds: [row.sampleTraceId],
        deploymentCorrelation: null,
        evidence: {
          reason: latencyDegraded
            ? `Database query average duration (${curAvg}ms) exceeded ${multiplier}x baseline (${baseAvg}ms).`
            : `Database query failure rate (${errorRate}%) degraded significantly from baseline (${baseErrorRate}%).`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: rule.baselineWindowMinutes,
          currentValue: latencyDegraded ? curAvg : errorRate,
          baselineValue: latencyDegraded ? baseAvg : baseErrorRate,
          changePercent,
          unit: latencyDegraded ? 'ms' : '%',
          confidence: computeConfidence({
            sampleCount: row.count,
            baselineSampleCount: base.count,
            magnitudeRatio: latencyDegraded ? curAvg / Math.max(1, baseAvg) : 2,
          }),
          sampleCount: row.count,
          baselineSampleCount: base.count,
          affectedEndpoint: row._id.operationName,
          affectedService: row._id.serviceName,
          relevantTelemetry: [
            {
              kind: 'trace',
              id: row.sampleTraceId,
              label: `DB trace: ${row._id.operationName}`,
              timestamp: row.lastAt.toISOString(),
            },
          ],
        },
      });
    }

    return candidates;
  }

  private async detectRegressions(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
  ): Promise<CandidateIssue[]> {
    const windowStart = new Date(now.getTime() - rule.evaluationWindowMinutes * 60_000);
    const baselineStart = new Date(
      windowStart.getTime() - rule.baselineWindowMinutes * 60_000,
    );
    const minErrors = rule.thresholds?.minErrorCount ?? 2;
    const minSamples = rule.thresholds?.minSampleCount ?? 10;
    const latMultiplier = rule.thresholds?.latencyMultiplier ?? 1.5;

    const candidates: CandidateIssue[] = [];

    // 1. Newly introduced error groups inside the current window
    const newGroups = await this.errorGroupModel
      .find({
        projectId: rule.projectId,
        affectedEnvironments: env,
        firstSeenAt: { $gte: windowStart, $lte: now },
        occurrenceCount: { $gte: minErrors },
        ...(rule.serviceName ? { affectedServices: rule.serviceName.trim() } : {}),
      })
      .sort({ occurrenceCount: -1 })
      .limit(10)
      .exec();

    for (const group of newGroups) {
      const spans = await this.spanModel
        .find({ projectId: rule.projectId, traceId: group.latestTraceId })
        .limit(5)
        .select('startedAt metadata eventType')
        .exec();

      const deployment = extractDeploymentCorrelation(
        spans.map((s) => ({ startedAt: s.startedAt, metadata: s.metadata })),
        group.firstSeenAt,
      );
      const category = classifyIssueCategory({
        errorName: group.name,
        message: group.message,
        stackTrace: group.sampleStackTrace,
        operationName: group.operationName,
        statusCode: group.statusCode,
        issueType: 'regression',
      });

      candidates.push({
        issueType: 'regression',
        category,
        fingerprintKey: `reg-newerr:${group.fingerprint}`,
        title: `New error introduced: ${group.name}`.slice(0, 240),
        summary: `First seen in the last ${rule.evaluationWindowMinutes}m with ${group.occurrenceCount} occurrences on ${group.operationName}.${deployment ? ` Correlated with deployment ${deployment.deploymentId}.` : ''}`,
        environment: env,
        serviceName: group.affectedServices[0] ?? null,
        endpoint: group.operationName,
        affectedServices: group.affectedServices,
        occurrenceCount: group.occurrenceCount,
        isUserFacing: spans.some((s) => s.eventType === 'http.request'),
        errorRatePercent: null,
        firstSeenAt: group.firstSeenAt,
        lastSeenAt: group.lastSeenAt,
        linkedErrorGroupIds: [group._id.toString()],
        sampleTraceIds: [group.latestTraceId],
        deploymentCorrelation: deployment,
        isRegression: true,
        evidence: {
          reason: `New error fingerprint first appeared within the ${rule.evaluationWindowMinutes}m regression window with no prior history.${deployment ? ' Matching deployment identifier found on correlated telemetry.' : ' No deployment metadata present on telemetry.'}`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: rule.baselineWindowMinutes,
          currentValue: group.occurrenceCount,
          baselineValue: 0,
          changePercent: null,
          unit: 'occurrences',
          confidence: computeConfidence({ sampleCount: group.occurrenceCount }),
          sampleCount: group.occurrenceCount,
          baselineSampleCount: 0,
          affectedEndpoint: group.operationName,
          affectedService: group.affectedServices[0] ?? null,
          relevantTelemetry: [
            {
              kind: 'error_group',
              id: group._id.toString(),
              label: group.title.slice(0, 120),
              timestamp: group.firstSeenAt.toISOString(),
            },
            {
              kind: 'trace',
              id: group.latestTraceId,
              label: `Trace ${group.latestTraceId}`,
              timestamp: group.lastSeenAt.toISOString(),
            },
          ],
        },
      });
    }

    // 2. Endpoint latency / error rate regressions vs previous window
    const matchBase: Record<string, unknown> = {
      projectId: rule.projectId,
      environment: env,
    };
    if (rule.serviceName) matchBase.serviceName = rule.serviceName.trim();

    const aggEndpoints = (range: Record<string, Date>) =>
      this.traceModel
        .aggregate<{
          _id: { serviceName: string; operationName: string };
          total: number;
          failed: number;
          avgDuration: number;
          sampleTraceId: string;
          lastAt: Date;
        }>([
          { $match: { ...matchBase, startedAt: range } },
          {
            $group: {
              _id: { serviceName: '$serviceName', operationName: '$operationName' },
              total: { $sum: 1 },
              failed: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
              avgDuration: { $avg: '$duration' },
              sampleTraceId: { $last: '$traceId' },
              lastAt: { $max: '$startedAt' },
            },
          },
          { $match: { total: { $gte: minSamples } } },
        ])
        .exec();

    const [curEndpoints, prevEndpoints] = await Promise.all([
      aggEndpoints({ $gte: windowStart, $lte: now }),
      aggEndpoints({ $gte: baselineStart, $lt: windowStart }),
    ]);

    const prevMap = new Map(
      prevEndpoints.map((p) => [`${p._id.serviceName}|${p._id.operationName}`, p]),
    );
    for (const cur of curEndpoints) {
      const prev = prevMap.get(`${cur._id.serviceName}|${cur._id.operationName}`);
      if (!prev) continue;

      const curAvg = round2(cur.avgDuration);
      const prevAvg = round2(prev.avgDuration);
      const curErr = round2((cur.failed / cur.total) * 100);
      const prevErr = round2((prev.failed / prev.total) * 100);

      const errRegressed = curErr >= (rule.thresholds?.errorRatePercent ?? 3) && curErr >= prevErr + 2;
      const latRegressed = prevAvg > 0 && curAvg >= prevAvg * latMultiplier && curAvg - prevAvg >= 50;
      if (!errRegressed && !latRegressed) continue;

      const traceSpans = await this.spanModel
        .find({ projectId: rule.projectId, traceId: cur.sampleTraceId })
        .limit(5)
        .select('startedAt metadata')
        .exec();
      const deployment = extractDeploymentCorrelation(
        traceSpans.map((s) => ({ startedAt: s.startedAt, metadata: s.metadata })),
        windowStart,
      );

      const changePercent = errRegressed
        ? computePercentChange(curErr, prevErr)
        : computePercentChange(curAvg, prevAvg);

      candidates.push({
        issueType: 'regression',
        category: errRegressed ? 'application_error' : 'performance_issue',
        fingerprintKey: `reg-ep:${cur._id.serviceName}:${cur._id.operationName}`,
        title: `Endpoint regression: ${cur._id.operationName}`.slice(0, 240),
        summary: errRegressed
          ? `Failure rate regressed from ${prevErr}% to ${curErr}% across ${cur.total} requests.`
          : `Average latency regressed from ${prevAvg}ms to ${curAvg}ms across ${cur.total} requests.`,
        environment: env,
        serviceName: cur._id.serviceName,
        endpoint: cur._id.operationName,
        affectedServices: [cur._id.serviceName],
        occurrenceCount: errRegressed ? cur.failed : cur.total,
        isUserFacing: true,
        errorRatePercent: errRegressed ? curErr : null,
        firstSeenAt: windowStart,
        lastSeenAt: cur.lastAt,
        linkedErrorGroupIds: [],
        sampleTraceIds: [cur.sampleTraceId],
        deploymentCorrelation: deployment,
        isRegression: true,
        evidence: {
          reason: errRegressed
            ? `Endpoint failure rate regressed from ${prevErr}% to ${curErr}% compared to the prior ${rule.baselineWindowMinutes}m window.`
            : `Endpoint latency regressed from ${prevAvg}ms to ${curAvg}ms compared to the prior ${rule.baselineWindowMinutes}m window.`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: rule.baselineWindowMinutes,
          currentValue: errRegressed ? curErr : curAvg,
          baselineValue: errRegressed ? prevErr : prevAvg,
          changePercent,
          unit: errRegressed ? '%' : 'ms',
          confidence: computeConfidence({
            sampleCount: cur.total,
            baselineSampleCount: prev.total,
            magnitudeRatio: errRegressed ? 2 : curAvg / Math.max(1, prevAvg),
          }),
          sampleCount: cur.total,
          baselineSampleCount: prev.total,
          affectedEndpoint: cur._id.operationName,
          affectedService: cur._id.serviceName,
          relevantTelemetry: [
            {
              kind: 'trace',
              id: cur.sampleTraceId,
              label: `Trace on ${cur._id.operationName}`,
              timestamp: cur.lastAt.toISOString(),
            },
          ],
        },
      });
    }

    return candidates;
  }

  private async detectSmartWarnings(
    rule: DetectionRuleDocument,
    env: string,
    now: Date,
    slowThresholdMs: number,
  ): Promise<CandidateIssue[]> {
    const windowStart = new Date(now.getTime() - rule.evaluationWindowMinutes * 60_000);
    const slowFloor = rule.thresholds?.latencyThresholdMs ?? slowThresholdMs;
    const minSlow = rule.thresholds?.slowRequestCount ?? 5;
    const minExtFailures = rule.thresholds?.externalApiFailureCount ?? 3;
    const ratio = rule.thresholds?.warningThresholdRatio ?? 0.8;
    const poolRatio = rule.thresholds?.dbPoolUtilizationRatio ?? 0.8;

    const candidates: CandidateIssue[] = [];

    // 1. Repeated slow requests
    const slowRows = await this.traceModel
      .aggregate<{
        _id: { serviceName: string; operationName: string };
        count: number;
        avgDuration: number;
        sampleTraceId: string;
        lastAt: Date;
      }>([
        {
          $match: {
            projectId: rule.projectId,
            environment: env,
            startedAt: { $gte: windowStart, $lte: now },
            duration: { $gte: slowFloor },
            ...(rule.serviceName ? { serviceName: rule.serviceName.trim() } : {}),
          },
        },
        {
          $group: {
            _id: { serviceName: '$serviceName', operationName: '$operationName' },
            count: { $sum: 1 },
            avgDuration: { $avg: '$duration' },
            sampleTraceId: { $last: '$traceId' },
            lastAt: { $max: '$startedAt' },
          },
        },
        { $match: { count: { $gte: minSlow } } },
        { $sort: { count: -1 } },
        { $limit: 5 },
      ])
      .exec();

    for (const row of slowRows) {
      candidates.push({
        issueType: 'warning',
        category: 'performance_issue',
        fingerprintKey: `warn-slow:${row._id.serviceName}:${row._id.operationName}`,
        title: `Repeated slow requests: ${row._id.operationName}`.slice(0, 240),
        summary: `${row.count} requests exceeded ${slowFloor}ms (avg ${round2(row.avgDuration)}ms) in the last ${rule.evaluationWindowMinutes}m.`,
        environment: env,
        serviceName: row._id.serviceName,
        endpoint: row._id.operationName,
        affectedServices: [row._id.serviceName],
        occurrenceCount: row.count,
        isUserFacing: true,
        errorRatePercent: null,
        firstSeenAt: windowStart,
        lastSeenAt: row.lastAt,
        linkedErrorGroupIds: [],
        sampleTraceIds: [row.sampleTraceId],
        deploymentCorrelation: null,
        evidence: {
          reason: `Observed ${row.count} slow requests (>= ${slowFloor}ms) in ${rule.evaluationWindowMinutes}m, meeting warning threshold (${minSlow}).`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: null,
          currentValue: round2(row.avgDuration),
          baselineValue: slowFloor,
          changePercent: computePercentChange(round2(row.avgDuration), slowFloor),
          unit: 'ms',
          confidence: computeConfidence({ sampleCount: row.count }),
          sampleCount: row.count,
          baselineSampleCount: null,
          affectedEndpoint: row._id.operationName,
          affectedService: row._id.serviceName,
          relevantTelemetry: [
            {
              kind: 'trace',
              id: row.sampleTraceId,
              label: `Slow trace on ${row._id.operationName}`,
              timestamp: row.lastAt.toISOString(),
            },
          ],
        },
      });
    }

    // 2. Repeated external API failures
    const extRows = await this.spanModel
      .aggregate<{
        _id: { serviceName: string; operationName: string };
        count: number;
        sampleTraceId: string;
        lastAt: Date;
      }>([
        {
          $match: {
            projectId: rule.projectId,
            environment: env,
            eventType: 'http.client',
            status: 'error',
            startedAt: { $gte: windowStart, $lte: now },
            ...(rule.serviceName ? { serviceName: rule.serviceName.trim() } : {}),
          },
        },
        {
          $group: {
            _id: { serviceName: '$serviceName', operationName: '$operationName' },
            count: { $sum: 1 },
            sampleTraceId: { $last: '$traceId' },
            lastAt: { $max: '$startedAt' },
          },
        },
        { $match: { count: { $gte: minExtFailures } } },
        { $limit: 5 },
      ])
      .exec();

    for (const row of extRows) {
      candidates.push({
        issueType: 'warning',
        category: 'external_api_error',
        fingerprintKey: `warn-ext:${row._id.serviceName}:${row._id.operationName}`,
        title: `Repeated external API failures: ${row._id.operationName}`.slice(0, 240),
        summary: `${row.count} failed outgoing HTTP calls in ${rule.evaluationWindowMinutes}m from ${row._id.serviceName}.`,
        environment: env,
        serviceName: row._id.serviceName,
        endpoint: row._id.operationName,
        affectedServices: [row._id.serviceName],
        occurrenceCount: row.count,
        isUserFacing: false,
        errorRatePercent: null,
        firstSeenAt: windowStart,
        lastSeenAt: row.lastAt,
        linkedErrorGroupIds: [],
        sampleTraceIds: [row.sampleTraceId],
        deploymentCorrelation: null,
        evidence: {
          reason: `External dependency ${row._id.operationName} failed ${row.count} times within ${rule.evaluationWindowMinutes}m (warning threshold: ${minExtFailures}).`,
          detectionTime: now.toISOString(),
          windowMinutes: rule.evaluationWindowMinutes,
          baselineWindowMinutes: null,
          currentValue: row.count,
          baselineValue: minExtFailures,
          changePercent: computePercentChange(row.count, minExtFailures),
          unit: 'failures',
          confidence: computeConfidence({ sampleCount: row.count }),
          sampleCount: row.count,
          baselineSampleCount: null,
          affectedEndpoint: row._id.operationName,
          affectedService: row._id.serviceName,
          relevantTelemetry: [
            {
              kind: 'trace',
              id: row.sampleTraceId,
              label: `Failed external call ${row._id.operationName}`,
              timestamp: row.lastAt.toISOString(),
            },
          ],
        },
      });
    }

    // 3. Approaching error-rate threshold warning
    const errThreshold = rule.thresholds?.errorRatePercent ?? 5;
    const warnErrFloor = round2(errThreshold * ratio);
    const [svcStats] = await this.traceModel
      .aggregate<{ total: number; failed: number }>([
        {
          $match: {
            projectId: rule.projectId,
            environment: env,
            startedAt: { $gte: windowStart, $lte: now },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
          },
        },
      ])
      .exec();
    if (svcStats && svcStats.total >= 10) {
      const rate = round2((svcStats.failed / svcStats.total) * 100);
      if (rate >= warnErrFloor && rate < errThreshold) {
        candidates.push({
          issueType: 'warning',
          category: 'performance_issue',
          fingerprintKey: `warn-err-approaching:${env}`,
          title: `Approaching error-rate threshold (${env})`.slice(0, 240),
          summary: `Current error rate is ${rate}%, approaching the ${errThreshold}% alert threshold.`,
          environment: env,
          serviceName: null,
          endpoint: null,
          affectedServices: [],
          occurrenceCount: svcStats.failed,
          isUserFacing: true,
          errorRatePercent: rate,
          firstSeenAt: windowStart,
          lastSeenAt: now,
          linkedErrorGroupIds: [],
          sampleTraceIds: [],
          deploymentCorrelation: null,
          evidence: {
            reason: `Error rate (${rate}%) reached >= ${Math.round(ratio * 100)}% of the configured ${errThreshold}% critical threshold.`,
            detectionTime: now.toISOString(),
            windowMinutes: rule.evaluationWindowMinutes,
            baselineWindowMinutes: null,
            currentValue: rate,
            baselineValue: errThreshold,
            changePercent: computePercentChange(rate, errThreshold),
            unit: '%',
            confidence: computeConfidence({ sampleCount: svcStats.total }),
            sampleCount: svcStats.total,
            baselineSampleCount: null,
            affectedEndpoint: null,
            affectedService: null,
            relevantTelemetry: [],
          },
        });
      }
    }

    // 4. Real MongoDB connection pool pressure (only when serverStatus is permitted)
    if (this.connection?.readyState === 1 && this.connection.db) {
      try {
        const status = (await this.connection.db.admin().serverStatus()) as {
          connections?: { current?: number; available?: number };
        };
        const current = status?.connections?.current;
        const available = status?.connections?.available;
        if (typeof current === 'number' && typeof available === 'number' && current + available > 0) {
          const total = current + available;
          const utilization = current / total;
          if (utilization >= poolRatio) {
            candidates.push({
              issueType: 'warning',
              category: 'database_error',
              fingerprintKey: `warn-db-pool:${env}`,
              title: 'Database connection pool pressure',
              summary: `MongoDB connection utilization is ${Math.round(utilization * 100)}% (${current} active / ${total} capacity).`,
              environment: env,
              serviceName: 'mongodb',
              endpoint: null,
              affectedServices: ['mongodb'],
              occurrenceCount: 1,
              isUserFacing: false,
              errorRatePercent: null,
              firstSeenAt: now,
              lastSeenAt: now,
              linkedErrorGroupIds: [],
              sampleTraceIds: [],
              deploymentCorrelation: null,
              evidence: {
                reason: `Live MongoDB serverStatus reports ${Math.round(utilization * 100)}% connection utilization (warning threshold: ${Math.round(poolRatio * 100)}%).`,
                detectionTime: now.toISOString(),
                windowMinutes: rule.evaluationWindowMinutes,
                baselineWindowMinutes: null,
                currentValue: round2(utilization * 100),
                baselineValue: round2(poolRatio * 100),
                changePercent: computePercentChange(utilization, poolRatio),
                unit: '%',
                confidence: 'high',
                sampleCount: total,
                baselineSampleCount: null,
                affectedEndpoint: null,
                affectedService: 'mongodb',
                relevantTelemetry: [],
              },
            });
          }
        }
      } catch {
        // Restricted MongoDB tiers disallow serverStatus; do not fabricate pressure warnings.
      }
    }

    return candidates;
  }

  private async upsertIssue(
    rule: DetectionRuleDocument,
    candidate: CandidateIssue,
    now: Date,
  ): Promise<'created' | 'updated' | 'reopened' | 'unchanged'> {
    const fingerprint = buildIssueFingerprint({
      projectId: rule.projectId.toString(),
      issueType: candidate.issueType,
      category: candidate.category,
      environment: candidate.environment,
      serviceName: candidate.serviceName,
      endpoint: candidate.endpoint,
      key: candidate.fingerprintKey,
    });

    const existing = await this.issueModel
      .findOne({ projectId: rule.projectId, fingerprint })
      .exec();

    const durationMinutes = Math.max(
      1,
      Math.round((candidate.lastSeenAt.getTime() - candidate.firstSeenAt.getTime()) / 60_000),
    );
    const priority = calculateIssuePriority({
      issueType: candidate.issueType,
      category: candidate.category,
      occurrenceCount: existing
        ? Math.max(existing.occurrenceCount, candidate.occurrenceCount)
        : candidate.occurrenceCount,
      affectedServiceCount: Math.max(1, candidate.affectedServices.length),
      isUserFacing: candidate.isUserFacing,
      changePercent: candidate.evidence.changePercent,
      durationMinutes,
      isRegression: candidate.isRegression,
      isReopened: Boolean(existing?.status === 'resolved' && candidate.lastSeenAt > (existing.resolvedAt ?? new Date(0))),
      isProduction: candidate.environment === 'production',
      errorRatePercent: candidate.errorRatePercent,
    });

    if (!existing) {
      const created = await this.issueModel.create({
        projectId: rule.projectId,
        fingerprint,
        issueType: candidate.issueType,
        category: candidate.category,
        severity: priority.severity,
        priorityScore: priority.score,
        priorityFactors: priority.factors,
        status: 'open',
        title: candidate.title,
        summary: candidate.summary,
        environment: candidate.environment,
        serviceName: candidate.serviceName,
        endpoint: candidate.endpoint,
        affectedServices: candidate.affectedServices,
        affectedEnvironments: [candidate.environment],
        occurrenceCount: Math.max(1, candidate.occurrenceCount),
        firstSeenAt: candidate.firstSeenAt,
        lastSeenAt: candidate.lastSeenAt,
        lastEvaluatedAt: now,
        resolvedAt: null,
        reopenedAt: null,
        lastAlertedAt: now,
        ruleId: rule._id,
        linkedErrorGroupIds: candidate.linkedErrorGroupIds,
        sampleTraceIds: candidate.sampleTraceIds,
        deploymentCorrelation: candidate.deploymentCorrelation,
        evidence: candidate.evidence,
        statusHistory: [
          {
            fromStatus: null,
            toStatus: 'open',
            reason: `Automatically detected by rule "${rule.name}".`,
            changedAt: now,
            actorId: null,
          },
        ],
      });

      this.liveEventsService?.emit({
        id: `issue:${created._id.toString()}`,
        kind: 'alert',
        projectId: rule.projectId.toString(),
        environment: candidate.environment,
        serviceName: candidate.serviceName,
        title: `[${priority.severity.toUpperCase()}] ${candidate.title}`.slice(0, 180),
        subtitle: candidate.summary.slice(0, 220),
        status:
          priority.severity === 'critical' || priority.severity === 'high'
            ? 'error'
            : 'warning',
        statusCode: null,
        duration: null,
        traceId: candidate.sampleTraceIds[0] ?? null,
        errorGroupId: candidate.linkedErrorGroupIds[0] ?? null,
        httpMethod: null,
        timestamp: now.toISOString(),
      });

      return 'created';
    }

    const cooldownMs = Math.max(0, rule.cooldownMinutes) * 60_000;
    const canReopen =
      existing.status === 'resolved' &&
      existing.resolvedAt !== null &&
      candidate.lastSeenAt > existing.resolvedAt;

    existing.lastEvaluatedAt = now;
    existing.severity = priority.severity;
    existing.priorityScore = priority.score;
    existing.priorityFactors = priority.factors;
    existing.summary = candidate.summary;
    existing.evidence = candidate.evidence;
    if (candidate.lastSeenAt > existing.lastSeenAt) {
      existing.lastSeenAt = candidate.lastSeenAt;
    }
    if (candidate.firstSeenAt < existing.firstSeenAt) {
      existing.firstSeenAt = candidate.firstSeenAt;
    }
    existing.occurrenceCount =
      candidate.issueType === 'error' || candidate.issueType === 'regression'
        ? Math.max(existing.occurrenceCount, candidate.occurrenceCount)
        : existing.occurrenceCount + 1;
    existing.affectedServices = Array.from(
      new Set([...existing.affectedServices, ...candidate.affectedServices]),
    );
    existing.linkedErrorGroupIds = Array.from(
      new Set([...existing.linkedErrorGroupIds, ...candidate.linkedErrorGroupIds]),
    ).slice(0, 20);
    existing.sampleTraceIds = Array.from(
      new Set([...candidate.sampleTraceIds, ...existing.sampleTraceIds]),
    ).slice(0, 15);
    if (candidate.deploymentCorrelation && !existing.deploymentCorrelation) {
      existing.deploymentCorrelation = candidate.deploymentCorrelation;
    }

    if (canReopen) {
      existing.status = 'open';
      existing.reopenedAt = now;
      existing.resolvedAt = null;
      existing.statusHistory = [
        ...(existing.statusHistory ?? []).slice(-49),
        {
          fromStatus: 'resolved',
          toStatus: 'open',
          reason: `Reopened by rule "${rule.name}" after new telemetry occurred.`,
          changedAt: now,
          actorId: null,
        },
      ];
      existing.lastAlertedAt = now;
      await existing.save();
      return 'reopened';
    }

    const shouldNotify =
      existing.status !== 'ignored' &&
      (!existing.lastAlertedAt ||
        now.getTime() - existing.lastAlertedAt.getTime() >= cooldownMs);
    if (shouldNotify) {
      existing.lastAlertedAt = now;
    }

    await existing.save();
    return 'updated';
  }
}
