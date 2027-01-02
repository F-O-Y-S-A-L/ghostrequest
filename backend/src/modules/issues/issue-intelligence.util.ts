import { createHash } from 'node:crypto';
import type {
  ConfidenceLevel,
  IssueCategory,
  IssueDeploymentCorrelation,
  IssuePriorityFactors,
  IssueSeverity,
  IssueType,
} from './schemas/issue.schema.js';

export interface ClassificationContext {
  errorName?: string | null;
  message?: string | null;
  stackTrace?: string | null;
  operationName?: string | null;
  eventType?: string | null;
  statusCode?: number | null;
  serviceName?: string | null;
  logMessages?: string[];
  metadata?: Record<string, unknown> | null;
  issueType?: IssueType;
}

export function buildIssueFingerprint(parts: {
  projectId: string;
  issueType: IssueType;
  category: IssueCategory;
  environment: string;
  serviceName?: string | null;
  endpoint?: string | null;
  key: string;
}): string {
  const canonical = [
    parts.projectId,
    parts.issueType,
    parts.category,
    parts.environment.trim().toLowerCase(),
    (parts.serviceName ?? '*').trim().toLowerCase(),
    (parts.endpoint ?? '*').trim().toLowerCase(),
    parts.key.trim().toLowerCase(),
  ].join('|');
  return createHash('sha256').update(canonical).digest('hex').slice(0, 40);
}

/**
 * Deterministic multi-signal classifier using error context, stack traces,
 * event types, log text, and metadata rather than relying only on HTTP status codes.
 */
export function classifyIssueCategory(ctx: ClassificationContext): IssueCategory {
  if (ctx.issueType === 'anomaly' || ctx.issueType === 'warning') {
    const opText = `${ctx.eventType ?? ''} ${ctx.operationName ?? ''} ${ctx.message ?? ''}`.toLowerCase();
    if (ctx.eventType === 'db.query' || /mongodb|postgres|mysql|database|pool/.test(opText)) {
      return 'database_error';
    }
    if (ctx.eventType === 'http.client' || /external api|upstream/.test(opText)) {
      return 'external_api_error';
    }
    if (/latency|slow|duration|volume|throughput|threshold|performance/.test(opText)) {
      return 'performance_issue';
    }
  }

  const combined = [
    ctx.errorName ?? '',
    ctx.message ?? '',
    ctx.stackTrace?.slice(0, 1200) ?? '',
    ctx.operationName ?? '',
    (ctx.logMessages ?? []).slice(0, 5).join(' '),
    ctx.metadata ? JSON.stringify(ctx.metadata).slice(0, 600) : '',
  ]
    .join(' ')
    .toLowerCase();

  if (ctx.eventType === 'db.query') {
    return 'database_error';
  }

  // Configuration errors (missing env, invalid config, malformed DSN/URI, syntax in config)
  if (
    /missing\s+(required\s+)?env|environment\s+variable|invalid\s+config|configuration\s+error|missing\s+api\s+key|invalid\s+secret|secret\s+not\s+configured|cannot\s+read\s+config|eaddrinuse|enoent.*(\.env|config|cert|pem)|module_not_found/.test(
      combined,
    )
  ) {
    return 'configuration_error';
  }

  // Database errors
  if (
    /mongo(db|ose|error|servererror|networkerror|timeouterror)|dup(licate)?\s*key|e11000|postgres|pg_|mysql|sequelize|prisma|typeorm|redis|sql\s*(error|syntax)|deadlock|connection\s+pool|writeconflict|collection\s+not\s+found|cast\s+to\s+objectid/.test(
      combined,
    )
  ) {
    return 'database_error';
  }

  // Authentication / authorization errors (verified with context, not just statusCode)
  if (
    /unauthorized|unauthenticated|forbidden|invalid\s+token|jwt\s*(expired|malformed|invalid)|token\s+expired|jsonwebtokenerror|tokenexpirederror|invalid\s+credentials|wrong\s+password|csrf|permission\s+denied|access\s+denied|oauth.*(invalid|fail|denied)|invalid\s+api\s+key|api\s+key\s+(expired|revoked)|session\s+expired/.test(
      combined,
    )
  ) {
    return 'authentication_error';
  }

  // External API errors (outgoing HTTP client calls or third-party provider failures)
  if (
    ctx.eventType === 'http.client' ||
    /stripe|twilio|sendgrid|slack\s+webhook|github\s+api|google\s+api|external\s+api|upstream|third[- ]party|webhook\s+failed|bad\s+gateway|service\s+unavailable/.test(
      combined,
    )
  ) {
    return 'external_api_error';
  }

  // Network errors
  if (
    /econnrefused|econnreset|etimedout|enotfound|ehostunreach|enetunreach|econnaborted|socket\s+hang\s+up|network\s+error|dns\s+lookup|tls|ssl|cert_has_expired|fetch\s+failed|request\s+timed\s+out|aborterror/.test(
      combined,
    )
  ) {
    return 'network_error';
  }

  // Performance issues
  if (
    /slow\s+(request|query|endpoint)|latency|timeout\s+exceeded|rate\s+limit|out\s+of\s+memory|heap\s+out\s+of\s+memory|event\s+loop\s+lag|p95|p99/.test(
      combined,
    )
  ) {
    return 'performance_issue';
  }

  // Standard application exceptions
  if (
    /typeerror|referenceerror|syntaxerror|rangeerror|urierror|assertionerror|validationerror|unhandled|exception|error/.test(
      ctx.errorName?.toLowerCase() ?? '',
    ) ||
    (typeof ctx.statusCode === 'number' && ctx.statusCode >= 500) ||
    ctx.eventType === 'error'
  ) {
    return 'application_error';
  }

  if (typeof ctx.statusCode === 'number' && (ctx.statusCode === 401 || ctx.statusCode === 403)) {
    return 'authentication_error';
  }

  return 'unknown';
}

export function computePercentChange(
  current: number | null,
  baseline: number | null,
): number | null {
  if (current === null || baseline === null) return null;
  if (!Number.isFinite(current) || !Number.isFinite(baseline)) return null;
  if (baseline <= 0) return current > 0 ? null : 0;
  return Math.round(((current - baseline) / baseline) * 10000) / 100;
}

export function computeConfidence(input: {
  sampleCount: number;
  baselineSampleCount?: number | null;
  magnitudeRatio?: number | null;
}): ConfidenceLevel {
  const baseline = input.baselineSampleCount ?? 0;
  const ratio = input.magnitudeRatio ?? 1;

  if (input.sampleCount >= 20 && (baseline === 0 ? ratio >= 2 : baseline >= 30 && ratio >= 1.5)) {
    return 'high';
  }
  if (input.sampleCount >= 5 && (baseline === 0 || baseline >= 10)) {
    return 'medium';
  }
  return 'low';
}

export function calculateIssuePriority(input: {
  issueType: IssueType;
  category: IssueCategory;
  occurrenceCount: number;
  affectedServiceCount: number;
  isUserFacing: boolean;
  changePercent: number | null;
  durationMinutes: number;
  isRegression?: boolean;
  isReopened?: boolean;
  isProduction: boolean;
  errorRatePercent?: number | null;
}): { severity: IssueSeverity; score: number; factors: IssuePriorityFactors } {
  // 1. Error / event frequency (0..22)
  const frequencyScore = Math.min(22, Math.round(Math.log10(Math.max(1, input.occurrenceCount) + 1) * 10));

  // 2. Affected services blast radius (0..18)
  const serviceImpactScore = Math.min(
    18,
    input.affectedServiceCount >= 3 ? 18 : input.affectedServiceCount === 2 ? 12 : 6,
  );

  // 3. User-facing impact & production weight (0..18)
  const userFacingBase = input.isUserFacing ? 10 : 4;
  const envBonus = input.isProduction ? 8 : 2;
  const userFacingScore = Math.min(18, userFacingBase + envBonus);

  // 4. Performance / error-rate degradation magnitude (0..20)
  let degradationScore = 6;
  if (input.errorRatePercent !== null && input.errorRatePercent !== undefined) {
    if (input.errorRatePercent >= 25) degradationScore = 20;
    else if (input.errorRatePercent >= 10) degradationScore = 16;
    else if (input.errorRatePercent >= 5) degradationScore = 12;
  } else if (input.changePercent !== null) {
    const abs = Math.abs(input.changePercent);
    if (abs >= 200) degradationScore = 20;
    else if (abs >= 100) degradationScore = 15;
    else if (abs >= 50) degradationScore = 11;
    else degradationScore = 7;
  }
  if (input.category === 'database_error' || input.category === 'authentication_error') {
    degradationScore = Math.min(20, degradationScore + 3);
  }
  if (input.issueType === 'warning') {
    degradationScore = Math.max(2, degradationScore - 6);
  }

  // 5. Duration / persistence (0..12)
  const durationScore = Math.min(
    12,
    input.durationMinutes >= 60 ? 12 : input.durationMinutes >= 15 ? 8 : input.durationMinutes >= 5 ? 5 : 2,
  );

  // 6. Historical behaviour: regression or reopened issues (0..10)
  let historicalScore = 0;
  if (input.isRegression || input.issueType === 'regression') historicalScore += 6;
  if (input.isReopened) historicalScore += 4;
  if (input.issueType === 'spike') historicalScore = Math.max(historicalScore, 6);
  historicalScore = Math.min(10, historicalScore);

  const totalScore = Math.min(
    100,
    Math.max(
      0,
      frequencyScore +
        serviceImpactScore +
        userFacingScore +
        degradationScore +
        durationScore +
        historicalScore,
    ),
  );

  let severity: IssueSeverity;
  if (totalScore >= 75) severity = 'critical';
  else if (totalScore >= 55) severity = 'high';
  else if (totalScore >= 32) severity = 'medium';
  else severity = 'low';

  // Warnings never auto-escalate to critical without a hard failure detector.
  if (input.issueType === 'warning' && severity === 'critical') {
    severity = 'high';
  }

  return {
    severity,
    score: totalScore,
    factors: {
      frequencyScore,
      serviceImpactScore,
      userFacingScore,
      degradationScore,
      durationScore,
      historicalScore,
      totalScore,
    },
  };
}

/**
 * Extracts real deployment metadata from span/log metadata when available.
 * Never fabricates deployment information or assumes causation without evidence.
 */
export function extractDeploymentCorrelation(
  records: Array<{
    startedAt?: Date;
    timestamp?: Date;
    metadata?: Record<string, unknown> | null;
  }>,
  issueFirstSeenAt: Date,
): IssueDeploymentCorrelation | null {
  let matched: {
    deploymentId: string;
    version: string | null;
    observedAt: Date;
    count: number;
  } | null = null;

  const counts = new Map<
    string,
    { deploymentId: string; version: string | null; earliest: Date; count: number }
  >();

  for (const rec of records) {
    const meta = rec.metadata;
    if (!meta || typeof meta !== 'object') continue;
    const rawId =
      meta.deploymentId ?? meta.deployment_id ?? meta.deployId ?? meta.release ?? meta.commitSha;
    const rawVersion = meta.version ?? meta.appVersion ?? meta.serviceVersion;
    if (typeof rawId !== 'string' || !rawId.trim()) continue;
    const deploymentId = rawId.trim().slice(0, 120);
    const version =
      typeof rawVersion === 'string' && rawVersion.trim()
        ? rawVersion.trim().slice(0, 80)
        : null;
    const ts = rec.startedAt ?? rec.timestamp ?? issueFirstSeenAt;

    const existing = counts.get(deploymentId);
    if (existing) {
      existing.count += 1;
      if (ts < existing.earliest) existing.earliest = ts;
      if (!existing.version && version) existing.version = version;
    } else {
      counts.set(deploymentId, { deploymentId, version, earliest: ts, count: 1 });
    }
  }

  for (const candidate of counts.values()) {
    if (!matched || candidate.count > matched.count) {
      matched = {
        deploymentId: candidate.deploymentId,
        version: candidate.version,
        observedAt: candidate.earliest,
        count: candidate.count,
      };
    }
  }

  if (!matched) return null;

  const deltaMinutes = Math.abs(
    Math.round((issueFirstSeenAt.getTime() - matched.observedAt.getTime()) / 60_000),
  );
  const confidence: ConfidenceLevel =
    matched.count >= 5 && deltaMinutes <= 30
      ? 'high'
      : matched.count >= 2 && deltaMinutes <= 120
        ? 'medium'
        : 'low';

  return {
    deploymentId: matched.deploymentId,
    version: matched.version,
    deployedAt: matched.observedAt.toISOString(),
    evidence: `Observed in ${matched.count} telemetry event(s) with deployment identifier "${matched.deploymentId}" within ${deltaMinutes}m of issue onset. Correlation does not prove causation.`,
    confidence,
  };
}
