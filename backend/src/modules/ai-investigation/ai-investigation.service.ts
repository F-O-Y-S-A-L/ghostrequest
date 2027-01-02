import {
  BadGatewayException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import {
  ErrorGroup,
  type ErrorGroupDocument,
} from '../errors/schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  type ErrorOccurrenceDocument,
} from '../errors/schemas/error-occurrence.schema.js';
import { Issue, type IssueDocument } from '../issues/schemas/issue.schema.js';
import { LogEntry, type LogEntryDocument } from '../logs/schemas/log-entry.schema.js';
import { ProjectsService } from '../projects/projects.service.js';
import { Span, type SpanDocument } from '../telemetry/schemas/span.schema.js';
import { Trace, type TraceDocument } from '../telemetry/schemas/trace.schema.js';
import {
  buildChronologicalTimeline,
  type CompactEvidenceBundle,
  computeEvidenceHash,
  computeRelatedIssues,
  enforceTokenBudget,
  evaluateFixVerification,
  normalizeInvestigationResult,
  type ParsedStackFrame,
  parseStackFrames,
  PROMPT_VERSION,
  RCA_RESPONSE_SCHEMA,
  RCA_SYSTEM_INSTRUCTION,
  redactForAi,
  redactObjectForAi,
} from './investigation-evidence.util.js';
import {
  AI_PROVIDER_TOKEN,
  type AiProvider,
  AiProviderError,
} from './providers/ai-provider.interface.js';
import {
  type FixVerificationMetrics,
  type FixVerificationResult,
  type InvestigationEvidenceStats,
  type InvestigationTimelineEvent,
  IssueInvestigation,
  type IssueInvestigationDocument,
  type RelatedIssueSummary,
} from './schemas/investigation.schema.js';

const LOCK_TTL_MS = 90_000;
const MAX_TRACES = 12;
const MAX_SPANS = 32;
const MAX_LOGS = 24;
const MAX_ERROR_GROUPS = 6;
const MAX_HISTORY = 25;

export interface CollectedEvidence {
  issue: IssueDocument;
  evidenceHash: string;
  bundle: CompactEvidenceBundle;
  serializedInput: string;
  truncated: boolean;
  timeline: InvestigationTimelineEvent[];
  relatedIssues: RelatedIssueSummary[];
  stackFrames: ParsedStackFrame[];
  hasUserCodeContext: boolean;
  evidenceStats: InvestigationEvidenceStats;
}

@Injectable()
export class AiInvestigationService {
  private readonly logger = new Logger(AiInvestigationService.name);
  private readonly maxInputChars: number;
  private readonly defaultSlowThresholdMs: number;
  private readonly aiThinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
  private readonly aiRequestTimeoutMs: number;
  private readonly aiMaxRetries: number;

  constructor(
    @InjectModel(IssueInvestigation.name)
    private readonly investigationModel: Model<IssueInvestigationDocument>,
    @InjectModel(Issue.name)
    private readonly issueModel: Model<IssueDocument>,
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    @InjectModel(ErrorOccurrence.name)
    private readonly errorOccurrenceModel: Model<ErrorOccurrenceDocument>,
    @InjectModel(Trace.name)
    private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name)
    private readonly spanModel: Model<SpanDocument>,
    @InjectModel(LogEntry.name)
    private readonly logModel: Model<LogEntryDocument>,
    private readonly projectsService: ProjectsService,
    private readonly configService: ConfigService,
    @Inject(AI_PROVIDER_TOKEN) private readonly aiProvider: AiProvider,
  ) {
    const appConfig = this.configService.getOrThrow<AppConfig>('app');
    this.maxInputChars = appConfig.aiMaxInputChars ?? 24_000;
    this.defaultSlowThresholdMs = appConfig.defaultSlowTraceThresholdMs ?? 500;
    this.aiThinkingLevel = appConfig.aiThinkingLevel ?? 'medium';
    this.aiRequestTimeoutMs = appConfig.aiRequestTimeoutMs ?? 30_000;
    this.aiMaxRetries = appConfig.aiMaxRetries ?? 2;
  }

  private async assertOwnedIssue(
    ownerId: string,
    projectId: string,
    issueId: string,
  ): Promise<{ projectObjId: Types.ObjectId; issue: IssueDocument }> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    if (!Types.ObjectId.isValid(issueId)) {
      throw new NotFoundException('Issue not found.');
    }
    const projectObjId = project._id;
    const issue = await this.issueModel
      .findOne({ _id: new Types.ObjectId(issueId), projectId: projectObjId })
      .exec();
    if (!issue) {
      throw new NotFoundException('Issue not found.');
    }
    return { projectObjId, issue };
  }

  private toHttpException(err: AiProviderError): HttpException {
    if (err.httpStatus === 503) return new ServiceUnavailableException(err.message);
    if (err.httpStatus === 429) {
      return new HttpException({ code: err.code, message: err.message }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (err.httpStatus === 400) {
      return new HttpException({ code: err.code, message: err.message }, HttpStatus.BAD_REQUEST);
    }
    if (err.httpStatus === 504) {
      return new HttpException({ code: err.code, message: err.message }, HttpStatus.GATEWAY_TIMEOUT);
    }
    return new BadGatewayException({ code: err.code, message: err.message });
  }

  private serializeInvestigation(
    doc: IssueInvestigationDocument,
    extra?: { cacheHit?: boolean; isStale?: boolean },
  ): Record<string, unknown> & { status: string; cacheHit?: boolean; isStale?: boolean } {
    const json = (typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc }) as Record<
      string,
      unknown
    >;
    return {
      ...json,
      status: String(json.status ?? doc.status),
      ...extra,
    };
  }

  async collectEvidence(
    projectObjId: Types.ObjectId,
    issue: IssueDocument,
    codeContext?: string,
  ): Promise<CollectedEvidence> {
    let redactedCount = 0;

    const validGroupIds = (issue.linkedErrorGroupIds ?? [])
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id))
      .slice(0, MAX_ERROR_GROUPS);

    const errorGroups =
      validGroupIds.length > 0
        ? await this.errorGroupModel
            .find({ _id: { $in: validGroupIds }, projectId: projectObjId })
            .sort({ lastSeenAt: -1 })
            .limit(MAX_ERROR_GROUPS)
            .lean()
            .exec()
        : [];

    const traceIdSet = new Set<string>(issue.sampleTraceIds ?? []);
    for (const g of errorGroups) {
      if (g.latestTraceId) traceIdSet.add(g.latestTraceId);
    }
    const seedTraceIds = [...traceIdSet].slice(0, MAX_TRACES);

    let traces =
      seedTraceIds.length > 0
        ? await this.traceModel
            .find({ projectId: projectObjId, traceId: { $in: seedTraceIds } })
            .sort({ startedAt: -1 })
            .limit(MAX_TRACES)
            .lean()
            .exec()
        : [];

    // If sample trace IDs were absent or sparse, query recent relevant traces around the issue window.
    if (traces.length < 4) {
      const fallbackFilter: Record<string, unknown> = {
        projectId: projectObjId,
        environment: issue.environment,
        startedAt: {
          $gte: new Date(issue.firstSeenAt.getTime() - 15 * 60_000),
          $lte: new Date(issue.lastSeenAt.getTime() + 15 * 60_000),
        },
      };
      if (issue.serviceName) fallbackFilter.serviceName = issue.serviceName;
      if (issue.endpoint) fallbackFilter.operationName = issue.endpoint;

      const extraTraces = await this.traceModel
        .find(fallbackFilter)
        .sort({ startedAt: -1 })
        .limit(MAX_TRACES)
        .lean()
        .exec();

      const seen = new Set(traces.map((t) => t.traceId));
      for (const t of extraTraces) {
        if (!seen.has(t.traceId) && traces.length < MAX_TRACES) {
          traces.push(t);
          seen.add(t.traceId);
        }
      }
    }

    const activeTraceIds = traces.map((t) => t.traceId);
    const spans =
      activeTraceIds.length > 0
        ? await this.spanModel
            .find({ projectId: projectObjId, traceId: { $in: activeTraceIds } })
            .sort({ startedAt: 1 })
            .limit(MAX_SPANS)
            .lean()
            .exec()
        : [];

    const logQueryOr: Array<Record<string, unknown>> = [];
    if (activeTraceIds.length > 0) logQueryOr.push({ traceId: { $in: activeTraceIds } });
    if (validGroupIds.length > 0) logQueryOr.push({ errorGroupId: { $in: validGroupIds } });
    if (logQueryOr.length === 0) {
      const fallbackLog: Record<string, unknown> = {
        projectId: projectObjId,
        environment: issue.environment,
        level: { $in: ['error', 'warn'] },
        timestamp: {
          $gte: new Date(issue.firstSeenAt.getTime() - 15 * 60_000),
          $lte: new Date(issue.lastSeenAt.getTime() + 15 * 60_000),
        },
      };
      if (issue.serviceName) fallbackLog.serviceName = issue.serviceName;
      logQueryOr.push(fallbackLog);
    }

    const logs = await this.logModel
      .find({ projectId: projectObjId, $or: logQueryOr })
      .sort({ timestamp: -1 })
      .limit(MAX_LOGS)
      .lean()
      .exec();

    // Parse real stack frames from captured error groups and error spans.
    const stackFrames: ParsedStackFrame[] = [];
    const seenFrameKey = new Set<string>();
    const addFrames = (stack: string | null | undefined) => {
      for (const frame of parseStackFrames(stack, 12)) {
        const key = `${frame.file}:${frame.line ?? ''}:${frame.fn ?? ''}`;
        if (!seenFrameKey.has(key) && stackFrames.length < 16) {
          seenFrameKey.add(key);
          stackFrames.push(frame);
        }
      }
    };
    for (const g of errorGroups) addFrames(g.sampleStackTrace);
    for (const s of spans) addFrames(s.error?.stackTrace);

    // Build chronological timeline from real telemetry.
    const timelineRes = buildChronologicalTimeline({
      issue: {
        firstSeenAt: issue.firstSeenAt,
        lastSeenAt: issue.lastSeenAt,
        deploymentCorrelation: issue.deploymentCorrelation,
      },
      traces: traces.map((t) => ({
        traceId: t.traceId,
        serviceName: t.serviceName,
        operationName: t.operationName,
        httpMethod: t.httpMethod,
        statusCode: t.statusCode,
        duration: t.duration,
        status: t.status,
        errorCount: t.errorCount,
        startedAt: t.startedAt,
      })),
      spans: spans.map((s) => ({
        traceId: s.traceId,
        serviceName: s.serviceName,
        eventType: s.eventType,
        operationName: s.operationName,
        duration: s.duration,
        status: s.status,
        startedAt: s.startedAt,
        error: s.error,
        response: s.response,
      })),
      errorGroups: errorGroups.map((g) => ({
        id: String(g._id),
        name: g.name,
        message: g.message,
        operationName: g.operationName,
        statusCode: g.statusCode,
        firstSeenAt: g.firstSeenAt,
        lastSeenAt: g.lastSeenAt,
        occurrenceCount: g.occurrenceCount,
      })),
      logs: logs.map((l) => ({
        timestamp: l.timestamp,
        level: l.level,
        serviceName: l.serviceName,
        message: l.message,
        traceId: l.traceId,
      })),
      slowThresholdMs: this.defaultSlowThresholdMs,
    });
    redactedCount += timelineRes.redactedCount;

    // Fetch candidate historical issues in the same project for related-issue detection.
    const otherIssues = await this.issueModel
      .find({ projectId: projectObjId, _id: { $ne: issue._id } })
      .sort({ lastSeenAt: -1 })
      .limit(40)
      .lean()
      .exec();

    const candidateGroupIds = [
      ...new Set(
        otherIssues.flatMap((oi) =>
          (oi.linkedErrorGroupIds ?? []).filter((id) => Types.ObjectId.isValid(id)),
        ),
      ),
    ]
      .slice(0, 60)
      .map((id) => new Types.ObjectId(id));

    const candGroups =
      candidateGroupIds.length > 0
        ? await this.errorGroupModel
            .find({ _id: { $in: candidateGroupIds }, projectId: projectObjId })
            .select({ _id: 1, sampleStackTrace: 1 })
            .lean()
            .exec()
        : [];
    const candGroupFiles = new Map<string, string[]>();
    for (const cg of candGroups) {
      candGroupFiles.set(
        String(cg._id),
        parseStackFrames(cg.sampleStackTrace, 8).map((f) => f.file),
      );
    }

    const relatedIssues = computeRelatedIssues(
      {
        id: String(issue._id),
        fingerprint: issue.fingerprint,
        title: issue.title,
        category: issue.category,
        severity: issue.severity,
        status: issue.status,
        serviceName: issue.serviceName,
        endpoint: issue.endpoint,
        affectedServices: issue.affectedServices ?? [],
        linkedErrorGroupIds: issue.linkedErrorGroupIds ?? [],
        stackFiles: stackFrames.map((f) => f.file),
      },
      otherIssues.map((oi) => ({
        id: String(oi._id),
        fingerprint: oi.fingerprint,
        title: oi.title,
        category: oi.category,
        severity: oi.severity,
        status: oi.status,
        serviceName: oi.serviceName,
        endpoint: oi.endpoint,
        affectedServices: oi.affectedServices ?? [],
        linkedErrorGroupIds: oi.linkedErrorGroupIds ?? [],
        statusHistory: oi.statusHistory ?? [],
        stackFiles: (oi.linkedErrorGroupIds ?? []).flatMap(
          (gid) => candGroupFiles.get(gid) ?? [],
        ),
      })),
    );

    const scrubText = (val: string | null | undefined, maxLen = 800): string | null => {
      if (!val) return null;
      const r = redactForAi(val, maxLen);
      redactedCount += r.redactedCount;
      return r.text;
    };

    const scrubbedCodeContext =
      typeof codeContext === 'string' && codeContext.trim().length > 0
        ? scrubText(codeContext.trim(), 8_000)
        : null;

    const bundle: CompactEvidenceBundle = {
      issue: {
        id: String(issue._id),
        title: scrubText(issue.title, 240),
        summary: scrubText(issue.summary, 1024),
        issueType: issue.issueType,
        category: issue.category,
        severity: issue.severity,
        status: issue.status,
        environment: issue.environment,
        serviceName: issue.serviceName,
        endpoint: issue.endpoint,
        affectedServices: issue.affectedServices ?? [],
        occurrenceCount: issue.occurrenceCount,
        firstSeenAt: issue.firstSeenAt.toISOString(),
        lastSeenAt: issue.lastSeenAt.toISOString(),
        deploymentCorrelation: issue.deploymentCorrelation ?? null,
        detectionEvidence: {
          reason: scrubText(issue.evidence?.reason, 500),
          currentValue: issue.evidence?.currentValue ?? null,
          baselineValue: issue.evidence?.baselineValue ?? null,
          changePercent: issue.evidence?.changePercent ?? null,
          unit: issue.evidence?.unit ?? null,
          sampleCount: issue.evidence?.sampleCount ?? 0,
        },
      },
      errorGroups: errorGroups.map((g) => ({
        id: String(g._id),
        name: g.name,
        message: scrubText(g.message, 600),
        operationName: g.operationName,
        errorCategory: g.errorCategory,
        statusCode: g.statusCode,
        occurrenceCount: g.occurrenceCount,
        affectedTraceCount: g.affectedTraceCount,
        sampleStackTrace: scrubText(g.sampleStackTrace, 2400),
      })),
      traces: traces.map((t) => ({
        traceId: t.traceId,
        serviceName: t.serviceName,
        operationName: t.operationName,
        httpMethod: t.httpMethod,
        statusCode: t.statusCode,
        durationMs: t.duration,
        status: t.status,
        errorCount: t.errorCount,
        startedAt: t.startedAt.toISOString(),
      })),
      spans: spans.map((s) => {
        const meta = redactObjectForAi(s.metadata);
        redactedCount += meta.redactedCount;
        return {
          traceId: s.traceId,
          serviceName: s.serviceName,
          eventType: s.eventType,
          operationName: scrubText(s.operationName, 200),
          durationMs: s.duration,
          status: s.status,
          statusCode: s.response?.statusCode ?? null,
          errorName: s.error?.name ?? null,
          errorMessage: scrubText(s.error?.message, 400),
          metadata: meta.value,
        };
      }),
      logs: logs.map((l) => {
        const meta = redactObjectForAi(l.metadata);
        redactedCount += meta.redactedCount;
        return {
          timestamp: l.timestamp.toISOString(),
          level: l.level,
          serviceName: l.serviceName,
          traceId: l.traceId,
          message: scrubText(l.message, 500),
          metadata: meta.value,
        };
      }),
      timeline: timelineRes.events,
      relatedIssues,
      stackFrames,
      userProvidedCodeContext: scrubbedCodeContext,
    };

    const budget = enforceTokenBudget(bundle, this.maxInputChars);

    const evidenceHash = computeEvidenceHash({
      promptVersion: PROMPT_VERSION,
      issueId: String(issue._id),
      occurrenceCount: issue.occurrenceCount,
      lastSeenAt: issue.lastSeenAt.toISOString(),
      errorGroupIds: errorGroups.map((g) => `${g._id}:${g.occurrenceCount}`).sort(),
      traceIds: traces.map((t) => t.traceId).sort(),
      logCount: logs.length,
      codeContextHash: scrubbedCodeContext
        ? computeEvidenceHash({ code: scrubbedCodeContext })
        : null,
    });

    const hasUserCodeContext = Boolean(scrubbedCodeContext);
    const evidenceStats: InvestigationEvidenceStats = {
      tracesIncluded: traces.length,
      spansIncluded: spans.length,
      logsIncluded: logs.length,
      errorGroupsIncluded: errorGroups.length,
      charsUsed: budget.charsUsed,
      redactedCount,
      codeContextAvailable: hasUserCodeContext,
    };

    return {
      issue,
      evidenceHash,
      bundle,
      serializedInput: budget.serialized,
      truncated: budget.truncated,
      timeline: timelineRes.events,
      relatedIssues,
      stackFrames,
      hasUserCodeContext,
      evidenceStats,
    };
  }

  async getEvidencePreview(ownerId: string, projectId: string, issueId: string) {
    const { projectObjId, issue } = await this.assertOwnedIssue(ownerId, projectId, issueId);
    const evidence = await this.collectEvidence(projectObjId, issue);
    return {
      issueId: String(issue._id),
      aiConfigured: this.aiProvider.isConfigured(),
      provider: this.aiProvider.providerName,
      model: this.aiProvider.defaultModel,
      evidenceHash: evidence.evidenceHash,
      evidenceStats: evidence.evidenceStats,
      estimatedInputTokens: Math.max(1, Math.ceil(evidence.serializedInput.length / 4)),
      truncatedForBudget: evidence.truncated,
      stackFrames: evidence.stackFrames,
      timeline: evidence.timeline,
      relatedIssues: evidence.relatedIssues,
    };
  }

  async listHistory(ownerId: string, projectId: string, issueId: string) {
    const { projectObjId, issue } = await this.assertOwnedIssue(ownerId, projectId, issueId);
    const items = await this.investigationModel
      .find({ projectId: projectObjId, issueId: issue._id })
      .sort({ createdAt: -1 })
      .limit(MAX_HISTORY)
      .exec();

    const currentLastSeen = issue.lastSeenAt.getTime();
    return {
      aiConfigured: this.aiProvider.isConfigured(),
      provider: this.aiProvider.providerName,
      model: this.aiProvider.defaultModel,
      items: items.map((doc) => {
        const isStale =
          doc.status === 'completed' &&
          doc.issueLastSeenSnapshot.getTime() < currentLastSeen;
        return this.serializeInvestigation(doc, { isStale: doc.isStale || isStale });
      }),
    };
  }

  async getInvestigation(
    ownerId: string,
    projectId: string,
    issueId: string,
    investigationId: string,
  ) {
    const { projectObjId, issue } = await this.assertOwnedIssue(ownerId, projectId, issueId);
    if (!Types.ObjectId.isValid(investigationId)) {
      throw new NotFoundException('Investigation not found.');
    }
    const doc = await this.investigationModel
      .findOne({
        _id: new Types.ObjectId(investigationId),
        projectId: projectObjId,
        issueId: issue._id,
      })
      .exec();
    if (!doc) {
      throw new NotFoundException('Investigation not found.');
    }
    const isStale =
      doc.status === 'completed' &&
      doc.issueLastSeenSnapshot.getTime() < issue.lastSeenAt.getTime();
    return this.serializeInvestigation(doc, { isStale: doc.isStale || isStale });
  }

  private async runProviderAndPersist(
    doc: IssueInvestigationDocument,
    evidence: CollectedEvidence,
    lockOwner: string,
  ) {
    const startedAt = Date.now();
    try {
      const response = await this.aiProvider.generateStructured<Record<string, unknown>>({
        systemInstruction: RCA_SYSTEM_INSTRUCTION,
        input: evidence.serializedInput,
        responseSchema: RCA_RESPONSE_SCHEMA,
        thinkingLevel: this.aiThinkingLevel,
        timeoutMs: this.aiRequestTimeoutMs,
        maxRetries: this.aiMaxRetries,
      });

      const normalized = normalizeInvestigationResult(
        response.data,
        evidence.stackFrames,
        evidence.hasUserCodeContext,
      );

      const updated = await this.investigationModel
        .findOneAndUpdate(
          { _id: doc._id, lockOwner },
          {
            $set: {
              status: 'completed',
              provider: response.provider,
              model: response.model,
              inputTokensEstimate: response.inputTokensEstimate,
              outputTokensEstimate: response.outputTokensEstimate,
              totalDurationMs: response.durationMs,
              attemptCount: response.attempts,
              completedAt: new Date(),
              result: normalized,
              error: null,
              isStale: false,
              lockOwner: null,
              lockExpiresAt: null,
            },
          },
          { new: true },
        )
        .exec();

      return this.serializeInvestigation(updated ?? doc, { cacheHit: false });
    } catch (err) {
      const providerErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError(
              'AI_PROVIDER_ERROR',
              err instanceof Error ? err.message : 'Unexpected AI investigation failure.',
              false,
              502,
            );

      await this.investigationModel
        .findOneAndUpdate(
          { _id: doc._id, lockOwner },
          {
            $set: {
              status: 'failed',
              totalDurationMs: Date.now() - startedAt,
              error: {
                code: providerErr.code,
                message: providerErr.message,
                retryable: providerErr.retryable,
              },
              result: null,
              lockOwner: null,
              lockExpiresAt: null,
            },
          },
        )
        .exec();

      this.logger.warn(
        `AI investigation failed for issue=${String(evidence.issue._id)} code=${providerErr.code}: ${providerErr.message}`,
      );
      throw this.toHttpException(providerErr);
    }
  }

  async analyzeIssue(
    ownerId: string,
    projectId: string,
    issueId: string,
    options: { force?: boolean; codeContext?: string } = {},
  ) {
    const { projectObjId, issue } = await this.assertOwnedIssue(ownerId, projectId, issueId);
    const now = new Date();

    // Prevent duplicate concurrent investigations for the same issue.
    const activeLock = await this.investigationModel
      .findOne({
        projectId: projectObjId,
        issueId: issue._id,
        status: 'processing',
        lockExpiresAt: { $gt: now },
      })
      .exec();

    if (activeLock) {
      throw new ConflictException(
        'An AI investigation is already in progress for this issue. Please wait for it to finish.',
      );
    }

    const evidence = await this.collectEvidence(projectObjId, issue, options.codeContext);

    // Reuse cached completed investigation when evidence digest has not changed (unless forced).
    if (!options.force) {
      const cached = await this.investigationModel
        .findOne({
          projectId: projectObjId,
          issueId: issue._id,
          evidenceHash: evidence.evidenceHash,
          status: 'completed',
        })
        .sort({ createdAt: -1 })
        .exec();

      if (cached) {
        return this.serializeInvestigation(cached, { cacheHit: true, isStale: false });
      }
    }

    const lockOwner = randomUUID();
    const doc = await this.investigationModel.create({
      projectId: projectObjId,
      issueId: issue._id,
      requestedByUserId: Types.ObjectId.isValid(ownerId)
        ? new Types.ObjectId(ownerId)
        : null,
      evidenceHash: evidence.evidenceHash,
      status: 'processing',
      provider: this.aiProvider.providerName,
      model: this.aiProvider.defaultModel,
      promptVersion: PROMPT_VERSION,
      inputTokensEstimate: Math.max(1, Math.ceil(evidence.serializedInput.length / 4)),
      outputTokensEstimate: 0,
      totalDurationMs: 0,
      attemptCount: 1,
      cachedFromInvestigationId: null,
      isStale: false,
      lockOwner,
      lockExpiresAt: new Date(Date.now() + LOCK_TTL_MS),
      completedAt: null,
      error: null,
      result: null,
      timeline: evidence.timeline,
      relatedIssues: evidence.relatedIssues,
      evidenceStats: evidence.evidenceStats,
      lastFixVerification: null,
      issueLastSeenSnapshot: issue.lastSeenAt,
    });

    // Mark older completed runs stale if new telemetry triggered regeneration.
    await this.investigationModel
      .updateMany(
        {
          projectId: projectObjId,
          issueId: issue._id,
          _id: { $ne: doc._id },
          status: 'completed',
          evidenceHash: { $ne: evidence.evidenceHash },
        },
        { $set: { isStale: true } },
      )
      .exec();

    return this.runProviderAndPersist(doc, evidence, lockOwner);
  }

  async retryInvestigation(
    ownerId: string,
    projectId: string,
    issueId: string,
    investigationId: string,
  ) {
    const { projectObjId, issue } = await this.assertOwnedIssue(ownerId, projectId, issueId);
    if (!Types.ObjectId.isValid(investigationId)) {
      throw new NotFoundException('Investigation not found.');
    }

    const now = new Date();
    const lockOwner = randomUUID();
    const existing = await this.investigationModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(investigationId),
          projectId: projectObjId,
          issueId: issue._id,
          status: 'failed',
          $or: [{ lockExpiresAt: null }, { lockExpiresAt: { $lte: now } }],
        },
        {
          $set: {
            status: 'processing',
            error: null,
            lockOwner,
            lockExpiresAt: new Date(Date.now() + LOCK_TTL_MS),
          },
          $inc: { attemptCount: 1 },
        },
        { new: true },
      )
      .exec();

    if (!existing) {
      const check = await this.investigationModel
        .findOne({
          _id: new Types.ObjectId(investigationId),
          projectId: projectObjId,
          issueId: issue._id,
        })
        .exec();
      if (!check) throw new NotFoundException('Investigation not found.');
      if (check.status === 'processing') {
        throw new ConflictException('This investigation is already running.');
      }
      throw new ConflictException('Only failed investigations can be retried.');
    }

    const evidence = await this.collectEvidence(projectObjId, issue);
    return this.runProviderAndPersist(existing, evidence, lockOwner);
  }

  private async computeWindowMetrics(
    projectObjId: Types.ObjectId,
    issue: IssueDocument,
    windowStart: Date,
    windowEnd: Date,
  ): Promise<FixVerificationMetrics> {
    const traceFilter: Record<string, unknown> = {
      projectId: projectObjId,
      environment: issue.environment,
      startedAt: { $gte: windowStart, $lt: windowEnd },
    };
    if (issue.serviceName) traceFilter.serviceName = issue.serviceName;
    if (issue.endpoint) traceFilter.operationName = issue.endpoint;

    const traces = await this.traceModel
      .find(traceFilter)
      .select({ duration: 1, status: 1, errorCount: 1 })
      .lean()
      .exec();

    const traceCount = traces.length;
    const errorTraceCount = traces.filter(
      (t) => t.status === 'error' || t.errorCount > 0,
    ).length;

    const durations = traces.map((t) => t.duration).sort((a, b) => a - b);
    const avgLatencyMs =
      durations.length > 0
        ? Math.round(durations.reduce((acc, v) => acc + v, 0) / durations.length)
        : null;
    const p95LatencyMs =
      durations.length > 0
        ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))]
        : null;

    const validGroupIds = (issue.linkedErrorGroupIds ?? [])
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));

    let errorOccurrenceCount = errorTraceCount;
    if (validGroupIds.length > 0) {
      errorOccurrenceCount = await this.errorOccurrenceModel
        .countDocuments({
          projectId: projectObjId,
          errorGroupId: { $in: validGroupIds },
          occurredAt: { $gte: windowStart, $lt: windowEnd },
        })
        .exec();
    }

    const errorRatePercent =
      traceCount > 0 ? Number(((errorTraceCount / traceCount) * 100).toFixed(1)) : 0;

    return {
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString(),
      traceCount,
      errorTraceCount,
      errorOccurrenceCount,
      errorRatePercent,
      avgLatencyMs,
      p95LatencyMs,
    };
  }

  async verifyFix(
    ownerId: string,
    projectId: string,
    issueId: string,
    options: { since?: string; windowMinutes?: number } = {},
  ): Promise<FixVerificationResult> {
    const { projectObjId, issue } = await this.assertOwnedIssue(ownerId, projectId, issueId);
    const windowMinutes = options.windowMinutes ?? 60;
    const windowMs = windowMinutes * 60_000;

    const refDate = options.since
      ? new Date(options.since)
      : issue.resolvedAt
        ? issue.resolvedAt
        : new Date(Date.now() - windowMs);

    const beforeStart = new Date(refDate.getTime() - windowMs);
    const beforeEnd = refDate;
    const afterStart = refDate;
    const afterEnd = new Date(Math.min(Date.now(), refDate.getTime() + windowMs));

    const [before, after] = await Promise.all([
      this.computeWindowMetrics(projectObjId, issue, beforeStart, beforeEnd),
      this.computeWindowMetrics(projectObjId, issue, afterStart, afterEnd),
    ]);

    const verification = evaluateFixVerification({
      referenceTimestamp: refDate,
      windowMinutes,
      before,
      after,
    });

    // Attach latest fix verification to the most recent completed investigation if present.
    await this.investigationModel
      .findOneAndUpdate(
        { projectId: projectObjId, issueId: issue._id, status: 'completed' },
        { $set: { lastFixVerification: verification } },
        { sort: { createdAt: -1 } },
      )
      .exec();

    return verification;
  }
}
