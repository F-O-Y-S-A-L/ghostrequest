import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Code2,
  GitBranch,
  History,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { ErrorBanner } from '../ui/ErrorBanner';
import {
  ApiClientError,
  investigationsApi,
  type AiConfidenceLevel,
  type BackendInvestigation,
  type FixVerificationResult,
  type InvestigationEvidencePreview,
} from '../../services/apiClient';
import { cn, formatTimestamp } from '../../utils/format';

interface AiInvestigationPanelProps {
  projectId: string;
  issueId: string;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

function confidenceClass(level: AiConfidenceLevel): string {
  if (level === 'high') return 'text-status-ok font-medium';
  if (level === 'medium') return 'text-status-warn font-medium';
  return 'text-ink-muted';
}

function verdictClass(verdict: FixVerificationResult['verdict']): string {
  if (verdict === 'improved') return 'text-status-ok';
  if (verdict === 'regressed') return 'text-status-err';
  if (verdict === 'persisting') return 'text-status-warn';
  return 'text-ink-secondary';
}

function verdictLabel(verdict: FixVerificationResult['verdict']): string {
  switch (verdict) {
    case 'improved':
      return 'Improved';
    case 'regressed':
      return 'Regressed';
    case 'persisting':
      return 'Persisting';
    default:
      return 'Insufficient telemetry';
  }
}

export function AiInvestigationPanel({
  projectId,
  issueId,
  timezone,
  onNavigate,
}: AiInvestigationPanelProps) {
  const [history, setHistory] = useState<BackendInvestigation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<InvestigationEvidencePreview | null>(null);
  const [aiConfigured, setAiConfigured] = useState<boolean>(true);
  const [activeModel, setActiveModel] = useState<string>('gemini-helium');
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCodeInput, setShowCodeInput] = useState(false);
  const [codeContext, setCodeContext] = useState('');
  const [windowMinutes, setWindowMinutes] = useState(60);
  const [fixVerification, setFixVerification] = useState<FixVerificationResult | null>(null);

  const loadData = useCallback(async () => {
    if (!projectId || !issueId) return;
    setLoading(true);
    setError(null);
    try {
      const [histRes, evRes] = await Promise.all([
        investigationsApi.history(projectId, issueId),
        investigationsApi.evidence(projectId, issueId),
      ]);
      setAiConfigured(histRes.aiConfigured);
      setActiveModel(histRes.model);
      setHistory(histRes.items);
      setEvidence(evRes);

      if (histRes.items.length > 0) {
        setSelectedId((prev) =>
          prev && histRes.items.some((item) => item.id === prev) ? prev : histRes.items[0].id,
        );
        const latestWithFix = histRes.items.find((item) => item.lastFixVerification);
        if (latestWithFix?.lastFixVerification) {
          setFixVerification(latestWithFix.lastFixVerification);
        }
      } else {
        setSelectedId(null);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load AI investigation data.',
      );
    } finally {
      setLoading(false);
    }
  }, [projectId, issueId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selected = history.find((item) => item.id === selectedId) ?? null;

  const handleAnalyze = async (force: boolean) => {
    if (!projectId || !issueId || running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await investigationsApi.analyze(projectId, issueId, {
        force,
        codeContext: codeContext.trim() || undefined,
      });
      setHistory((prev) => {
        const filtered = prev.filter((item) => item.id !== res.id);
        return [res, ...filtered];
      });
      setSelectedId(res.id);
      if (res.lastFixVerification) setFixVerification(res.lastFixVerification);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'AI root cause analysis failed. Please try again.',
      );
      await loadData();
    } finally {
      setRunning(false);
    }
  };

  const handleRetry = async (investigationId: string) => {
    if (!projectId || !issueId || running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await investigationsApi.retry(projectId, issueId, investigationId);
      setHistory((prev) => prev.map((item) => (item.id === res.id ? res : item)));
      setSelectedId(res.id);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Retrying the investigation failed.',
      );
      await loadData();
    } finally {
      setRunning(false);
    }
  };

  const handleVerifyFix = async () => {
    if (!projectId || !issueId || verifying) return;
    setVerifying(true);
    setError(null);
    try {
      const res = await investigationsApi.verifyFix(projectId, issueId, {
        windowMinutes,
      });
      setFixVerification(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to verify fix telemetry.',
      );
    } finally {
      setVerifying(false);
    }
  };

  const timelineEvents =
    selected && selected.timeline.length > 0
      ? selected.timeline
      : evidence?.timeline ?? [];
  const relatedIssues =
    selected && selected.relatedIssues.length > 0
      ? selected.relatedIssues
      : evidence?.relatedIssues ?? [];

  return (
    <section className="space-y-5 border-t border-line pt-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" />
            <h2 className="text-[15px] font-semibold text-ink">
              AI Intelligence & Root Cause Analysis
            </h2>
          </div>
          <p className="text-[12.5px] text-ink-secondary">
            Analyzes sanitized traces, spans, logs, and errors for this issue. Source files are never invented and code is never auto-modified.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            size="sm"
            variant="secondary"
            disabled={running}
            onClick={() => setShowCodeInput((prev) => !prev)}
          >
            <Code2 className="h-3.5 w-3.5 mr-1.5" />
            {showCodeInput ? 'Hide code snippet' : 'Add code context'}
          </Button>
          {selected?.status === 'completed' ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={running || loading}
              onClick={() => void handleAnalyze(true)}
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              )}
              Regenerate
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={running || loading}
              onClick={() => void handleAnalyze(false)}
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 mr-1.5" />
              )}
              {running ? 'Analyzing…' : 'Analyze Root Cause'}
            </Button>
          )}
        </div>
      </div>

      {/* Server configuration notice (never asks for API key in UI) */}
      {!aiConfigured && (
        <div className="rounded-md border border-status-warn/40 bg-status-warn/5 px-3.5 py-2.5 text-[12.5px] text-ink-secondary flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-status-warn shrink-0 mt-0.5" />
          <span>
            Server-side AI analysis is currently unconfigured (`GEMINI_API_KEY` is not set on the backend). Timeline, related issues, and fix verification remain available from your real telemetry.
          </span>
        </div>
      )}

      {/* Optional user-provided source code context */}
      {showCodeInput && (
        <div className="rounded-md border border-line bg-surface p-3 space-y-2">
          <label className="block text-[12px] font-medium text-ink">
            Optional source-code snippet (sanitized before analysis)
          </label>
          <textarea
            value={codeContext}
            onChange={(e) => setCodeContext(e.target.value)}
            rows={5}
            maxLength={16000}
            placeholder="Paste the relevant handler or function here so AI analysis can inspect real code context instead of relying only on stack trace frames."
            className="w-full rounded-md border border-line bg-canvas px-2.5 py-2 font-mono text-[12px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          <p className="text-[11.5px] text-ink-muted">
            Secrets, credentials, tokens, DB URIs, and email addresses are redacted server-side prior to calling the AI model.
          </p>
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {/* Evidence budget summary strip */}
      {evidence && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] font-mono text-ink-muted border-b border-line pb-3">
          <span>model: {selected?.model ?? activeModel}</span>
          <span>traces: {evidence.evidenceStats.tracesIncluded}</span>
          <span>spans: {evidence.evidenceStats.spansIncluded}</span>
          <span>logs: {evidence.evidenceStats.logsIncluded}</span>
          <span>errors: {evidence.evidenceStats.errorGroupsIncluded}</span>
          <span>redacted: {evidence.evidenceStats.redactedCount}</span>
          <span>est. input: ~{evidence.estimatedInputTokens} tok</span>
        </div>
      )}

      {/* Investigation History Selector */}
      {history.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="inline-flex items-center gap-1 text-ink-muted mr-1">
            <History className="h-3.5 w-3.5" />
            <span>History:</span>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {history.map((item) => {
              const isSelected = item.id === selectedId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={cn(
                    'px-2.5 py-1 rounded border text-[11.5px] font-mono transition-colors cursor-pointer',
                    isSelected
                      ? 'border-accent bg-accent/10 text-ink'
                      : 'border-line bg-surface text-ink-secondary hover:text-ink',
                  )}
                >
                  <span>{formatTimestamp(item.createdAt, timezone)}</span>
                  <span className="mx-1.5 text-ink-muted">·</span>
                  <span
                    className={cn(
                      'capitalize',
                      item.status === 'completed'
                        ? 'text-status-ok'
                        : item.status === 'failed'
                          ? 'text-status-err'
                          : 'text-status-warn',
                    )}
                  >
                    {item.status}
                  </span>
                  {item.isStale && <span className="ml-1 text-status-warn">(stale)</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Investigation State */}
      {loading && history.length === 0 ? (
        <div className="py-6 text-[13px] text-ink-muted flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading telemetry evidence and investigation history…</span>
        </div>
      ) : running ? (
        <div className="rounded-lg border border-line bg-surface p-5 flex items-center gap-3 text-[13px] text-ink-secondary">
          <Loader2 className="h-4 w-4 animate-spin text-accent shrink-0" />
          <span>
            Running root cause analysis against sanitized telemetry evidence… This prevents duplicate concurrent runs while processing.
          </span>
        </div>
      ) : selected?.status === 'processing' ? (
        <div className="rounded-lg border border-line bg-surface p-5 flex items-center justify-between gap-4 text-[13px] text-ink-secondary">
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            <span>This investigation is currently processing.</span>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void loadData()}>
            Refresh status
          </Button>
        </div>
      ) : selected?.status === 'failed' ? (
        <div className="rounded-lg border border-status-err/40 bg-status-err/5 p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[13px] font-medium text-status-err">
                Investigation failed ({selected.error?.code ?? 'AI_ERROR'})
              </p>
              <p className="text-[12.5px] text-ink-secondary">
                {selected.error?.message ?? 'The AI provider could not complete this investigation.'}
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={running}
              onClick={() => void handleRetry(selected.id)}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Retry
            </Button>
          </div>
          <p className="text-[11.5px] font-mono text-ink-muted">
            Provider: {selected.provider} · Model: {selected.model} · Attempt #{selected.attemptCount}
          </p>
        </div>
      ) : selected?.status === 'completed' && selected.result ? (
        <div className="space-y-6">
          {/* Metadata banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono text-ink-muted">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{selected.provider}/{selected.model}</span>
              <span>·</span>
              <span>{selected.inputTokensEstimate} in / {selected.outputTokensEstimate} out tok</span>
              <span>·</span>
              <span>{selected.totalDurationMs}ms</span>
              {selected.cacheHit && (
                <>
                  <span>·</span>
                  <span className="text-status-ok">reused cached result</span>
                </>
              )}
              {selected.isStale && (
                <>
                  <span>·</span>
                  <span className="text-status-warn">new telemetry arrived since this run</span>
                </>
              )}
            </div>
            {selected.isStale && (
              <button
                type="button"
                onClick={() => void handleAnalyze(true)}
                className="text-accent hover:underline cursor-pointer"
              >
                Re-run with latest telemetry
              </button>
            )}
          </div>

          {/* Executive Summary */}
          <div className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
            <h3 className="text-[13.5px] font-semibold text-ink">Executive summary</h3>
            <p className="text-[13.5px] text-ink leading-relaxed">
              {selected.result.executiveSummary}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-line text-[12.5px]">
              <div>
                <p className="text-ink-muted mb-0.5">Technical impact</p>
                <p className="text-ink-secondary">{selected.result.impact.technical}</p>
              </div>
              <div>
                <p className="text-ink-muted mb-0.5">Business impact</p>
                <p className="text-ink-secondary">{selected.result.impact.business}</p>
              </div>
            </div>
          </div>

          {/* What Happened & Plain-Language Explanation */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-[13px]">
            <div className="space-y-1.5">
              <h3 className="text-[13.5px] font-semibold text-ink">What happened</h3>
              <p className="text-ink-secondary leading-relaxed">{selected.result.whatHappened}</p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-[13.5px] font-semibold text-ink">Error & stack explanation</h3>
              <p className="text-ink-secondary leading-relaxed">{selected.result.errorExplanation}</p>
              <p className="text-[12.5px] text-ink-muted leading-relaxed pt-1">
                {selected.result.stackTraceExplanation}
              </p>
            </div>
          </div>

          {/* Confirmed Facts vs Root Cause Hypotheses */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 border-t border-line pt-5">
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                <ShieldCheck className="h-4 w-4 text-status-ok" />
                <span>Confirmed facts</span>
              </div>
              {selected.result.confirmedFacts.length === 0 ? (
                <p className="text-[12.5px] text-ink-muted">No confirmed facts returned.</p>
              ) : (
                <ul className="space-y-2 text-[12.5px] text-ink-secondary list-disc pl-4">
                  {selected.result.confirmedFacts.map((fact, idx) => (
                    <li key={idx}>{fact}</li>
                  ))}
                </ul>
              )}
              {selected.result.missingEvidence.length > 0 && (
                <div className="pt-3 border-t border-line space-y-1.5">
                  <p className="text-[12px] font-medium text-ink-muted">Missing evidence / unknowns</p>
                  <ul className="space-y-1 text-[12px] text-ink-muted list-disc pl-4">
                    {selected.result.missingEvidence.map((gap, idx) => (
                      <li key={idx}>{gap}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-[13.5px] font-semibold text-ink">
                Root cause hypotheses (unverified inferences)
              </h3>
              {selected.result.rootCauseHypotheses.length === 0 ? (
                <p className="text-[12.5px] text-ink-muted">No hypotheses returned.</p>
              ) : (
                <div className="space-y-3">
                  {selected.result.rootCauseHypotheses.map((hyp, idx) => (
                    <div
                      key={idx}
                      className="rounded-md border border-line bg-surface p-3.5 space-y-2 text-[12.5px]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="font-semibold text-ink">{hyp.title}</p>
                        <span className={cn('font-mono text-[11.5px] uppercase shrink-0', confidenceClass(hyp.confidence))}>
                          {hyp.confidence} confidence
                        </span>
                      </div>
                      <p className="text-ink-secondary">{hyp.explanation}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-[12px]">
                        <div>
                          <span className="text-ink-muted">Why: </span>
                          <span className="text-ink-secondary">{hyp.whyItHappened}</span>
                        </div>
                        <div>
                          <span className="text-ink-muted">Where: </span>
                          <span className="font-mono text-ink-secondary">{hyp.whereItHappened}</span>
                        </div>
                      </div>
                      {hyp.supportingEvidence.length > 0 && (
                        <div className="pt-1.5">
                          <p className="text-[11.5px] text-ink-muted">Supporting evidence:</p>
                          <ul className="list-disc pl-4 text-ink-secondary space-y-0.5 mt-0.5">
                            {hyp.supportingEvidence.map((ev, i) => (
                              <li key={i}>{ev}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {hyp.uncertainties.length > 0 && (
                        <div className="pt-1">
                          <p className="text-[11.5px] text-ink-muted">Uncertainty:</p>
                          <ul className="list-disc pl-4 text-ink-muted space-y-0.5 mt-0.5">
                            {hyp.uncertainties.map((u, i) => (
                              <li key={i}>{u}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Affected Components */}
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-line pt-4 text-[12.5px]">
            <div>
              <dt className="text-ink-muted mb-1">Affected services</dt>
              <dd className="font-mono text-ink">
                {selected.result.affectedServices.length > 0
                  ? selected.result.affectedServices.join(', ')
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted mb-1">Affected endpoints</dt>
              <dd className="font-mono text-ink break-all">
                {selected.result.affectedEndpoints.length > 0
                  ? selected.result.affectedEndpoints.join(', ')
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted mb-1">Affected dependencies</dt>
              <dd className="font-mono text-ink">
                {selected.result.affectedDependencies.length > 0
                  ? selected.result.affectedDependencies.join(', ')
                  : '—'}
              </dd>
            </div>
          </dl>

          {/* Code Context Analysis */}
          <div className="space-y-2.5 border-t border-line pt-5">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-ink">
              <Code2 className="h-4 w-4 text-ink-muted" />
              <span>Code context analysis</span>
            </div>
            <p className="text-[12.5px] text-ink-secondary">
              {selected.result.codeContextAnalysis.summary}
            </p>
            {selected.result.codeContextAnalysis.frames.length > 0 && (
              <div className="divide-y divide-line border-t border-b border-line text-[12.5px]">
                {selected.result.codeContextAnalysis.frames.map((frame, idx) => (
                  <div key={idx} className="py-2 space-y-0.5">
                    <p className="font-mono text-ink">
                      {frame.file}
                      {frame.line !== null ? `:${frame.line}` : ''}
                      {frame.column !== null ? `:${frame.column}` : ''}
                      {frame.fn ? ` (${frame.fn})` : ''}
                    </p>
                    <p className="text-ink-secondary">{frame.observation}</p>
                  </div>
                ))}
              </div>
            )}
            {selected.result.codeContextAnalysis.suspiciousPatterns.length > 0 && (
              <ul className="list-disc pl-4 text-[12.5px] text-ink-secondary space-y-1">
                {selected.result.codeContextAnalysis.suspiciousPatterns.map((p, idx) => (
                  <li key={idx}>{p}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Suggested Fixes */}
          <div className="space-y-3 border-t border-line pt-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-ink">
                <Wrench className="h-4 w-4 text-ink-muted" />
                <span>Suggested fixes</span>
              </div>
              <span className="text-[11.5px] text-ink-muted">
                Advisory only — never auto-applied
              </span>
            </div>
            {selected.result.suggestedFixes.length === 0 ? (
              <p className="text-[12.5px] text-ink-muted">No concrete fixes suggested.</p>
            ) : (
              <div className="space-y-3">
                {selected.result.suggestedFixes.map((fix, idx) => (
                  <div
                    key={idx}
                    className="rounded-md border border-line bg-surface p-3.5 space-y-2 text-[12.5px]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-semibold text-ink">{fix.title}</p>
                      <span className="font-mono text-[11px] uppercase text-ink-muted shrink-0">
                        {fix.riskLevel} risk
                      </span>
                    </div>
                    <p className="text-ink-secondary">{fix.description}</p>
                    <p className="text-ink-muted">
                      <span className="font-medium text-ink-secondary">Why it works: </span>
                      {fix.rationale}
                    </p>
                    {fix.codeExample && (
                      <pre className="rounded border border-line bg-canvas p-2.5 overflow-x-auto font-mono text-[11.5px] text-ink">
                        <code>{fix.codeExample}</code>
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Verification Steps */}
          {selected.result.verificationSteps.length > 0 && (
            <div className="space-y-2 border-t border-line pt-5">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-ink">
                <CheckCircle2 className="h-4 w-4 text-status-ok" />
                <span>Verification steps</span>
              </div>
              <ol className="list-decimal pl-5 space-y-1 text-[12.5px] text-ink-secondary">
                {selected.result.verificationSteps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-line p-5 text-[13px] text-ink-secondary flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <span>
            No AI investigation has been run for this issue yet. Trigger analysis to generate a root cause report, plain-language explanation, and advisory fix plan.
          </span>
          <Button
            size="sm"
            variant="primary"
            disabled={running}
            onClick={() => void handleAnalyze(false)}
          >
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            Analyze Root Cause
          </Button>
        </div>
      )}

      {/* Deterministic Fix Verification */}
      <div className="space-y-3 border-t border-line pt-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-semibold text-ink">Fix verification</h3>
            <p className="text-[12px] text-ink-muted">
              Compares error frequency and latency before vs after a fix window using live MongoDB telemetry. Never auto-resolves without sufficient evidence.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={windowMinutes}
              onChange={(e) => setWindowMinutes(Number(e.target.value))}
              className="h-8 rounded-md border border-line bg-surface px-2 text-[12px] text-ink focus:border-accent focus:outline-none"
            >
              <option value={30}>30m window</option>
              <option value={60}>1h window</option>
              <option value={360}>6h window</option>
              <option value={1440}>24h window</option>
            </select>
            <Button
              size="sm"
              variant="secondary"
              disabled={verifying}
              onClick={() => void handleVerifyFix()}
            >
              {verifying && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              Verify fix
            </Button>
          </div>
        </div>

        {fixVerification && (
          <div className="rounded-md border border-line bg-surface p-3.5 space-y-2.5 text-[12.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={cn('font-semibold', verdictClass(fixVerification.verdict))}>
                {verdictLabel(fixVerification.verdict)}
              </span>
              <span className="font-mono text-[11.5px] text-ink-muted tabular-nums">
                Checked {formatTimestamp(fixVerification.checkedAt, timezone)}
              </span>
            </div>
            <p className="text-ink-secondary">{fixVerification.summary}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 font-mono text-[12px]">
              <div className="border border-line rounded p-2.5 bg-canvas">
                <p className="text-ink-muted mb-1">Before ({fixVerification.windowMinutes}m)</p>
                <p className="text-ink">
                  Traces: {fixVerification.before.traceCount} · Errors: {fixVerification.before.errorOccurrenceCount} ({fixVerification.before.errorRatePercent}%)
                </p>
                <p className="text-ink-secondary">
                  Avg: {fixVerification.before.avgLatencyMs ?? '—'}ms · P95: {fixVerification.before.p95LatencyMs ?? '—'}ms
                </p>
              </div>
              <div className="border border-line rounded p-2.5 bg-canvas">
                <p className="text-ink-muted mb-1">After ({fixVerification.windowMinutes}m)</p>
                <p className="text-ink">
                  Traces: {fixVerification.after.traceCount} · Errors: {fixVerification.after.errorOccurrenceCount} ({fixVerification.after.errorRatePercent}%)
                </p>
                <p className="text-ink-secondary">
                  Avg: {fixVerification.after.avgLatencyMs ?? '—'}ms · P95: {fixVerification.after.p95LatencyMs ?? '—'}ms
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Investigation Timeline (deterministic real telemetry) */}
      <div className="space-y-3 border-t border-line pt-5">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-ink">
          <Clock className="h-4 w-4 text-ink-muted" />
          <span>Investigation timeline</span>
        </div>
        {timelineEvents.length === 0 ? (
          <p className="text-[12.5px] text-ink-muted">No chronological telemetry events linked yet.</p>
        ) : (
          <div className="divide-y divide-line border-t border-b border-line">
            {timelineEvents.map((ev, idx) => (
              <div
                key={`${ev.timestamp}-${idx}`}
                className={cn(
                  'py-2.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 text-[12.5px]',
                  ev.contributing && 'bg-surface/60 px-2 -mx-2 rounded',
                )}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="font-mono text-[11px] uppercase text-ink-muted">
                      {ev.kind}
                    </span>
                    <span className="font-medium text-ink">{ev.label}</span>
                    {ev.contributing && (
                      <span className="text-[11px] text-status-warn font-mono">contributing</span>
                    )}
                  </div>
                  <p className="text-ink-secondary break-words">{ev.detail}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                    {formatTimestamp(ev.timestamp, timezone)}
                  </span>
                  {ev.traceId && (
                    <button
                      type="button"
                      onClick={() => onNavigate(`/traces/${encodeURIComponent(ev.traceId!)}`)}
                      className="text-[11.5px] text-accent hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      Trace <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                  {!ev.traceId && ev.errorGroupId && (
                    <button
                      type="button"
                      onClick={() => onNavigate(`/errors/${encodeURIComponent(ev.errorGroupId!)}`)}
                      className="text-[11.5px] text-accent hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      Error <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Related Historical Issues */}
      <div className="space-y-3 border-t border-line pt-5">
        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-ink">
          <GitBranch className="h-4 w-4 text-ink-muted" />
          <span>Related historical issues</span>
        </div>
        {relatedIssues.length === 0 ? (
          <p className="text-[12.5px] text-ink-muted">
            No sufficiently similar historical issues found in this project.
          </p>
        ) : (
          <div className="divide-y divide-line border-t border-b border-line">
            {relatedIssues.map((rel) => (
              <div
                key={rel.issueId}
                className="py-2.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 text-[12.5px]"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{rel.title}</span>
                    <span className="font-mono text-[11px] text-ink-muted capitalize">
                      {rel.status} · {rel.similarityScore}% match
                    </span>
                  </div>
                  <p className="text-[12px] text-ink-muted">{rel.matchReasons.join(' · ')}</p>
                  {rel.resolutionNote && (
                    <p className="text-[12px] text-status-ok">
                      Previous resolution: {rel.resolutionNote}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(`/issues/${encodeURIComponent(rel.issueId)}`)}
                  className="text-[12px] font-medium text-accent hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  Open <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
