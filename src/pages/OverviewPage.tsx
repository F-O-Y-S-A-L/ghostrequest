import {
  Activity,
  ArrowRight,
  CheckCircle2,
  FolderPlus,
  RefreshCw,
} from 'lucide-react';
import { ActivityChart } from '../components/charts/ActivityChart';
import { DateRangePicker } from '../components/dashboard/DateRangePicker';
import { LiveActivityFeed } from '../components/dashboard/LiveActivityFeed';
import { ServiceHealthOverview } from '../components/dashboard/ServiceHealthOverview';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { MethodText, StatusText } from '../components/ui/HttpText';
import { PageHeader } from '../components/ui/PageHeader';
import { RelativeTime } from '../components/ui/RelativeTime';
import { SkeletonRows } from '../components/ui/Skeleton';
import { PREVIEW_ACTIVITY_24H } from '../data/previewData';
import type { RefreshConnectionState } from '../hooks/useDashboardRefresh';
import type {
  LiveActivityEvent,
  ProjectTraceStatsResponse,
} from '../services/apiClient';
import type {
  DashboardRefreshMode,
  HttpMethod,
  OnboardingStepState,
  Project,
  Trace,
  TraceTimeRange,
  UserProfile,
  WorkspacePreferences,
} from '../types';
import { cn, formatDuration } from '../utils/format';

interface OverviewPageProps {
  isAuthenticated: boolean;
  user: UserProfile;
  projects: Project[];
  activeProject: Project | null;
  activeEnvironment: string;
  onSelectProject: (id: string) => void;
  stats: ProjectTraceStatsResponse | null;
  statsLoading: boolean;
  statsError: string | null;
  statsRange: TraceTimeRange;
  customFrom: string;
  customTo: string;
  onChangeStatsRange: (
    range: TraceTimeRange,
    nextCustomFrom?: string,
    nextCustomTo?: string,
  ) => void;
  refreshMode: DashboardRefreshMode;
  onChangeRefreshMode: (mode: DashboardRefreshMode) => void;
  connectionState: RefreshConnectionState;
  lastSyncedAt: string | null;
  activityEvents: LiveActivityEvent[];
  activityLoading: boolean;
  activityError: string | null;
  onRetryStats: () => void;
  previewTraces: Trace[];
  onboardingSteps: OnboardingStepState[];
  preferences: WorkspacePreferences;
  onTogglePreviewData: () => void;
  onNavigate: (path: string) => void;
}

const RANGE_LABELS: Record<TraceTimeRange, string> = {
  '5m': 'Last 5 minutes',
  '15m': 'Last 15 minutes',
  '1h': 'Last hour',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  custom: 'Custom range',
};

export function OverviewPage({
  isAuthenticated,
  user,
  projects,
  activeProject,
  activeEnvironment,
  onSelectProject,
  stats,
  statsLoading,
  statsError,
  statsRange,
  customFrom,
  customTo,
  onChangeStatsRange,
  refreshMode,
  onChangeRefreshMode,
  connectionState,
  lastSyncedAt,
  activityEvents,
  activityLoading,
  activityError,
  onRetryStats,
  previewTraces,
  onboardingSteps,
  preferences,
  onTogglePreviewData,
  onNavigate,
}: OverviewPageProps) {
  const showPreview = !isAuthenticated && preferences.showPreviewData && Boolean(activeProject);
  const completedCount = onboardingSteps.filter((s) => s.completed).length;
  const totalSteps = onboardingSteps.length;
  const nextOnboardingStep = onboardingSteps.find((s) => !s.completed);
  const progressPct = totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0;

  const previewTotal = showPreview
    ? PREVIEW_ACTIVITY_24H.reduce((acc, b) => acc + b.requests, 0)
    : 0;
  const previewErrors = showPreview
    ? PREVIEW_ACTIVITY_24H.reduce((acc, b) => acc + b.errors, 0)
    : 0;
  const previewAvgDuration = showPreview
    ? Math.round(
        PREVIEW_ACTIVITY_24H.reduce((acc, b) => acc + b.avgDurationMs, 0) /
          PREVIEW_ACTIVITY_24H.length,
      )
    : 0;
  const previewErrorRate =
    previewTotal > 0 ? ((previewErrors / previewTotal) * 100).toFixed(2) : '0.00';

  const hasLiveTelemetry = isAuthenticated && Boolean(stats && stats.total > 0);
  const chartData = isAuthenticated
    ? (stats?.buckets ?? []).map((b) => ({
        label: b.label,
        requests: b.requests,
        errors: b.errors,
        avgDurationMs: b.avgDurationMs,
      }))
    : showPreview
      ? PREVIEW_ACTIVITY_24H
      : [];

  const maxRecentDuration = Math.max(
    1,
    ...(stats?.recentTraces ?? []).map((t) => t.duration),
  );

  const healthLabel =
    !hasLiveTelemetry
      ? 'No telemetry'
      : stats!.errorRate >= 5
        ? 'Elevated errors'
        : stats!.errorRate > 0
          ? 'Minor errors'
          : 'Healthy';

  const healthTone =
    !hasLiveTelemetry
      ? 'text-ink-muted'
      : stats!.errorRate >= 5
        ? 'text-status-err'
        : stats!.errorRate > 0
          ? 'text-status-warn'
          : 'text-status-ok';

  return (
    <div className="space-y-8">
      <PageHeader
        title="Overview"
        description={
          isAuthenticated
            ? stats?.hasTelemetry
              ? `Operational summary for ${activeProject?.name ?? 'your project'} · ${RANGE_LABELS[statsRange]}${activeEnvironment !== 'all' ? ` · ${activeEnvironment}` : ''}`
              : `Welcome, ${user.name.split(' ')[0]}. Connect @ghost-request/node to start collecting live API traces.`
            : showPreview
              ? 'Previewing sample telemetry. Sign in to inspect your project data.'
              : 'Sign in to inspect your API observability metrics.'
        }
        actions={
          <>
            {isAuthenticated ? (
              <>
                <DateRangePicker
                  value={statsRange}
                  customFrom={customFrom}
                  customTo={customTo}
                  onChange={onChangeStatsRange}
                />
                <label htmlFor="overview-refresh-mode" className="sr-only">
                  Automatic refresh interval
                </label>
                <select
                  id="overview-refresh-mode"
                  value={refreshMode}
                  onChange={(e) =>
                    onChangeRefreshMode(e.target.value as DashboardRefreshMode)
                  }
                  className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-secondary hover:border-line-strong hover:text-ink focus:border-accent focus:outline-none cursor-pointer"
                >
                  <option value="realtime">Live (SSE)</option>
                  <option value="10s">Every 10s</option>
                  <option value="30s">Every 30s</option>
                  <option value="60s">Every 1m</option>
                  <option value="off">Manual</option>
                </select>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onRetryStats}
                  disabled={statsLoading || !activeProject}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', statsLoading && 'animate-spin')} />
                  <span>Refresh</span>
                </Button>
              </>
            ) : (
              <Button variant="secondary" size="sm" onClick={onTogglePreviewData}>
                {preferences.showPreviewData ? 'Hide preview data' : 'Load preview data'}
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={() => onNavigate('/traces')}>
              <span>Open Trace Explorer</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </>
        }
      />

      {/* Mobile project switcher */}
      {projects.length > 0 && activeProject && (
        <div className="lg:hidden flex items-center gap-2">
          <label htmlFor="overview-project-mobile" className="text-[13px] text-ink-muted shrink-0">
            Project
          </label>
          <select
            id="overview-project-mobile"
            value={activeProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="h-9 flex-1 rounded-md border border-line bg-surface px-3 text-[13px] font-medium text-ink focus:border-accent focus:outline-none"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {statsError && <ErrorBanner message={statsError} onRetry={onRetryStats} />}

      {/* Compact setup bar only while incomplete */}
      {completedCount < totalSteps && (
        <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-5">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px]">
              <span className="font-medium text-ink">Setup checklist</span>
              <span aria-hidden="true" className="text-ink-muted">·</span>
              <span className="font-mono text-[12.5px] text-ink-secondary tabular-nums">
                {completedCount} of {totalSteps} complete
              </span>
              {nextOnboardingStep && (
                <>
                  <span aria-hidden="true" className="text-ink-muted hidden sm:inline">·</span>
                  <span className="text-ink-muted truncate hidden sm:inline">
                    Next: {nextOnboardingStep.title}
                  </span>
                </>
              )}
            </div>
            <div className="h-1 w-full max-w-sm rounded-full bg-surface-elevated overflow-hidden">
              <div
                className="h-full bg-accent transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onNavigate('/onboarding')}>
            <span>Continue setup</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </section>
      )}

      {/* Main metrics + activity */}
      {isAuthenticated ? (
        !activeProject ? (
          <EmptyState
            icon={<FolderPlus className="h-5 w-5" />}
            title="Create your first project"
            description="Projects isolate API keys, environments, traces, and alert rules."
            action={
              <Button variant="primary" size="sm" onClick={() => onNavigate('/projects')}>
                Create project
              </Button>
            }
          />
        ) : statsLoading && !stats ? (
          <div className="overflow-hidden rounded-md border border-line bg-surface">
            <SkeletonRows rows={4} columns={5} />
          </div>
        ) : !hasLiveTelemetry ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title={
              stats?.hasTelemetry
                ? `No traces in ${RANGE_LABELS[statsRange].toLowerCase()}`
                : 'No telemetry received yet'
            }
            description={
              stats?.hasTelemetry
                ? 'Expand the time range or switch to All environments to view earlier requests.'
                : 'Install @ghost-request/node, set your API key, and send a request to populate live metrics.'
            }
            action={
              <Button variant="primary" size="sm" onClick={() => onNavigate('/onboarding')}>
                Open onboarding
              </Button>
            }
            secondaryAction={
              stats?.hasTelemetry ? (
                <Button variant="secondary" size="sm" onClick={() => onChangeStatsRange('30d')}>
                  View last 30 days
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={onRetryStats}>
                  Check again
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-8">
            {/* Open hairline metric strip */}
            <section
              aria-label="Key metrics"
              className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-y-6 gap-x-8 border-b border-line pb-7"
            >
              <div>
                <p className="text-[13px] text-ink-muted">Total traces</p>
                <p className="mt-1.5 font-mono text-[26px] font-semibold tracking-tight text-ink tabular-nums leading-none">
                  {stats!.total.toLocaleString()}
                </p>
                <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                  {stats!.services.length} services · {stats!.environments.length} envs
                </p>
              </div>
              <div>
                <p className="text-[13px] text-ink-muted">Success rate</p>
                <p className="mt-1.5 font-mono text-[26px] font-semibold tracking-tight text-status-ok tabular-nums leading-none">
                  {(100 - stats!.errorRate).toFixed(2)}%
                </p>
                <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                  {stats!.successful.toLocaleString()} successful
                </p>
              </div>
              <div>
                <p className="text-[13px] text-ink-muted">Failed traces</p>
                <p
                  className={cn(
                    'mt-1.5 font-mono text-[26px] font-semibold tracking-tight tabular-nums leading-none',
                    stats!.failed > 0 ? 'text-status-err' : 'text-ink',
                  )}
                >
                  {stats!.failed.toLocaleString()}
                </p>
                <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                  {stats!.recentErrors.length} recent errors
                </p>
              </div>
              <div>
                <p className="text-[13px] text-ink-muted">Error rate</p>
                <p
                  className={cn(
                    'mt-1.5 font-mono text-[26px] font-semibold tracking-tight tabular-nums leading-none',
                    stats!.errorRate >= 5
                      ? 'text-status-err'
                      : stats!.errorRate > 0
                        ? 'text-status-warn'
                        : 'text-ink',
                  )}
                >
                  {stats!.errorRate.toFixed(2)}%
                </p>
                <p className={cn('mt-2 text-[12.5px] font-medium', healthTone)}>
                  {healthLabel}
                </p>
              </div>
              <div className="col-span-2 md:col-span-1">
                <p className="text-[13px] text-ink-muted">Average latency</p>
                <p className="mt-1.5 font-mono text-[26px] font-semibold tracking-tight text-ink tabular-nums leading-none">
                  {formatDuration(stats!.avgDuration)}
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('/analytics')}
                  className="mt-2 text-[12.5px] font-medium text-accent hover:text-accent-hover transition-colors cursor-pointer"
                >
                  View percentiles
                </button>
              </div>
            </section>

            {/* Request & error volume */}
            {chartData.length > 0 && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-[15px] font-semibold text-ink">
                    Request and error volume
                  </h2>
                  <div className="flex items-center gap-3 text-[12px] text-ink-muted font-mono tabular-nums">
                    {lastSyncedAt && (
                      <span>
                        Updated{' '}
                        <RelativeTime
                          iso={lastSyncedAt}
                          timezone={preferences.timezone}
                        />
                      </span>
                    )}
                    <span>{RANGE_LABELS[statsRange]}</span>
                  </div>
                </div>
                <div className="rounded-md border border-line bg-surface p-5">
                  <ActivityChart data={chartData} series="combined" height={220} />
                </div>
              </section>
            )}

            {/* Service health overview from real backend aggregations */}
            <ServiceHealthOverview
              services={stats?.serviceHealth ?? []}
              timezone={preferences.timezone}
              onSelectService={(serviceName) =>
                onNavigate(`/traces?serviceName=${encodeURIComponent(serviceName)}`)
              }
            />
          </div>
        )
      ) : showPreview ? (
        <div className="space-y-8">
          <section
            aria-label="Preview metrics"
            className="grid grid-cols-2 sm:grid-cols-4 gap-y-6 gap-x-8 border-b border-line pb-7"
          >
            <div>
              <p className="text-[13px] text-ink-muted">Requests (preview)</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tracking-tight text-ink tabular-nums leading-none">
                {previewTotal.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Errors (preview)</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tracking-tight text-status-err tabular-nums leading-none">
                {previewErrors.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Error rate</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tracking-tight text-ink tabular-nums leading-none">
                {previewErrorRate}%
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Average latency</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tracking-tight text-ink tabular-nums leading-none">
                {previewAvgDuration}ms
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-[15px] font-semibold text-ink">
              Request and error volume (preview)
            </h2>
            <div className="rounded-md border border-line bg-surface p-5">
              <ActivityChart data={PREVIEW_ACTIVITY_24H} series="combined" height={220} />
            </div>
          </section>
        </div>
      ) : (
        <EmptyState
          icon={<Activity className="h-5 w-5" />}
          title="Sign in to view project telemetry"
          description="Authenticate to inspect live MongoDB aggregations, or load isolated preview data."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
          secondaryAction={
            <Button variant="secondary" size="sm" onClick={onTogglePreviewData}>
              Load preview data
            </Button>
          }
        />
      )}

      {/* Lower split: Recent traces table + Attention list */}
      <section className="grid gap-10 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[15px] font-semibold text-ink">Recent traces</h2>
            <button
              type="button"
              onClick={() => onNavigate('/traces')}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:text-accent-hover transition-colors cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {isAuthenticated ? (
            (stats?.recentTraces ?? []).length === 0 ? (
              <div className="border-t border-line py-8 text-[13px] text-ink-muted">
                No traces recorded for this project and time window yet.
              </div>
            ) : (
              <div className="overflow-x-auto border-t border-b border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                      <th className="py-2.5 pr-4 font-medium">Operation</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium text-right hidden sm:table-cell">
                        Latency
                      </th>
                      <th className="py-2.5 pl-3 font-medium text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {stats!.recentTraces.map((trace) => {
                      const barPct = Math.max(
                        4,
                        Math.round((trace.duration / maxRecentDuration) * 100),
                      );
                      const isErr = trace.status === 'error' || trace.errorCount > 0;
                      return (
                        <tr
                          key={trace.id}
                          onClick={() =>
                            onNavigate(`/traces/${encodeURIComponent(trace.traceId)}`)
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onNavigate(`/traces/${encodeURIComponent(trace.traceId)}`);
                            }
                          }}
                          tabIndex={0}
                          role="link"
                          className="group cursor-pointer hover:bg-surface transition-colors"
                        >
                          <td className="py-3 pr-4 min-w-[200px] max-w-[360px]">
                            <div className="flex items-center gap-3 min-w-0">
                              {trace.httpMethod ? (
                                <MethodText
                                  method={trace.httpMethod as HttpMethod}
                                  className="w-12 shrink-0 text-[12px]"
                                />
                              ) : (
                                <span className="w-12 shrink-0 font-mono text-[12px] text-ink-muted">
                                  Trace
                                </span>
                              )}
                              <div className="min-w-0">
                                <p className="font-mono text-[13px] text-ink truncate group-hover:text-accent transition-colors">
                                  {trace.operationName}
                                </p>
                                <p className="text-[12px] text-ink-muted truncate mt-0.5">
                                  {trace.serviceName} · {trace.environment}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {trace.statusCode ? (
                              <StatusText code={trace.statusCode} />
                            ) : (
                              <span
                                className={cn(
                                  'font-mono text-[12.5px] font-medium',
                                  isErr ? 'text-status-err' : 'text-status-ok',
                                )}
                              >
                                {isErr ? 'Error' : 'OK'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 hidden sm:table-cell whitespace-nowrap">
                            <div className="flex items-center justify-end gap-3">
                              <div className="w-16 h-1.5 rounded-[2px] bg-surface-elevated overflow-hidden hidden md:block">
                                <div
                                  className={cn(
                                    'h-full rounded-[2px]',
                                    isErr
                                      ? 'bg-status-err'
                                      : trace.duration >= 500
                                        ? 'bg-status-warn'
                                        : 'bg-accent/80',
                                  )}
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                              <span className="font-mono text-[12.5px] text-ink-secondary tabular-nums w-16 text-right">
                                {formatDuration(trace.duration)}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 pl-3 text-right font-mono text-[12px] text-ink-muted tabular-nums whitespace-nowrap">
                            <RelativeTime
                              iso={trace.startedAt}
                              timezone={preferences.timezone}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : previewTraces.length === 0 ? (
            <div className="border-t border-line py-8 text-[13px] text-ink-muted">
              No preview traces available.
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-b border-line">
              <table className="w-full text-left border-collapse">
                <tbody className="divide-y divide-line">
                  {previewTraces.slice(0, 6).map((trace) => (
                    <tr
                      key={trace.id}
                      onClick={() => onNavigate(`/traces/${trace.id}`)}
                      className="cursor-pointer hover:bg-surface transition-colors"
                    >
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-3">
                          <MethodText method={trace.method} className="w-12 shrink-0 text-[12px]" />
                          <span className="font-mono text-[13px] text-ink truncate">
                            {trace.path}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <StatusText code={trace.statusCode} />
                      </td>
                      <td className="py-3 pl-3 text-right font-mono text-[12.5px] text-ink-secondary tabular-nums">
                        {formatDuration(trace.durationMs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <aside className="lg:col-span-4 space-y-8 min-w-0">
          {isAuthenticated && activeProject && (
            <LiveActivityFeed
              events={activityEvents}
              loading={activityLoading}
              error={activityError}
              connectionState={connectionState}
              timezone={preferences.timezone}
              onNavigate={onNavigate}
            />
          )}

          {isAuthenticated && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-ink">Failing traces</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('/errors')}
                  className="text-[13px] font-medium text-accent hover:text-accent-hover transition-colors cursor-pointer"
                >
                  All errors
                </button>
              </div>
              {(stats?.recentErrors ?? []).length === 0 ? (
                <div className="flex items-center gap-2.5 border-t border-line pt-4 text-[13px] text-ink-muted">
                  <CheckCircle2 className="h-4 w-4 text-status-ok shrink-0" />
                  <span>No failing traces in this window.</span>
                </div>
              ) : (
                <ul className="divide-y divide-line border-t border-b border-line">
                  {stats!.recentErrors.map((trace) => (
                    <li key={trace.id}>
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(`/traces/${encodeURIComponent(trace.traceId)}`)
                        }
                        className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-surface px-1 -mx-1 rounded-md transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-[12.5px] text-ink truncate">
                            {trace.operationName}
                          </p>
                          <p className="mt-0.5 text-[12px] text-ink-muted truncate">
                            {trace.serviceName} · {trace.errorCount} {trace.errorCount === 1 ? 'error' : 'errors'} ·{' '}
                            <RelativeTime
                              iso={trace.startedAt}
                              timezone={preferences.timezone}
                            />
                          </p>
                        </div>
                        <span className="font-mono text-[12.5px] text-status-err tabular-nums shrink-0">
                          {formatDuration(trace.duration)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">Quick links</h2>
            <div className="divide-y divide-line border-t border-b border-line">
              {[
                { label: 'Error investigation', desc: 'Triage grouped exceptions', path: '/errors' },
                { label: 'Latency analytics', desc: 'Percentiles and slow endpoints', path: '/analytics' },
                { label: 'Alert rules', desc: 'Thresholds and notification inbox', path: '/alerts' },
                { label: 'API keys & SDK', desc: 'Ingestion keys and setup snippet', path: '/api-keys' },
              ].map((item) => (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  className="group flex w-full items-center justify-between gap-3 py-3 text-left hover:text-accent transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-ink group-hover:text-accent transition-colors">
                      {item.label}
                    </p>
                    <p className="text-[12.5px] text-ink-muted">{item.desc}</p>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-ink-muted group-hover:text-accent shrink-0 transition-colors" />
                </button>
              ))}
            </div>
          </div>
        </aside>
      </section>
    </div>
  );
}
