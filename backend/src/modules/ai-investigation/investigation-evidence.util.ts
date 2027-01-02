import { createHash } from 'crypto';
import {
  isSensitiveKey,
  redactStringSecrets,
} from '../telemetry/telemetry-sanitizer.util.js';
import type {
  AiConfidenceLevel,
  AiRiskLevel,
  CodeContextAnalysis,
  CodeContextFrame,
  FixVerificationMetrics,
  FixVerificationResult,
  FixVerificationVerdict,
  InvestigationResult,
  InvestigationTimelineEvent,
  RelatedIssueSummary,
  RootCauseHypothesis,
  SuggestedFix,
} from './schemas/investigation.schema.js';

export const PROMPT_VERSION = 'phase4-rca-v1';

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BASIC_AUTH_RE = /Basic\s+[A-Za-z0-9+/=]{8,}/gi;
const PEM_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const AWS_SECRET_RE = /(aws_secret_access_key|secret[_-]?access[_-]?key)\s*[:=]\s*["']?[A-Za-z0-9/+=]{20,}["']?/gi;
const GENERIC_SECRET_ASSIGN_RE =
  /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|session[_-]?id|cookie|authorization|x-api-key|x-auth-token)\s*[:=]\s*["']?)([^\s"',;}\]]+)/gi;
const CARD_LIKE_RE = /\b(?:\d[ -]*?){13,16}\b/g;
const DB_URI_CRED_RE =
  /((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|rediss):\/\/)([^:@/\s]+):([^@/\s]+)@/gi;

export interface RedactionResult {
  text: string;
  redactedCount: number;
}

/**
 * Redacts credentials, tokens, API keys, DB URIs, auth headers, cookies,
 * emails/PII, PEM blocks, and card-like sequences before sending telemetry
 * to an external AI provider.
 */
export function redactForAi(value: string, maxLength = 4096): RedactionResult {
  if (!value) return { text: '', redactedCount: 0 };

  let redactedCount = 0;
  const countReplace = (input: string, regex: RegExp, replacement: string): string =>
    input.replace(regex, (match, ...args) => {
      redactedCount += 1;
      if (replacement.includes('$1')) {
        return replacement.replace('$1', String(args[0] ?? ''));
      }
      return replacement;
    });

  let out = value;
  out = countReplace(out, PEM_KEY_RE, '[REDACTED_PRIVATE_KEY]');
  out = countReplace(out, DB_URI_CRED_RE, '$1[REDACTED]:[REDACTED]@');
  out = countReplace(out, BASIC_AUTH_RE, 'Basic [REDACTED]');
  out = countReplace(out, AWS_SECRET_RE, '$1=[REDACTED]');
  out = countReplace(out, GENERIC_SECRET_ASSIGN_RE, '$1[REDACTED]');
  out = countReplace(out, EMAIL_RE, '[REDACTED_EMAIL]');
  out = countReplace(out, CARD_LIKE_RE, '[REDACTED_NUMBER]');

  const beforeBase = out;
  out = redactStringSecrets(out, maxLength);
  if (out !== beforeBase && !out.endsWith('...[truncated]')) {
    const newTags = (out.match(/\[REDACTED(?:_[A-Z]+)?\]/g) ?? []).length;
    const oldTags = (beforeBase.match(/\[REDACTED(?:_[A-Z]+)?\]/g) ?? []).length;
    redactedCount += Math.max(0, newTags - oldTags);
  }

  return { text: out, redactedCount };
}

export function redactObjectForAi(
  input: Record<string, unknown> | null | undefined,
  maxDepth = 3,
): { value: Record<string, unknown> | null; redactedCount: number } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { value: null, redactedCount: 0 };
  }
  let redactedCount = 0;

  const walk = (val: unknown, depth: number): unknown => {
    if (val === null || val === undefined) return null;
    if (typeof val === 'boolean' || typeof val === 'number') {
      return Number.isFinite(val) ? val : null;
    }
    if (typeof val === 'string') {
      const r = redactForAi(val, 400);
      redactedCount += r.redactedCount;
      return r.text;
    }
    if (depth >= maxDepth) return '[MAX_DEPTH]';
    if (Array.isArray(val)) return val.slice(0, 12).map((item) => walk(item, depth + 1));
    if (typeof val === 'object') {
      const out: Record<string, unknown> = {};
      let entries = 0;
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (entries >= 20) break;
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (isSensitiveKey(k) || /email|phone|ssn|ip_address|clientip/i.test(k)) {
          out[k] = '[REDACTED]';
          redactedCount += 1;
        } else {
          out[k] = walk(v, depth + 1);
        }
        entries += 1;
      }
      return out;
    }
    return String(val).slice(0, 120);
  };

  return { value: walk(input, 0) as Record<string, unknown>, redactedCount };
}

export interface ParsedStackFrame {
  file: string;
  line: number | null;
  column: number | null;
  fn: string | null;
  raw: string;
  isInternal: boolean;
}

const NODE_STACK_WITH_FN = /^\s*at\s+(?:async\s+)?([^\s(]+)\s+\((.+?):(\d+):(\d+)\)\s*$/;
const NODE_STACK_NO_FN = /^\s*at\s+(?:async\s+)?(.+?):(\d+):(\d+)\s*$/;
const PYTHON_STACK = /^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+))?$/;

/**
 * Extracts real stack frames from captured stack traces only.
 * Never fabricates source files, lines, or functions.
 */
export function parseStackFrames(stackTrace: string | null | undefined, maxFrames = 12): ParsedStackFrame[] {
  if (!stackTrace || typeof stackTrace !== 'string') return [];

  const frames: ParsedStackFrame[] = [];
  const lines = stackTrace.split(/\r?\n/);

  for (const rawLine of lines) {
    if (frames.length >= maxFrames) break;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let match = NODE_STACK_WITH_FN.exec(trimmed);
    if (match) {
      const file = match[2];
      const isInternal =
        file.includes('node_modules') ||
        file.startsWith('node:') ||
        file.startsWith('internal/');
      frames.push({
        fn: match[1],
        file,
        line: Number.parseInt(match[3], 10) || null,
        column: Number.parseInt(match[4], 10) || null,
        raw: trimmed.slice(0, 240),
        isInternal,
      });
      continue;
    }

    match = NODE_STACK_NO_FN.exec(trimmed);
    if (match) {
      const file = match[1];
      const isInternal =
        file.includes('node_modules') ||
        file.startsWith('node:') ||
        file.startsWith('internal/');
      frames.push({
        fn: null,
        file,
        line: Number.parseInt(match[2], 10) || null,
        column: Number.parseInt(match[3], 10) || null,
        raw: trimmed.slice(0, 240),
        isInternal,
      });
      continue;
    }

    match = PYTHON_STACK.exec(trimmed);
    if (match) {
      const file = match[1];
      const isInternal = file.includes('site-packages');
      frames.push({
        fn: match[3]?.trim() || null,
        file,
        line: Number.parseInt(match[2], 10) || null,
        column: null,
        raw: trimmed.slice(0, 240),
        isInternal,
      });
    }
  }

  return frames;
}

export interface TimelineSourceIssue {
  firstSeenAt: Date | string;
  lastSeenAt: Date | string;
  deploymentCorrelation?: {
    deploymentId: string;
    version: string | null;
    deployedAt: string | null;
    evidence: string;
  } | null;
}

export interface TimelineSourceTrace {
  traceId: string;
  serviceName: string;
  operationName: string;
  httpMethod?: string | null;
  statusCode?: number | null;
  duration: number;
  status: string;
  errorCount: number;
  startedAt: Date | string;
}

export interface TimelineSourceSpan {
  traceId: string;
  serviceName: string;
  eventType: string;
  operationName: string;
  duration: number;
  status: string;
  startedAt: Date | string;
  error?: { name?: string; message?: string } | null;
  response?: { statusCode?: number } | null;
}

export interface TimelineSourceErrorGroup {
  id: string;
  name: string;
  message: string;
  operationName: string;
  statusCode?: number | null;
  firstSeenAt: Date | string;
  lastSeenAt: Date | string;
  occurrenceCount: number;
}

export interface TimelineSourceLog {
  timestamp: Date | string;
  level: string;
  serviceName: string;
  message: string;
  traceId?: string | null;
}

const toIso = (val: Date | string): string => {
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
};

export function buildChronologicalTimeline(params: {
  issue: TimelineSourceIssue;
  traces: TimelineSourceTrace[];
  spans: TimelineSourceSpan[];
  errorGroups: TimelineSourceErrorGroup[];
  logs: TimelineSourceLog[];
  slowThresholdMs?: number;
  maxEvents?: number;
}): { events: InvestigationTimelineEvent[]; redactedCount: number } {
  const slowMs = params.slowThresholdMs ?? 500;
  const maxEvents = params.maxEvents ?? 40;
  const raw: InvestigationTimelineEvent[] = [];
  let redactedCount = 0;

  if (params.issue.deploymentCorrelation?.deployedAt) {
    const dep = params.issue.deploymentCorrelation;
    const red = redactForAi(dep.evidence, 240);
    redactedCount += red.redactedCount;
    raw.push({
      timestamp: toIso(dep.deployedAt!),
      kind: 'deployment',
      label: `Deployment ${dep.version || dep.deploymentId}`,
      detail: red.text,
      contributing: true,
    });
  }

  for (const g of params.errorGroups) {
    const red = redactForAi(g.message, 220);
    redactedCount += red.redactedCount;
    raw.push({
      timestamp: toIso(g.firstSeenAt),
      kind: 'error',
      label: `${g.name}${g.statusCode ? ` (HTTP ${g.statusCode})` : ''} on ${g.operationName}`,
      detail: `${red.text} (${g.occurrenceCount} occurrence${g.occurrenceCount === 1 ? '' : 's'})`,
      errorGroupId: g.id,
      contributing: true,
    });
  }

  for (const t of params.traces) {
    const isErr = t.status === 'error' || t.errorCount > 0 || (t.statusCode ?? 0) >= 500;
    const isSlow = t.duration >= slowMs;
    raw.push({
      timestamp: toIso(t.startedAt),
      kind: 'trace',
      label: `${t.httpMethod ? `${t.httpMethod} ` : ''}${t.operationName} (${t.duration}ms)`,
      detail: `${t.serviceName} · status=${t.status}${t.statusCode ? ` (${t.statusCode})` : ''}`,
      traceId: t.traceId,
      contributing: isErr || isSlow,
    });
  }

  for (const s of params.spans) {
    if (
      s.eventType !== 'db.query' &&
      s.eventType !== 'http.client' &&
      s.status !== 'error' &&
      s.duration < slowMs
    ) {
      continue;
    }
    const kind: InvestigationTimelineEvent['kind'] =
      s.eventType === 'db.query'
        ? 'db'
        : s.eventType === 'http.client'
          ? 'external'
          : s.status === 'error'
            ? 'error'
            : 'trace';
    const errText = s.error?.message ? redactForAi(s.error.message, 180) : null;
    if (errText) redactedCount += errText.redactedCount;
    const opRed = redactForAi(s.operationName, 160);
    redactedCount += opRed.redactedCount;

    raw.push({
      timestamp: toIso(s.startedAt),
      kind,
      label: `${s.eventType}: ${opRed.text} (${s.duration}ms)`,
      detail: errText
        ? `${s.serviceName} · ${s.error?.name || 'Error'}: ${errText.text}`
        : `${s.serviceName} · status=${s.status}${s.response?.statusCode ? ` (${s.response.statusCode})` : ''}`,
      traceId: s.traceId,
      contributing: s.status === 'error' || s.duration >= slowMs,
    });
  }

  for (const l of params.logs) {
    const red = redactForAi(l.message, 220);
    redactedCount += red.redactedCount;
    raw.push({
      timestamp: toIso(l.timestamp),
      kind: 'log',
      label: `${l.level.toUpperCase()} · ${l.serviceName}`,
      detail: red.text,
      traceId: l.traceId ?? undefined,
      contributing: l.level === 'error' || l.level === 'warn',
    });
  }

  raw.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  // If over budget, prioritize contributing events while preserving order.
  if (raw.length <= maxEvents) {
    return { events: raw, redactedCount };
  }
  const contributing = raw.filter((e) => e.contributing);
  const nonContributing = raw.filter((e) => !e.contributing);
  const selected = [
    ...contributing.slice(-maxEvents),
    ...nonContributing.slice(-Math.max(0, maxEvents - contributing.length)),
  ].slice(0, maxEvents);
  selected.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return { events: selected, redactedCount };
}

export interface RelatedCandidateIssue {
  id: string;
  fingerprint: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  serviceName: string | null;
  endpoint: string | null;
  affectedServices: string[];
  linkedErrorGroupIds: string[];
  statusHistory?: Array<{
    toStatus: string;
    reason: string;
    changedAt: Date | string;
  }>;
  stackFiles?: string[];
}

export function computeRelatedIssues(
  target: RelatedCandidateIssue,
  candidates: RelatedCandidateIssue[],
  maxResults = 5,
): RelatedIssueSummary[] {
  const targetGroups = new Set(target.linkedErrorGroupIds);
  const targetServices = new Set(
    [target.serviceName, ...target.affectedServices].filter((v): v is string => Boolean(v)),
  );
  const targetFiles = new Set((target.stackFiles ?? []).map((f) => f.toLowerCase()));
  const targetFpPrefix = target.fingerprint.slice(0, 12);

  const scored: RelatedIssueSummary[] = [];

  for (const cand of candidates) {
    if (cand.id === target.id) continue;

    let score = 0;
    const matchReasons: string[] = [];

    if (targetFpPrefix.length >= 6 && cand.fingerprint.startsWith(targetFpPrefix)) {
      score += 40;
      matchReasons.push('Similar issue fingerprint');
    }

    const sharedGroups = cand.linkedErrorGroupIds.filter((id) => targetGroups.has(id));
    if (sharedGroups.length > 0) {
      score += 45;
      matchReasons.push(`Shares ${sharedGroups.length} linked error group(s)`);
    }

    const candFiles = new Set((cand.stackFiles ?? []).map((f) => f.toLowerCase()));
    const sharedFiles = [...targetFiles].filter((f) => candFiles.has(f));
    if (sharedFiles.length > 0) {
      score += Math.min(35, sharedFiles.length * 15);
      matchReasons.push(`Common stack frame file (${sharedFiles[0].split('/').pop()})`);
    }

    if (target.endpoint && cand.endpoint && target.endpoint === cand.endpoint) {
      score += 25;
      matchReasons.push(`Same endpoint (${cand.endpoint})`);
    }

    const candServices = [cand.serviceName, ...cand.affectedServices].filter(
      (v): v is string => Boolean(v),
    );
    const sharedService = candServices.find((s) => targetServices.has(s));
    if (sharedService) {
      score += 15;
      matchReasons.push(`Same service (${sharedService})`);
    }

    if (cand.category === target.category && target.category !== 'unknown') {
      score += 12;
      matchReasons.push(`Same category (${cand.category.replace(/_/g, ' ')})`);
    }

    // Require meaningful correlation; avoid unrelated recommendations.
    if (score < 27 || matchReasons.length === 0) continue;

    const resolutionEntry = (cand.statusHistory ?? [])
      .slice()
      .reverse()
      .find((entry) => entry.toStatus === 'resolved' && entry.reason?.trim());

    scored.push({
      issueId: cand.id,
      title: cand.title,
      category: cand.category,
      severity: cand.severity,
      status: cand.status,
      similarityScore: Math.min(100, score),
      resolutionNote: resolutionEntry ? resolutionEntry.reason.trim().slice(0, 300) : null,
      matchReasons,
    });
  }

  return scored
    .sort((a, b) => b.similarityScore - a.similarityScore)
    .slice(0, maxResults);
}

export function computeEvidenceHash(payload: Record<string, unknown>): string {
  const canonical = JSON.stringify(payload);
  return createHash('sha256').update(canonical).digest('hex');
}

export interface CompactEvidenceBundle {
  issue: Record<string, unknown>;
  errorGroups: Array<Record<string, unknown>>;
  traces: Array<Record<string, unknown>>;
  spans: Array<Record<string, unknown>>;
  logs: Array<Record<string, unknown>>;
  timeline: InvestigationTimelineEvent[];
  relatedIssues: RelatedIssueSummary[];
  stackFrames: ParsedStackFrame[];
  userProvidedCodeContext: string | null;
}

/**
 * Enforces a strict character budget before invoking the AI provider,
 * trimming lower-priority evidence (logs/spans/traces) while retaining
 * core issue metadata, error groups, and stack frames.
 */
export function enforceTokenBudget(
  bundle: CompactEvidenceBundle,
  maxChars: number,
): { serialized: string; charsUsed: number; truncated: boolean } {
  const working: CompactEvidenceBundle = {
    ...bundle,
    errorGroups: [...bundle.errorGroups],
    traces: [...bundle.traces],
    spans: [...bundle.spans],
    logs: [...bundle.logs],
    timeline: [...bundle.timeline],
    relatedIssues: [...bundle.relatedIssues],
    stackFrames: [...bundle.stackFrames],
  };

  let serialized = JSON.stringify(working);
  let truncated = false;

  while (serialized.length > maxChars && working.logs.length > 3) {
    working.logs.pop();
    truncated = true;
    serialized = JSON.stringify(working);
  }
  while (serialized.length > maxChars && working.spans.length > 4) {
    working.spans.pop();
    truncated = true;
    serialized = JSON.stringify(working);
  }
  while (serialized.length > maxChars && working.traces.length > 3) {
    working.traces.pop();
    truncated = true;
    serialized = JSON.stringify(working);
  }
  while (serialized.length > maxChars && working.timeline.length > 10) {
    working.timeline.shift();
    truncated = true;
    serialized = JSON.stringify(working);
  }
  while (
    serialized.length > maxChars &&
    working.userProvidedCodeContext &&
    working.userProvidedCodeContext.length > 500
  ) {
    working.userProvidedCodeContext = `${working.userProvidedCodeContext.slice(
      0,
      Math.max(500, Math.floor(working.userProvidedCodeContext.length * 0.65)),
    )}\n...[code context truncated to fit token budget]`;
    truncated = true;
    serialized = JSON.stringify(working);
  }

  if (serialized.length > maxChars) {
    truncated = true;
    serialized = `${serialized.slice(0, maxChars)}`;
  }

  return { serialized, charsUsed: serialized.length, truncated };
}

export function evaluateFixVerification(params: {
  referenceTimestamp: Date;
  windowMinutes: number;
  before: FixVerificationMetrics;
  after: FixVerificationMetrics;
  minSamples?: number;
}): FixVerificationResult {
  const minSamples = params.minSamples ?? 3;
  const { before, after } = params;

  const pctChange = (prev: number | null, curr: number | null): number | null => {
    if (prev === null || curr === null || prev <= 0) return null;
    return Number((((curr - prev) / prev) * 100).toFixed(1));
  };

  const errorFreqChange = pctChange(
    before.errorOccurrenceCount || before.errorTraceCount,
    after.errorOccurrenceCount || after.errorTraceCount,
  );
  const latencyChange = pctChange(before.avgLatencyMs, after.avgLatencyMs);

  const hasEnoughBefore = before.traceCount >= minSamples || before.errorOccurrenceCount >= minSamples;
  const hasEnoughAfter = after.traceCount >= minSamples;

  let verdict: FixVerificationVerdict;
  let summary: string;
  let evidenceSufficient = true;

  if (!hasEnoughBefore || !hasEnoughAfter) {
    verdict = 'insufficient_data';
    evidenceSufficient = false;
    summary =
      `Insufficient post-fix or baseline telemetry (${before.traceCount} traces before, ${after.traceCount} traces after; minimum ${minSamples} required per window). Do not mark the issue resolved yet.`;
  } else {
    const beforeErrMetric = before.errorRatePercent;
    const afterErrMetric = after.errorRatePercent;
    const errWorsened =
      afterErrMetric > beforeErrMetric + 5 ||
      (after.errorOccurrenceCount > before.errorOccurrenceCount * 1.25 &&
        after.errorOccurrenceCount >= 2);
    const errImproved =
      (beforeErrMetric > 0 && afterErrMetric <= beforeErrMetric * 0.5) ||
      (before.errorOccurrenceCount >= minSamples && after.errorOccurrenceCount === 0);
    const latencyWorsened =
      before.avgLatencyMs !== null &&
      after.avgLatencyMs !== null &&
      before.avgLatencyMs > 0 &&
      after.avgLatencyMs > before.avgLatencyMs * 1.35;
    const latencyImproved =
      before.avgLatencyMs !== null &&
      after.avgLatencyMs !== null &&
      before.avgLatencyMs > 0 &&
      after.avgLatencyMs <= before.avgLatencyMs * 0.7;

    if (errWorsened || (latencyWorsened && !errImproved)) {
      verdict = 'regressed';
      summary = `Behavior worsened after ${params.referenceTimestamp.toISOString()}: error rate moved from ${beforeErrMetric}% to ${afterErrMetric}%${
        latencyChange !== null ? ` and avg latency changed ${latencyChange > 0 ? '+' : ''}${latencyChange}%` : ''
      }.`;
    } else if (errImproved || (before.errorOccurrenceCount === 0 && latencyImproved)) {
      verdict = 'improved';
      summary = `Telemetry improved after ${params.referenceTimestamp.toISOString()}: error rate dropped from ${beforeErrMetric}% to ${afterErrMetric}%${
        latencyChange !== null ? ` and avg latency changed ${latencyChange > 0 ? '+' : ''}${latencyChange}%` : ''
      }. Review samples before resolving.`;
    } else {
      verdict = 'persisting';
      summary = `Issue behavior appears to persist after ${params.referenceTimestamp.toISOString()}: error rate moved from ${beforeErrMetric}% to ${afterErrMetric}% (${after.errorOccurrenceCount} error occurrence${after.errorOccurrenceCount === 1 ? '' : 's'} observed).`;
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    referenceTimestamp: params.referenceTimestamp.toISOString(),
    windowMinutes: params.windowMinutes,
    verdict,
    summary,
    evidenceSufficient,
    before,
    after,
    errorFrequencyChangePercent: errorFreqChange,
    latencyChangePercent: latencyChange,
  };
}

export const RCA_SYSTEM_INSTRUCTION = `You are Ghost Request's Senior Incident Debugging and Root Cause Analysis specialist.
Analyze ONLY the sanitized telemetry evidence provided in the user JSON payload.

STRICT ACCURACY & SAFETY RULES:
1. NEVER invent, guess, or fabricate source files, line numbers, function names, repository structure, logs, metrics, or stack frames.
2. If userProvidedCodeContext is null/empty and stackFrames are empty or lack code bodies, set codeContextAnalysis.available = false and explicitly state that source-code context is unavailable.
3. Strictly separate CONFIRMED FACTS (directly observed in the provided telemetry) from ROOT CAUSE HYPOTHESES (inferred explanations).
4. Every hypothesis MUST include a calibrated confidence level ("low", "medium", or "high"), explicit supportingEvidence drawn from the telemetry, and explicit uncertainties explaining what could still disprove it.
5. Never present unverified hypotheses as confirmed causes.
6. Only include codeExample in suggestedFixes when sufficient concrete context exists; otherwise set codeExample and language to null. Never claim you modified production code.
7. Explain technical errors in plain language understandable by developers, including likely consequences and concrete verification steps.
8. Return strictly valid JSON matching the requested schema.`;

export const RCA_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    executiveSummary: { type: 'string' },
    whatHappened: { type: 'string' },
    errorExplanation: { type: 'string' },
    stackTraceExplanation: { type: 'string' },
    confirmedFacts: { type: 'array', items: { type: 'string' } },
    rootCauseHypotheses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          explanation: { type: 'string' },
          whyItHappened: { type: 'string' },
          whereItHappened: { type: 'string' },
          confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          supportingEvidence: { type: 'array', items: { type: 'string' } },
          uncertainties: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'title',
          'explanation',
          'whyItHappened',
          'whereItHappened',
          'confidence',
          'supportingEvidence',
          'uncertainties',
        ],
      },
    },
    affectedServices: { type: 'array', items: { type: 'string' } },
    affectedEndpoints: { type: 'array', items: { type: 'string' } },
    affectedDependencies: { type: 'array', items: { type: 'string' } },
    codeContextAnalysis: {
      type: 'object',
      properties: {
        available: { type: 'boolean' },
        summary: { type: 'string' },
        frames: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              file: { type: 'string' },
              line: { type: 'number', nullable: true },
              column: { type: 'number', nullable: true },
              fn: { type: 'string', nullable: true },
              observation: { type: 'string' },
            },
            required: ['file', 'observation'],
          },
        },
        suspiciousPatterns: { type: 'array', items: { type: 'string' } },
      },
      required: ['available', 'summary', 'frames', 'suspiciousPatterns'],
    },
    suggestedFixes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          rationale: { type: 'string' },
          codeExample: { type: 'string', nullable: true },
          language: { type: 'string', nullable: true },
          riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
        required: ['title', 'description', 'rationale', 'riskLevel'],
      },
    },
    impact: {
      type: 'object',
      properties: {
        technical: { type: 'string' },
        business: { type: 'string' },
      },
      required: ['technical', 'business'],
    },
    verificationSteps: { type: 'array', items: { type: 'string' } },
    missingEvidence: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'executiveSummary',
    'whatHappened',
    'errorExplanation',
    'stackTraceExplanation',
    'confirmedFacts',
    'rootCauseHypotheses',
    'affectedServices',
    'affectedEndpoints',
    'affectedDependencies',
    'codeContextAnalysis',
    'suggestedFixes',
    'impact',
    'verificationSteps',
    'missingEvidence',
  ],
};

const toStr = (val: unknown, fallback = ''): string =>
  typeof val === 'string' && val.trim() ? val.trim() : fallback;

const toStrArr = (val: unknown, limit = 12): string[] =>
  Array.isArray(val)
    ? val
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, limit)
    : [];

const toConfidence = (val: unknown): AiConfidenceLevel =>
  val === 'high' || val === 'medium' || val === 'low' ? val : 'low';

const toRisk = (val: unknown): AiRiskLevel =>
  val === 'high' || val === 'medium' || val === 'low' ? val : 'medium';

/**
 * Validates and normalizes AI provider JSON output and ensures code-context
 * frames never reference fabricated source files outside real captured frames
 * (when user-provided source code is absent).
 */
export function normalizeInvestigationResult(
  raw: Record<string, unknown>,
  realStackFrames: ParsedStackFrame[],
  hasUserCodeContext: boolean,
): InvestigationResult {
  const realFiles = new Set(realStackFrames.map((f) => f.file.toLowerCase()));

  const hypotheses: RootCauseHypothesis[] = Array.isArray(raw.rootCauseHypotheses)
    ? raw.rootCauseHypotheses
        .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
        .slice(0, 6)
        .map((h) => ({
          title: toStr(h.title, 'Unnamed hypothesis'),
          explanation: toStr(h.explanation, 'No explanation provided.'),
          whyItHappened: toStr(h.whyItHappened, 'Insufficient telemetry to confirm mechanism.'),
          whereItHappened: toStr(h.whereItHappened, 'Not precisely localized.'),
          confidence: toConfidence(h.confidence),
          supportingEvidence: toStrArr(h.supportingEvidence, 10),
          uncertainties: toStrArr(h.uncertainties, 10),
        }))
    : [];

  const rawCode =
    raw.codeContextAnalysis && typeof raw.codeContextAnalysis === 'object'
      ? (raw.codeContextAnalysis as Record<string, unknown>)
      : {};

  const filteredFrames: CodeContextFrame[] = Array.isArray(rawCode.frames)
    ? rawCode.frames
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          file: toStr(f.file),
          line: typeof f.line === 'number' && Number.isFinite(f.line) ? f.line : null,
          column: typeof f.column === 'number' && Number.isFinite(f.column) ? f.column : null,
          fn: typeof f.fn === 'string' && f.fn.trim() ? f.fn.trim() : null,
          observation: toStr(f.observation, 'Observed in stack trace.'),
        }))
        .filter((f) => {
          if (!f.file) return false;
          if (hasUserCodeContext) return true;
          return realFiles.has(f.file.toLowerCase());
        })
        .slice(0, 12)
    : [];

  const codeAvailable =
    hasUserCodeContext || (Boolean(rawCode.available) && filteredFrames.length > 0);
  const codeContextAnalysis: CodeContextAnalysis = {
    available: codeAvailable,
    summary: codeAvailable
      ? toStr(
          rawCode.summary,
          hasUserCodeContext
            ? 'Analysis incorporates user-provided source code context.'
            : 'Stack-frame locations extracted from captured telemetry; full source files are not connected.',
        )
      : 'Source-code context is unavailable for this issue. Attach a snippet or ensure stack traces are captured to enable code-level diagnosis.',
    frames: filteredFrames,
    suspiciousPatterns: codeAvailable ? toStrArr(rawCode.suspiciousPatterns, 8) : [],
  };

  const suggestedFixes: SuggestedFix[] = Array.isArray(raw.suggestedFixes)
    ? raw.suggestedFixes
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .slice(0, 6)
        .map((f) => ({
          title: toStr(f.title, 'Recommended mitigation'),
          description: toStr(f.description, ''),
          rationale: toStr(f.rationale, ''),
          codeExample:
            typeof f.codeExample === 'string' && f.codeExample.trim()
              ? f.codeExample
              : null,
          language:
            typeof f.language === 'string' && f.language.trim() ? f.language.trim() : null,
          riskLevel: toRisk(f.riskLevel),
        }))
    : [];

  const rawImpact =
    raw.impact && typeof raw.impact === 'object'
      ? (raw.impact as Record<string, unknown>)
      : {};

  return {
    executiveSummary: toStr(raw.executiveSummary, 'No executive summary returned.'),
    whatHappened: toStr(raw.whatHappened, 'No incident narrative returned.'),
    errorExplanation: toStr(raw.errorExplanation, 'No plain-language explanation returned.'),
    stackTraceExplanation: toStr(
      raw.stackTraceExplanation,
      realStackFrames.length > 0
        ? 'Stack trace was captured without additional model commentary.'
        : 'No stack trace was captured for this issue.',
    ),
    confirmedFacts: toStrArr(raw.confirmedFacts, 12),
    rootCauseHypotheses: hypotheses,
    affectedServices: toStrArr(raw.affectedServices, 12),
    affectedEndpoints: toStrArr(raw.affectedEndpoints, 12),
    affectedDependencies: toStrArr(raw.affectedDependencies, 12),
    codeContextAnalysis,
    suggestedFixes,
    impact: {
      technical: toStr(rawImpact.technical, 'Technical impact not quantified from telemetry.'),
      business: toStr(rawImpact.business, 'Business impact requires manual assessment.'),
    },
    verificationSteps: toStrArr(raw.verificationSteps, 10),
    missingEvidence: toStrArr(raw.missingEvidence, 10),
  };
}
