import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Gauge,
  RefreshCw,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { PageHeader } from '../components/ui/PageHeader';
import {
  ApiClientError,
  operationsApi,
  type OperationsSummaryResponse,
} from '../services/apiClient';
import type { Project } from '../types';
import { cn, formatTimestamp } from '../utils/format';

interface OperationsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment?: string;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

export function OperationsPage({
  isAuthenticated,
  activeProject,
  activeEnvironment = 'all',
  timezone,
  onNavigate,
}: OperationsPageProps) {
  const [summary, setSummary] = useState<OperationsSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setSummary(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.getSummary(
        activeProject.id,
        activeEnvironment === 'all' ? undefined : activeEnvironment,
      );
      setSummary(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to load operations summary.',
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, activeProject, activeEnvironment]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Operations"
          description="Unified operational view of active incidents, critical alerts, unresolved issues, releases, and delivery health."
        />
        <EmptyState
          icon={<Gauge className="h-5 w-5" />}
          title="Sign in to view operations"
          description="Monitor live incidents, escalated alerts, recent deployments, and notification delivery status from one workspace."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations"
        meta={activeProject?.name ?? undefined}
        description="Active incidents, high-priority alerts, unresolved issues, recent deployments, and notification delivery health."
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={loading || !activeProject}
            onClick={() => void loadSummary()}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            <span>Refresh</span>
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadSummary()} />}

      <section className="grid grid-cols-2 lg:grid-cols-6 border-t border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
        <div className="py-4 pr-4 lg:pr-5">
          <p className="text-[12px] text-ink-muted">Active incidents</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums leading-none',
              (summary?.counts.activeIncidents ?? 0) > 0 ? 'text-status-err' : 'text-ink',
            )}
          >
            {summary?.counts.activeIncidents ?? 0}
          </p>
        </div>
        <div className="py-4 pl-4 lg:px-5">
          <p className="text-[12px] text-ink-muted">Critical alerts</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums leading-none',
              (summary?.counts.criticalAlerts ?? 0) > 0 ? 'text-status-err' : 'text-ink',
            )}
          >
            {summary?.counts.criticalAlerts ?? 0}
          </p>
        </div>
        <div className="py-4 pr-4 lg:px-5">
          <p className="text-[12px] text-ink-muted">Active alerts</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-ink leading-none">
            {summary?.counts.activeAlerts ?? 0}
          </p>
        </div>
        <div className="py-4 pl-4 lg:px-5">
          <p className="text-[12px] text-ink-muted">Unresolved issues</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-ink leading-none">
            {summary?.counts.unresolvedIssues ?? 0}
          </p>
        </div>
        <div className="py-4 pr-4 lg:px-5">
          <p className="text-[12px] text-ink-muted">Recent releases</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-ink leading-none">
            {summary?.counts.recentReleases ?? 0}
          </p>
        </div>
        <div className="py-4 pl-4 lg:pl-5">
          <p className="text-[12px] text-ink-muted">Failed deliveries</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums leading-none',
              (summary?.counts.failedDeliveries ?? 0) > 0 ? 'text-status-err' : 'text-ink',
            )}
          >
            {summary?.counts.failedDeliveries ?? 0}
          </p>
        </div>
      </section>

      {loading && !summary ? (
        <div className="h-48 bg-surface/40 animate-pulse" />
      ) : summary ? (
        <div className="grid gap-8 lg:grid-cols-2">
          {/* Active Incidents */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Active incidents</h2>
              <button
                type="button"
                onClick={() => onNavigate('/incidents')}
                className="inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline cursor-pointer"
              >
                <span>View all</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {summary.activeIncidents.length === 0 ? (
              <p className="border-t border-b border-line py-6 text-[13px] text-ink-muted">
                No active incidents.
              </p>
            ) : (
              <div className="divide-y divide-line border-t border-b border-line">
                {summary.activeIncidents.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => onNavigate(`/incidents?id=${encodeURIComponent(inc.id)}`)}
                    className="w-full py-3 text-left hover:bg-surface-hover/50 flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-medium text-ink truncate">{inc.title}</p>
                      <p className="text-[12px] font-mono text-ink-muted">
                        <span
                          className={
                            inc.severity === 'critical' ? 'text-status-err' : 'text-status-warn'
                          }
                        >
                          {inc.severity}
                        </span>{' '}
                        · {inc.status} · {inc.environment}
                      </p>
                    </div>
                    <span className="font-mono text-[11.5px] text-ink-muted shrink-0 tabular-nums">
                      {formatTimestamp(inc.startedAt, timezone)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Critical & High Alerts */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Critical & high alerts</h2>
              <button
                type="button"
                onClick={() => onNavigate('/alerts')}
                className="inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline cursor-pointer"
              >
                <span>Open alerts</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {summary.criticalAlerts.length === 0 ? (
              <p className="border-t border-b border-line py-6 text-[13px] text-ink-muted">
                No active critical or high-priority alerts.
              </p>
            ) : (
              <div className="divide-y divide-line border-t border-b border-line">
                {summary.criticalAlerts.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      a.issueId
                        ? onNavigate(`/issues/${encodeURIComponent(a.issueId)}`)
                        : onNavigate('/alerts')
                    }
                    className="w-full py-3 text-left hover:bg-surface-hover/50 flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-medium text-ink truncate">{a.title}</p>
                      <p className="text-[12px] font-mono text-ink-muted">
                        <span
                          className={
                            a.priority === 'critical' ? 'text-status-err' : 'text-status-warn'
                          }
                        >
                          {a.priority}
                        </span>
                        {a.escalationLevel > 0 ? ` · L${a.escalationLevel}` : ''}
                        {a.serviceName ? ` · ${a.serviceName}` : ''}
                      </p>
                    </div>
                    <span className="font-mono text-[11.5px] text-ink-muted shrink-0 tabular-nums">
                      {formatTimestamp(a.triggeredAt, timezone)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Unresolved Issues */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Unresolved issues</h2>
              <button
                type="button"
                onClick={() => onNavigate('/issues')}
                className="inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline cursor-pointer"
              >
                <span>Open issues</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {summary.unresolvedIssues.length === 0 ? (
              <p className="border-t border-b border-line py-6 text-[13px] text-ink-muted">
                No unresolved issues detected.
              </p>
            ) : (
              <div className="divide-y divide-line border-t border-b border-line">
                {summary.unresolvedIssues.map((iss) => (
                  <button
                    key={iss.id}
                    type="button"
                    onClick={() => onNavigate(`/issues/${encodeURIComponent(iss.id)}`)}
                    className="w-full py-3 text-left hover:bg-surface-hover/50 flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-medium text-ink truncate">{iss.title}</p>
                      <p className="text-[12px] font-mono text-ink-muted">
                        {iss.severity} · {iss.category} · ×{iss.occurrenceCount}
                      </p>
                    </div>
                    <span className="font-mono text-[11.5px] text-ink-muted shrink-0 tabular-nums">
                      Score {iss.priorityScore}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Recent Deployments + Delivery Health */}
          <section className="space-y-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-ink">Recent deployments</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('/releases')}
                  className="inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline cursor-pointer"
                >
                  <span>View releases</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              {summary.recentReleases.length === 0 ? (
                <p className="border-t border-b border-line py-6 text-[13px] text-ink-muted">
                  No deployments registered yet.
                </p>
              ) : (
                <div className="divide-y divide-line border-t border-b border-line">
                  {summary.recentReleases.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onNavigate(`/releases?id=${encodeURIComponent(r.id)}`)}
                      className="w-full py-3 text-left hover:bg-surface-hover/50 flex items-start justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-[13.5px] font-medium text-ink">{r.version}</p>
                        <p className="text-[12px] text-ink-muted">
                          {r.environment}
                          {r.commitSha ? ` · ${r.commitSha.slice(0, 7)}` : ''}
                          {r.author ? ` · ${r.author}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-[11.5px] text-ink-muted shrink-0 tabular-nums">
                        {formatTimestamp(r.deployedAt, timezone)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-line pt-4">
              <h3 className="text-[14px] font-semibold text-ink">Notification delivery status</h3>
              <div className="grid grid-cols-4 gap-3 font-mono text-[13px] tabular-nums">
                <div>
                  <p className="text-[11.5px] font-sans text-ink-muted">Sent</p>
                  <p className="text-status-ok font-semibold">{summary.deliveryStatus.sent}</p>
                </div>
                <div>
                  <p className="text-[11.5px] font-sans text-ink-muted">Pending</p>
                  <p className="text-ink font-semibold">{summary.deliveryStatus.pending}</p>
                </div>
                <div>
                  <p className="text-[11.5px] font-sans text-ink-muted">Failed</p>
                  <p
                    className={cn(
                      'font-semibold',
                      summary.deliveryStatus.failed > 0 ? 'text-status-err' : 'text-ink',
                    )}
                  >
                    {summary.deliveryStatus.failed}
                  </p>
                </div>
                <div>
                  <p className="text-[11.5px] font-sans text-ink-muted">Skipped</p>
                  <p className="text-ink-muted font-semibold">{summary.deliveryStatus.skipped}</p>
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
