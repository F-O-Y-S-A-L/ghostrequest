export type ReleaseHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'regressed'
  | 'insufficient_data';

export interface ReleaseWindowStats {
  requestCount: number;
  errorCount: number;
  errorRatePercent: number;
  throughputRpm: number;
  avgLatencyMs: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
}

export interface ReleaseRegressionFinding {
  kind: 'error_rate_spike' | 'latency_regression' | 'new_error_groups';
  severity: 'critical' | 'high' | 'medium';
  evidence: string;
  baselineValue: number;
  currentValue: number;
  deltaPercent: number | null;
}

export function computeReleaseWindowStats(
  traces: Array<{ duration: number; status: string; errorCount?: number }>,
  windowMinutes: number,
): ReleaseWindowStats {
  const safeWindow = Math.max(1, windowMinutes);
  if (traces.length === 0) {
    return {
      requestCount: 0,
      errorCount: 0,
      errorRatePercent: 0,
      throughputRpm: 0,
      avgLatencyMs: null,
      p50LatencyMs: null,
      p95LatencyMs: null,
      p99LatencyMs: null,
    };
  }

  const durations = traces
    .map((t) => (Number.isFinite(t.duration) && t.duration >= 0 ? t.duration : 0))
    .sort((a, b) => a - b);
  const errorCount = traces.filter(
    (t) => t.status === 'error' || (t.errorCount ?? 0) > 0,
  ).length;
  const pick = (pct: number) =>
    Math.round(
      durations[Math.min(durations.length - 1, Math.max(0, Math.ceil(durations.length * pct) - 1))],
    );
  const sum = durations.reduce((a, b) => a + b, 0);

  return {
    requestCount: traces.length,
    errorCount,
    errorRatePercent: Number(((errorCount / traces.length) * 100).toFixed(2)),
    throughputRpm: Number((traces.length / safeWindow).toFixed(2)),
    avgLatencyMs: Math.round(sum / durations.length),
    p50LatencyMs: pick(0.5),
    p95LatencyMs: pick(0.95),
    p99LatencyMs: pick(0.99),
  };
}

/**
 * Detects suspicious deployment-correlated regressions using strict minimum
 * sample counts and explicit evidence statements — never claiming causation
 * without supporting telemetry.
 */
export function detectReleaseRegressions(params: {
  before: ReleaseWindowStats;
  after: ReleaseWindowStats;
  newErrorGroupCount: number;
  minSamples?: number;
}): {
  status: ReleaseHealthStatus;
  findings: ReleaseRegressionFinding[];
  assessmentNote: string;
} {
  const minSamples = params.minSamples ?? 5;
  const { before, after, newErrorGroupCount } = params;

  if (after.requestCount < minSamples) {
    return {
      status: 'insufficient_data',
      findings: [],
      assessmentNote: `Only ${after.requestCount} trace(s) observed after deployment (minimum ${minSamples} needed for regression comparison).`,
    };
  }

  const findings: ReleaseRegressionFinding[] = [];

  // Error rate comparison
  const errDiff = Number((after.errorRatePercent - before.errorRatePercent).toFixed(2));
  if (
    after.errorRatePercent >= 5 &&
    ((before.requestCount >= minSamples && errDiff >= 3) ||
      (before.requestCount < minSamples && after.errorRatePercent >= 10))
  ) {
    const pctChange =
      before.errorRatePercent > 0
        ? Number((((after.errorRatePercent - before.errorRatePercent) / before.errorRatePercent) * 100).toFixed(1))
        : null;
    findings.push({
      kind: 'error_rate_spike',
      severity: after.errorRatePercent >= 20 || errDiff >= 10 ? 'critical' : 'high',
      baselineValue: before.errorRatePercent,
      currentValue: after.errorRatePercent,
      deltaPercent: pctChange,
      evidence:
        before.requestCount >= minSamples
          ? `Observed error rate moved from ${before.errorRatePercent}% (${before.errorCount}/${before.requestCount}) before deploy to ${after.errorRatePercent}% (${after.errorCount}/${after.requestCount}) after deploy. Correlation observed; confirm root cause via traces and logs.`
          : `Post-deploy error rate is ${after.errorRatePercent}% (${after.errorCount}/${after.requestCount}). Insufficient pre-deploy baseline (${before.requestCount} traces) to prove causation.`,
    });
  }

  // p95 latency regression
  if (
    before.requestCount >= minSamples &&
    before.p95LatencyMs !== null &&
    after.p95LatencyMs !== null &&
    before.p95LatencyMs > 0
  ) {
    const ratio = after.p95LatencyMs / before.p95LatencyMs;
    const absDelta = after.p95LatencyMs - before.p95LatencyMs;
    if (ratio >= 1.5 && absDelta >= 100) {
      const pctChange = Number(((ratio - 1) * 100).toFixed(1));
      findings.push({
        kind: 'latency_regression',
        severity: ratio >= 2.5 ? 'critical' : ratio >= 2 ? 'high' : 'medium',
        baselineValue: before.p95LatencyMs,
        currentValue: after.p95LatencyMs,
        deltaPercent: pctChange,
        evidence: `p95 latency changed from ${before.p95LatencyMs}ms to ${after.p95LatencyMs}ms (+${pctChange}%, +${absDelta}ms) following deployment timestamp.`,
      });
    }
  }

  // Newly introduced error groups
  if (newErrorGroupCount > 0) {
    findings.push({
      kind: 'new_error_groups',
      severity: newErrorGroupCount >= 3 ? 'high' : 'medium',
      baselineValue: 0,
      currentValue: newErrorGroupCount,
      deltaPercent: null,
      evidence: `${newErrorGroupCount} new error group(s) were first seen after this deployment window. Review stack traces to verify whether they originated in changed code.`,
    });
  }

  let status: ReleaseHealthStatus = 'healthy';
  if (findings.some((f) => f.severity === 'critical' || f.severity === 'high')) {
    status = 'regressed';
  } else if (findings.length > 0) {
    status = 'degraded';
  }

  const assessmentNote =
    findings.length === 0
      ? `No error-rate or latency regression detected across ${after.requestCount} post-deploy traces.`
      : `${findings.length} deployment-correlated change(s) flagged for review. Telemetry correlation does not prove causation without code/trace confirmation.`;

  return { status, findings, assessmentNote };
}

export function compareReleaseMetrics(
  base: ReleaseWindowStats & { issueCount: number; incidentCount: number },
  target: ReleaseWindowStats & { issueCount: number; incidentCount: number },
) {
  const numDelta = (a: number | null, b: number | null) =>
    a === null || b === null ? null : Number((b - a).toFixed(2));

  return {
    errorRateDeltaPercent: numDelta(base.errorRatePercent, target.errorRatePercent),
    avgLatencyDeltaMs: numDelta(base.avgLatencyMs, target.avgLatencyMs),
    p95LatencyDeltaMs: numDelta(base.p95LatencyMs, target.p95LatencyMs),
    p99LatencyDeltaMs: numDelta(base.p99LatencyMs, target.p99LatencyMs),
    throughputDeltaRpm: numDelta(base.throughputRpm, target.throughputRpm),
    issueCountDelta: target.issueCount - base.issueCount,
    incidentCountDelta: target.incidentCount - base.incidentCount,
  };
}
