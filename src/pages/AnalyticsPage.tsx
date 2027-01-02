import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Clock } from 'lucide-react';
import { MetricBarChart } from '../components/charts/ActivityChart';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { MethodText, StatusText } from '../components/ui/HttpText';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import {
  ApiClientError,
  analyticsApi,
  errorsApi,
  type AnalyticsOverviewResponse,
  type BackendErrorGroup,
  type SlowItemsResponse,
} from '../services/apiClient';
import type { HttpMethod, Project } from '../types';
import { cn, formatDuration, formatTimestamp } from '../utils/format';

interface AnalyticsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment: string;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

type RangeKey = '15m' | '1h' | '24h' | '7d' | '30d';
type AnalyticsTab = 'overview' | 'slow';

function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return formatDuration(value);
}

export function AnalyticsPage({
  isAuthenticated,
  activeProject,
  activeEnvironment,
  timezone,
  onNavigate,
}: AnalyticsPageProps) {
  const [range, setRange] = useState<RangeKey>('7d');
  const [envFilter, setEnvFilter] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [tab, setTab] = useState<AnalyticsTab>('overview');

  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [slowItems, setSlowItems] = useState<SlowItemsResponse | null>(null);
  const [recentErrors, setRecentErrors] = useState<BackendErrorGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
  }, [activeEnvironment, activeProject?.id]);

  const loadData = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setOverview(null);
      setSlowItems(null);
      setRecentErrors([]);
      return;
    }

    const windowMs: Record<RangeKey, number> = {
      '15m': 15 * 60_000,
      '1h': 60 * 60_000,
      '24h': 24 * 60 * 60_000,
      '7d': 7 * 24 * 60 * 60_000,
      '30d': 30 * 24 * 60 * 60_000,
    };
    const from = new Date(Date.now() - windowMs[range]).toISOString();

    setLoading(true);
    setError(null);
    try {
      const [ov, slow, errs] = await Promise.all([
        analyticsApi.overview({
          projectId: activeProject.id,
          environment: envFilter || undefined,
          serviceName: serviceFilter || undefined,
          from,
        }),
        analyticsApi.slow({
          projectId: activeProject.id,
          environment: envFilter || undefined,
          serviceName: serviceFilter || undefined,
          from,
          limit: 25,
        }),
        errorsApi.list({
          projectId: activeProject.id,
          status: 'open',
          environment: envFilter || undefined,
          serviceName: serviceFilter || undefined,
          from,
          limit: 5,
          sortBy: 'lastSeenAt',
          sortOrder: 'desc',
        }),
      ]);
      setOverview(ov);
      setSlowItems(slow);
      setRecentErrors(errs.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, activeProject, range, envFilter, serviceFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Analytics"
          description="Latency percentiles, throughput trends, slow operations, and environment comparisons."
        />
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="Sign in to view performance analytics"
          description="Percentiles and trends are aggregated live in MongoDB from your project telemetry."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  const maxPercentile = Math.max(
    1,
    overview?.percentiles.p99 ?? 0,
    overview?.percentiles.p95 ?? 0,
    overview?.percentiles.p90 ?? 0,
    overview?.percentiles.p75 ?? 0,
    overview?.percentiles.p50 ?? 0,
  );

  const volumePoints = (overview?.trends ?? []).map((b) => ({
    key: b.timestamp,
    label: b.label,
    value: b.requests,
    secondaryValue: b.errors,
    readout: `${b.requests.toLocaleString()} requests`,
    meta: `${b.errors} errors (${b.errorRate}%)`,
  }));

  const p95Points = (overview?.trends ?? []).map((b) => ({
    key: b.timestamp,
    label: b.label,
    value: b.p95Duration ?? 0,
    isHighlight: (b.p95Duration ?? 0) >= (overview?.slowThresholdMs ?? Infinity),
    readout: `p95 ${fmtMs(b.p95Duration)}`,
    meta: `avg ${fmtMs(b.avgDuration)}`,
  }));

  return (
    <div className="space-y-7">
      <PageHeader
        title="Analytics"
        description="Request throughput, latency percentiles, slow operations, and environment comparisons."
        actions={
          <SegmentedTabs
            ariaLabel="Analytics time range"
            size="sm"
            value={range}
            onChange={setRange}
            options={[
              { id: '15m', label: '15m' },
              { id: '1h', label: '1h' },
              { id: '24h', label: '24h' },
              { id: '7d', label: '7d' },
              { id: '30d', label: '30d' },
            ]}
          />
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line">
        <SegmentedTabs
          ariaLabel="Analytics view"
          variant="underline"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { id: 'overview', label: 'Performance overview' },
            {
              id: 'slow',
              label: 'Slow traces & spans',
              count: overview?.slowTraceCount,
            },
          ]}
        />

        <div className="flex items-center gap-2 pb-2">
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            aria-label="Filter by service"
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer max-w-[160px]"
          >
            <option value="">All services</option>
            {(overview?.services ?? []).map((svc) => (
              <option key={svc} value={svc}>
                {svc}
              </option>
            ))}
          </select>

          <select
            value={envFilter}
            onChange={(e) => setEnvFilter(e.target.value)}
            aria-label="Filter by environment"
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="">All environments</option>
            {Array.from(
              new Set([
                'production',
                'staging',
                'development',
                ...(overview?.environments ?? []),
              ]),
            ).map((env) => (
              <option key={env} value={env}>
                {env}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading && !overview ? (
        <div className="grid gap-6 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-20 rounded-md border border-line bg-surface animate-pulse" />
          ))}
        </div>
      ) : !overview || overview.totalRequests === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="No telemetry in this window"
          description="Send requests via @ghost-request/node or widen the date range to compute latency percentiles and trends."
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/onboarding')}>
              View setup guide
            </Button>
          }
        />
      ) : tab === 'overview' ? (
        <div className="space-y-10">
          {/* Open summary strip */}
          <section className="grid grid-cols-2 lg:grid-cols-5 gap-x-8 gap-y-5 border-b border-line pb-7">
            <div>
              <p className="text-[13px] text-ink-muted">Total requests</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
                {overview.totalRequests.toLocaleString()}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                {overview.successRate}% successful
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Throughput</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
                {overview.throughputRpm}
                <span className="ml-1 text-[13px] font-normal text-ink-muted">rpm</span>
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted font-mono">
                {overview.bucketGranularity} buckets
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Error rate</p>
              <p
                className={cn(
                  'mt-1.5 font-mono text-[26px] font-semibold tabular-nums leading-none',
                  overview.errorRate > 5 ? 'text-status-err' : 'text-ink',
                )}
              >
                {overview.errorRate}%
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                {overview.failedRequests.toLocaleString()} failed
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Average latency</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
                {fmtMs(overview.avgDuration)}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted font-mono tabular-nums">
                p95 {fmtMs(overview.percentiles.p95)}
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Slow threshold</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-status-warn leading-none">
                {fmtMs(overview.slowThresholdMs)}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                {overview.slowTraceCount} traces · {overview.slowSpanCount} spans
              </p>
            </div>
          </section>

          {/* Latency percentiles */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-ink">Latency percentiles</h2>
              <span className="text-[12.5px] text-ink-muted font-mono">
                {overview.percentileMethod}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-6">
              {(
                [
                  ['p50', overview.percentiles.p50],
                  ['p75', overview.percentiles.p75],
                  ['p90', overview.percentiles.p90],
                  ['p95', overview.percentiles.p95],
                  ['p99', overview.percentiles.p99],
                ] as Array<[string, number | null]>
              ).map(([label, val]) => {
                const barPct =
                  val && Number.isFinite(val) ? Math.max(4, Math.round((val / maxPercentile) * 100)) : 0;
                const isSlow = (val ?? 0) >= overview.slowThresholdMs;
                return (
                  <div key={label} className="space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-[12.5px] text-ink-muted">{label}</span>
                      <span
                        className={cn(
                          'font-mono text-[15px] font-semibold tabular-nums',
                          isSlow ? 'text-status-warn' : 'text-ink',
                        )}
                      >
                        {fmtMs(val)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-[2px] bg-surface-elevated overflow-hidden">
                      <div
                        className={cn('h-full rounded-[2px]', isSlow ? 'bg-status-warn' : 'bg-accent')}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Trend charts */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-ink">Request throughput &amp; errors</h2>
                <span className="text-[12px] text-ink-muted">Errors shown in red</span>
              </div>
              <div className="rounded-md border border-line bg-surface p-5">
                <MetricBarChart
                  points={volumePoints}
                  color="accent"
                  secondaryColor="err"
                  height={190}
                  ariaLabel="Request throughput and error trend"
                />
              </div>
            </section>

            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-ink">p95 latency trend</h2>
                <span className="text-[12px] text-ink-muted">Amber at or above threshold</span>
              </div>
              <div className="rounded-md border border-line bg-surface p-5">
                <MetricBarChart
                  points={p95Points}
                  color="muted"
                  height={190}
                  formatTick={(v) => fmtMs(Math.round(v))}
                  ariaLabel="p95 latency trend"
                />
              </div>
            </section>
          </div>

          {/* Slowest operations & open errors */}
          <div className="grid gap-10 lg:grid-cols-3">
            <section className="lg:col-span-2 space-y-3">
              <h2 className="text-[15px] font-semibold text-ink">Slowest operations</h2>
              <div className="overflow-x-auto border-t border-b border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                      <th className="py-2.5 pr-4 font-medium">Operation</th>
                      <th className="py-2.5 px-3 font-medium text-right">Requests</th>
                      <th className="py-2.5 px-3 font-medium text-right">Avg</th>
                      <th className="py-2.5 px-3 font-medium text-right">p95</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Max</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {overview.slowestOperations.map((op) => (
                      <tr
                        key={`${op.serviceName}-${op.operationName}`}
                        onClick={() =>
                          onNavigate(`/traces/${encodeURIComponent(op.sampleTraceId)}`)
                        }
                        className="group hover:bg-surface transition-colors cursor-pointer"
                      >
                        <td className="py-3 pr-4 max-w-[300px]">
                          <p className="font-mono text-[13px] text-ink truncate group-hover:text-accent transition-colors">
                            {op.operationName}
                          </p>
                          <p className="text-[12px] text-ink-muted truncate mt-0.5">
                            {op.serviceName}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink-secondary">
                          {op.count}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink">
                          {fmtMs(op.avgDuration)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-status-warn">
                          {fmtMs(op.p95Duration)}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono text-[12.5px] tabular-nums text-ink-muted">
                          {fmtMs(op.maxDuration)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-ink">Open error groups</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('/errors')}
                  className="text-[13px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                >
                  View all
                </button>
              </div>
              {recentErrors.length === 0 ? (
                <p className="border-t border-line py-5 text-[13px] text-ink-muted">
                  No open error groups in range.
                </p>
              ) : (
                <ul className="divide-y divide-line border-t border-b border-line">
                  {recentErrors.map((g) => (
                    <li key={g.id}>
                      <button
                        type="button"
                        onClick={() => onNavigate(`/errors/${encodeURIComponent(g.id)}`)}
                        className="w-full text-left py-3 hover:bg-surface px-1 -mx-1 rounded-md transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[12.5px] font-semibold text-status-err truncate">
                            {g.name}
                          </span>
                          <span className="font-mono text-[12px] tabular-nums text-ink-muted shrink-0">
                            {g.occurrenceCount}×
                          </span>
                        </div>
                        <p className="mt-0.5 text-[12.5px] text-ink-secondary truncate">
                          {g.normalizedMessage}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Environment & Service breakdowns */}
          <div className="grid gap-10 lg:grid-cols-2">
            <section className="space-y-3">
              <h2 className="text-[15px] font-semibold text-ink">Environment comparison</h2>
              <div className="overflow-x-auto border-t border-b border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                      <th className="py-2.5 pr-4 font-medium">Environment</th>
                      <th className="py-2.5 px-3 font-medium text-right">Requests</th>
                      <th className="py-2.5 px-3 font-medium text-right">Error rate</th>
                      <th className="py-2.5 px-3 font-medium text-right">Avg</th>
                      <th className="py-2.5 pl-3 font-medium text-right">p95</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {overview.environmentComparison.map((e) => (
                      <tr key={e.environment}>
                        <td className="py-3 pr-4 font-mono text-[12.5px] text-ink">
                          {e.environment}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink-secondary">
                          {e.total}
                        </td>
                        <td
                          className={cn(
                            'py-3 px-3 text-right font-mono text-[12.5px] tabular-nums',
                            e.errorRate > 5 ? 'text-status-err' : 'text-ink-secondary',
                          )}
                        >
                          {e.errorRate}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink">
                          {fmtMs(e.avgDuration)}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono text-[12.5px] tabular-nums text-status-warn">
                          {fmtMs(e.p95Duration)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-[15px] font-semibold text-ink">Services by latency</h2>
              <div className="overflow-x-auto border-t border-b border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                      <th className="py-2.5 pr-4 font-medium">Service</th>
                      <th className="py-2.5 px-3 font-medium text-right">Requests</th>
                      <th className="py-2.5 px-3 font-medium text-right">Error rate</th>
                      <th className="py-2.5 px-3 font-medium text-right">Avg</th>
                      <th className="py-2.5 pl-3 font-medium text-right">p95</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {overview.slowestServices.map((s) => (
                      <tr key={s.serviceName}>
                        <td className="py-3 pr-4 font-mono text-[12.5px] text-ink">
                          {s.serviceName}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink-secondary">
                          {s.count}
                        </td>
                        <td
                          className={cn(
                            'py-3 px-3 text-right font-mono text-[12.5px] tabular-nums',
                            s.errorRate > 5 ? 'text-status-err' : 'text-ink-secondary',
                          )}
                        >
                          {s.errorRate}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink">
                          {fmtMs(s.avgDuration)}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono text-[12.5px] tabular-nums text-status-warn">
                          {fmtMs(s.p95Duration)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4 text-[13px]">
            <span className="flex items-center gap-2 text-ink-secondary">
              <Clock className="h-4 w-4 text-status-warn shrink-0" />
              Active slow threshold:{' '}
              <span className="font-mono font-semibold text-ink">
                {fmtMs(slowItems?.thresholdMs ?? overview.slowThresholdMs)}
              </span>{' '}
              ({slowItems?.thresholdSource ?? overview.thresholdSource})
            </span>
            <button
              type="button"
              onClick={() => onNavigate('/settings')}
              className="text-[13px] font-medium text-accent hover:text-accent-hover cursor-pointer"
            >
              Configure in Settings
            </button>
          </div>

          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">Slow traces</h2>
            {!slowItems || slowItems.slowTraces.length === 0 ? (
              <p className="border-t border-line py-5 text-[13px] text-ink-muted">
                No traces exceeded the slow threshold in this time window.
              </p>
            ) : (
              <div className="overflow-x-auto border-t border-b border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                      <th className="py-2.5 pr-4 font-medium">Operation</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium">Service</th>
                      <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Started</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {slowItems.slowTraces.map((tr) => (
                      <tr
                        key={tr.id}
                        onClick={() => onNavigate(`/traces/${encodeURIComponent(tr.traceId)}`)}
                        className="group hover:bg-surface transition-colors cursor-pointer"
                      >
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-2.5">
                            {tr.httpMethod && (
                              <MethodText method={tr.httpMethod as HttpMethod} className="w-12 shrink-0 text-[12px]" />
                            )}
                            <span className="font-mono text-[13px] text-ink truncate max-w-[340px] group-hover:text-accent transition-colors">
                              {tr.operationName}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          {tr.statusCode ? (
                            <StatusText code={tr.statusCode} />
                          ) : (
                            <span className="font-mono text-[12.5px] text-ink-muted">{tr.status}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-[12.5px] text-ink-secondary">
                          {tr.serviceName}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-status-warn">
                          {fmtMs(tr.duration)}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono text-[12px] text-ink-muted whitespace-nowrap">
                          {formatTimestamp(tr.startedAt, timezone)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">Slow spans</h2>
            {!slowItems || slowItems.slowSpans.length === 0 ? (
              <p className="border-t border-line py-5 text-[13px] text-ink-muted">
                No individual spans exceeded the slow threshold in this time window.
              </p>
            ) : (
              <div className="overflow-x-auto border-t border-b border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                      <th className="py-2.5 pr-4 font-medium">Span operation</th>
                      <th className="py-2.5 px-3 font-medium">Type</th>
                      <th className="py-2.5 px-3 font-medium">Service</th>
                      <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Started</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {slowItems.slowSpans.map((sp) => (
                      <tr
                        key={sp.id}
                        onClick={() => onNavigate(`/traces/${encodeURIComponent(sp.traceId)}`)}
                        className="group hover:bg-surface transition-colors cursor-pointer"
                      >
                        <td className="py-3 pr-4 font-mono text-[13px] text-ink truncate max-w-[340px] group-hover:text-accent transition-colors">
                          {sp.operationName}
                        </td>
                        <td className="py-3 px-3 font-mono text-[12px] text-ink-muted">
                          {sp.eventType}
                        </td>
                        <td className="py-3 px-3 text-[12.5px] text-ink-secondary">
                          {sp.serviceName}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-status-warn">
                          {fmtMs(sp.duration)}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono text-[12px] text-ink-muted whitespace-nowrap">
                          {formatTimestamp(sp.startedAt, timezone)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
