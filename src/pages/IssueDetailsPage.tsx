import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  GitCommitHorizontal,
  ShieldAlert,
} from 'lucide-react';
import { AiInvestigationPanel } from '../components/issues/AiInvestigationPanel';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { SkeletonRows } from '../components/ui/Skeleton';
import {
  ApiClientError,
  issuesApi,
  type BackendIssue,
  type IssueCategory,
  type IssueSeverity,
  type IssueStatus,
  type IssueType,
} from '../services/apiClient';
import { cn, formatTimestamp } from '../utils/format';

interface IssueDetailsPageProps {
  isAuthenticated: boolean;
  projectId: string;
  issueId: string;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

const CATEGORY_LABELS: Record<IssueCategory, string> = {
  application_error: 'Application Error',
  database_error: 'Database Error',
  network_error: 'Network Error',
  authentication_error: 'Authentication Error',
  performance_issue: 'Performance Issue',
  configuration_error: 'Configuration Error',
  external_api_error: 'External API Error',
  unknown: 'Unknown',
};

const TYPE_LABELS: Record<IssueType, string> = {
  error: 'Error',
  anomaly: 'Anomaly',
  spike: 'Spike',
  regression: 'Regression',
  warning: 'Warning',
};

function severityText(severity: IssueSeverity): string {
  if (severity === 'critical') return 'text-status-err font-semibold';
  if (severity === 'high') return 'text-status-err font-medium';
  if (severity === 'medium') return 'text-status-warn font-medium';
  return 'text-ink-muted';
}

export function IssueDetailsPage({
  isAuthenticated,
  projectId,
  issueId,
  timezone,
  onNavigate,
}: IssueDetailsPageProps) {
  const [issue, setIssue] = useState<BackendIssue | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [updating, setUpdating] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!isAuthenticated || !projectId || !issueId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await issuesApi.detail(projectId, issueId);
      setIssue(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load issue details.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, projectId, issueId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleStatusChange = async (nextStatus: IssueStatus) => {
    if (!issue || !projectId) return;
    setUpdating(true);
    setError(null);
    try {
      const updated = await issuesApi.updateStatus(
        projectId,
        issue.id,
        nextStatus,
        statusNote.trim() || undefined,
      );
      setIssue(updated);
      setStatusNote('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update issue status.');
    } finally {
      setUpdating(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <EmptyState
        icon={<ShieldAlert className="h-5 w-5" />}
        title="Sign in to inspect issue details"
        description="Issue evidence and status history are scoped to your authenticated project."
        action={
          <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
            Sign in
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <button
          type="button"
          onClick={() => onNavigate('/issues')}
          className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-muted hover:text-ink transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Issues</span>
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadDetail()} />}

      {loading ? (
        <div className="border-t border-b border-line">
          <SkeletonRows rows={6} columns={4} />
        </div>
      ) : !issue ? (
        <EmptyState
          title="Issue not found"
          description="This issue may have been deleted or belongs to a different project."
        />
      ) : (
        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between pb-5 border-b border-line">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[12px]">
                <span className={cn('capitalize', severityText(issue.severity))}>
                  {issue.severity} ({issue.priorityScore}/100)
                </span>
                <span className="text-ink-muted">·</span>
                <span className="text-ink-secondary">{TYPE_LABELS[issue.issueType]}</span>
                <span className="text-ink-muted">·</span>
                <span className="text-ink-secondary">{CATEGORY_LABELS[issue.category]}</span>
                <span className="text-ink-muted">·</span>
                <span className="text-ink-muted">{issue.environment}</span>
              </div>
              <h1 className="text-[22px] font-semibold tracking-tight text-ink">
                {issue.title}
              </h1>
              <p className="text-[13.5px] text-ink-secondary max-w-3xl">{issue.summary}</p>
            </div>

            <div className="flex flex-col gap-2 shrink-0 sm:min-w-[260px]">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['open', 'investigating', 'resolved', 'ignored'] as IssueStatus[]).map((st) => (
                  <Button
                    key={st}
                    size="sm"
                    variant={issue.status === st ? 'primary' : 'secondary'}
                    disabled={updating}
                    onClick={() => void handleStatusChange(st)}
                  >
                    {st.charAt(0).toUpperCase() + st.slice(1)}
                  </Button>
                ))}
              </div>
              <input
                type="text"
                value={statusNote}
                onChange={(e) => setStatusNote(e.target.value)}
                placeholder="Optional note for status change…"
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          {/* Core Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-line rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-line bg-surface">
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Occurrences</p>
              <p className="mt-1 font-mono text-[18px] tabular-nums text-ink">
                {issue.occurrenceCount.toLocaleString()}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">First seen</p>
              <p className="mt-1 font-mono text-[12.5px] tabular-nums text-ink">
                {formatTimestamp(issue.firstSeenAt, timezone)}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Last seen</p>
              <p className="mt-1 font-mono text-[12.5px] tabular-nums text-ink">
                {formatTimestamp(issue.lastSeenAt, timezone)}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Confidence</p>
              <p className="mt-1 font-mono text-[14px] capitalize text-ink">
                {issue.evidence.confidence}
              </p>
            </div>
          </div>

          {/* Detection Evidence */}
          <section className="space-y-3 border-t border-line pt-5">
            <h2 className="text-[14px] font-semibold text-ink">Detection evidence</h2>
            <p className="text-[13.5px] text-ink-secondary">{issue.evidence.reason}</p>

            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 pt-2 text-[13px]">
              <div>
                <dt className="text-[12px] text-ink-muted">Affected service</dt>
                <dd className="font-mono text-ink mt-0.5">
                  {issue.evidence.affectedService ?? issue.serviceName ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-ink-muted">Affected endpoint</dt>
                <dd className="font-mono text-ink mt-0.5 truncate">
                  {issue.evidence.affectedEndpoint ?? issue.endpoint ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-ink-muted">Detected at</dt>
                <dd className="font-mono text-ink mt-0.5 tabular-nums">
                  {formatTimestamp(issue.evidence.detectionTime, timezone)}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-ink-muted">Current value</dt>
                <dd className="font-mono text-ink mt-0.5 tabular-nums">
                  {issue.evidence.currentValue !== null
                    ? `${issue.evidence.currentValue}${issue.evidence.unit ? ` ${issue.evidence.unit}` : ''}`
                    : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-ink-muted">Baseline value</dt>
                <dd className="font-mono text-ink mt-0.5 tabular-nums">
                  {issue.evidence.baselineValue !== null
                    ? `${issue.evidence.baselineValue}${issue.evidence.unit ? ` ${issue.evidence.unit}` : ''}`
                    : 'Insufficient history'}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-ink-muted">Change from baseline</dt>
                <dd className="font-mono text-ink mt-0.5 tabular-nums">
                  {issue.evidence.changePercent !== null
                    ? `${issue.evidence.changePercent > 0 ? '+' : ''}${issue.evidence.changePercent}%`
                    : '—'}
                </dd>
              </div>
            </dl>
          </section>

          {/* Deployment correlation (only rendered when backed by real telemetry metadata) */}
          {issue.deploymentCorrelation && (
            <section className="rounded-lg border border-line bg-surface p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <GitCommitHorizontal className="h-4 w-4 text-accent" />
                <span>Deployment correlation ({issue.deploymentCorrelation.confidence} confidence)</span>
              </div>
              <p className="font-mono text-[12.5px] text-ink-secondary">
                Deployment: {issue.deploymentCorrelation.deploymentId}
                {issue.deploymentCorrelation.version ? ` · v${issue.deploymentCorrelation.version}` : ''}
              </p>
              <p className="text-[12.5px] text-ink-muted">{issue.deploymentCorrelation.evidence}</p>
            </section>
          )}

          {/* Priority score breakdown */}
          {issue.priorityFactors && (
            <section className="space-y-3 border-t border-line pt-5">
              <h2 className="text-[14px] font-semibold text-ink">Priority breakdown</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-[12.5px]">
                {[
                  ['Frequency', issue.priorityFactors.frequencyScore, 22],
                  ['Services', issue.priorityFactors.serviceImpactScore, 18],
                  ['Impact', issue.priorityFactors.userFacingScore, 18],
                  ['Degradation', issue.priorityFactors.degradationScore, 20],
                  ['Duration', issue.priorityFactors.durationScore, 12],
                  ['History', issue.priorityFactors.historicalScore, 10],
                ].map(([label, score, max]) => (
                  <div key={String(label)} className="border border-line rounded-md px-3 py-2 bg-surface">
                    <p className="text-ink-muted">{label}</p>
                    <p className="mt-0.5 font-mono tabular-nums text-ink">
                      {score} / {max}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Relevant telemetry */}
          <section className="space-y-3 border-t border-line pt-5">
            <h2 className="text-[14px] font-semibold text-ink">Relevant telemetry</h2>
            {issue.evidence.relevantTelemetry.length === 0 ? (
              <p className="text-[13px] text-ink-muted">No individual telemetry items attached to this aggregate detection.</p>
            ) : (
              <div className="divide-y divide-line border-t border-b border-line">
                {issue.evidence.relevantTelemetry.map((ref, idx) => {
                  const target =
                    ref.kind === 'trace'
                      ? `/traces/${encodeURIComponent(ref.id)}`
                      : ref.kind === 'error_group'
                        ? `/errors/${encodeURIComponent(ref.id)}`
                        : ref.kind === 'log' && issue.sampleTraceIds[0]
                          ? `/logs?traceId=${encodeURIComponent(issue.sampleTraceIds[0])}`
                          : null;
                  return (
                    <div
                      key={`${ref.kind}-${ref.id}-${idx}`}
                      className="flex items-center justify-between gap-4 py-2.5 text-[13px]"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-[11.5px] uppercase text-ink-muted mr-2">
                          {ref.kind.replace('_', ' ')}
                        </span>
                        <span className="text-ink truncate">{ref.label}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-[11.5px] text-ink-muted tabular-nums hidden sm:inline">
                          {formatTimestamp(ref.timestamp, timezone)}
                        </span>
                        {target && (
                          <button
                            type="button"
                            onClick={() => onNavigate(target)}
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline cursor-pointer"
                          >
                            <span>Inspect</span>
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* AI Intelligence & Root Cause Analysis */}
          <AiInvestigationPanel
            projectId={projectId}
            issueId={issue.id}
            timezone={timezone}
            onNavigate={onNavigate}
          />

          {/* Status history */}
          <section className="space-y-3 border-t border-line pt-5">
            <h2 className="text-[14px] font-semibold text-ink">Issue history</h2>
            <div className="divide-y divide-line border-t border-b border-line">
              {[...issue.statusHistory].reverse().map((h, idx) => (
                <div key={`${h.changedAt}-${idx}`} className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[13px]">
                  <div className="min-w-0">
                    <span className="font-mono text-[12px] text-ink capitalize">
                      {h.fromStatus ? `${h.fromStatus} → ${h.toStatus}` : `Created (${h.toStatus})`}
                    </span>
                    <span className="ml-2 text-ink-secondary">{h.reason}</span>
                  </div>
                  <span className="font-mono text-[11.5px] text-ink-muted tabular-nums shrink-0">
                    {formatTimestamp(h.changedAt, timezone)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
