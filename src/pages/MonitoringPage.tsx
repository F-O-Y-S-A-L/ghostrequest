import { useCallback, useEffect, useState } from 'react';
import { Database, Globe } from 'lucide-react';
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
  type DatabaseMonitoringResponse,
  type ExternalMonitoringResponse,
} from '../services/apiClient';
import type { HttpMethod, Project } from '../types';
import { cn, formatDuration, formatTimestamp } from '../utils/format';

interface MonitoringPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment: string;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

type MonitorTab = 'database' | 'external';
type RangeKey = '15m' | '1h' | '24h' | '7d' | '30d';

function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return formatDuration(value);
}

export function MonitoringPage({
  isAuthenticated,
  activeProject,
  activeEnvironment,
  timezone,
  onNavigate,
}: MonitoringPageProps) {
  const [tab, setTab] = useState<MonitorTab>('database');
  const [range, setRange] = useState<RangeKey>('24h');
  const [envFilter, setEnvFilter] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');

  const [dbData, setDbData] = useState<DatabaseMonitoringResponse | null>(null);
  const [extData, setExtData] = useState<ExternalMonitoringResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
  }, [activeEnvironment, activeProject?.id]);

  const loadData = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setDbData(null);
      setExtData(null);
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
      const params = {
        projectId: activeProject.id,
        environment: envFilter || undefined,
        serviceName: serviceFilter || undefined,
        from,
        limit: 25,
      };
      if (tab === 'database') {
        const res = await analyticsApi.database(params);
        setDbData(res);
      } else {
        const res = await analyticsApi.external(params);
        setExtData(res);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load monitoring data.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, activeProject, tab, range, envFilter, serviceFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Monitoring"
          description="Database operation latency, MongoDB connection pool status, and outgoing external API health."
        />
        <EmptyState
          icon={<Database className="h-5 w-5" />}
          title="Sign in to monitor dependencies"
          description="Aggregates real db.query and http.client spans ingested through @ghost-request/node."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  const services = (tab === 'database' ? dbData?.facets.services : extData?.facets.services) ?? [];
  const environments =
    (tab === 'database' ? dbData?.facets.environments : extData?.facets.environments) ?? [];

  return (
    <div className="space-y-7">
      <PageHeader
        title="Monitoring"
        description="Track database operations (db.query), MongoDB pool health, and outgoing HTTP calls (http.client)."
        actions={
          <SegmentedTabs
            ariaLabel="Monitoring time range"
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
          ariaLabel="Monitoring view"
          variant="underline"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { id: 'database', label: 'Database' },
            { id: 'external', label: 'External APIs' },
          ]}
        />

        <div className="flex items-center gap-2 pb-2">
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            aria-label="Filter by service"
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer max-w-[160px]"
          >
            <option value="">All services</option>
            {services.map((svc) => (
              <option key={svc} value={svc}>
                {svc}
              </option>
            ))}
          </select>

          <select
            value={envFilter}
            onChange={(e) => setEnvFilter(e.target.value)}
            aria-label="Filter by environment"
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="">All environments</option>
            {Array.from(new Set(['production', 'staging', 'development', ...environments])).map(
              (env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ),
            )}
          </select>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {loading && ((tab === 'database' && !dbData) || (tab === 'external' && !extData)) ? (
        <div className="grid gap-6 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-20 rounded-md border border-line bg-surface animate-pulse" />
          ))}
        </div>
      ) : tab === 'database' && dbData ? (
        <div className="space-y-9">
          {/* Summary */}
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-5 border-b border-line pb-6">
            <div>
              <p className="text-[13px] text-ink-muted">DB operations</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
                {dbData.summary.totalOperations.toLocaleString()}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                {dbData.summary.slowOperations} slow (&ge;{fmtMs(dbData.summary.slowThresholdMs)})
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Failed operations</p>
              <p
                className={cn(
                  'mt-1.5 font-mono text-[26px] font-semibold tabular-nums leading-none',
                  dbData.summary.failedOperations > 0 ? 'text-status-err' : 'text-ink',
                )}
              >
                {dbData.summary.failedOperations.toLocaleString()}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                {dbData.summary.errorRate}% error rate
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Avg query duration</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
                {fmtMs(dbData.summary.avgDuration)}
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">p95 query duration</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-status-warn leading-none">
                {fmtMs(dbData.summary.p95Duration)}
              </p>
            </div>
          </section>

          {/* Real MongoDB connection pool health */}
          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">MongoDB connection pool health</h2>
            <div className="rounded-md border border-line bg-surface p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-6 text-[13px]">
                <div>
                  <p className="text-[12px] text-ink-muted">State</p>
                  <p
                    className={cn(
                      'mt-1 font-mono font-semibold capitalize',
                      dbData.connectionPool.stateLabel === 'connected'
                        ? 'text-status-ok'
                        : 'text-status-warn',
                    )}
                  >
                    {dbData.connectionPool.stateLabel}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-ink-muted">Current</p>
                  <p className="mt-1 font-mono tabular-nums text-ink">
                    {dbData.connectionPool.current ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-ink-muted">Available</p>
                  <p className="mt-1 font-mono tabular-nums text-ink">
                    {dbData.connectionPool.available ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-ink-muted">Total created</p>
                  <p className="mt-1 font-mono tabular-nums text-ink">
                    {dbData.connectionPool.totalCreated ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[12px] text-ink-muted">Max pool size</p>
                  <p className="mt-1 font-mono tabular-nums text-ink">
                    {dbData.connectionPool.maxPoolSize ?? '—'}
                  </p>
                </div>
              </div>
              <p className="text-[12px] text-ink-muted border-t border-line pt-3">
                {dbData.connectionPool.note}
              </p>
            </div>
          </section>

          {dbData.summary.totalOperations === 0 ? (
            <EmptyState
              icon={<Database className="h-5 w-5" />}
              title="No db.query spans recorded"
              description="Wrap database queries with client.traceDbQuery(operation, fn) to track duration, slow operations, and failures."
            />
          ) : (
            <>
              <section className="space-y-3">
                <h2 className="text-[15px] font-semibold text-ink">DB operation volume &amp; errors</h2>
                <div className="rounded-md border border-line bg-surface p-5">
                  <MetricBarChart
                    points={dbData.trends.map((b) => ({
                      key: b.timestamp,
                      label: b.label,
                      value: b.requests,
                      secondaryValue: b.errors,
                      readout: `${b.requests} ops`,
                      meta: `${b.errors} failed · avg ${fmtMs(b.avgDuration)}`,
                    }))}
                    color="accent"
                    secondaryColor="err"
                    height={170}
                    ariaLabel="Database operation volume"
                  />
                </div>
              </section>

              <section className="space-y-3">
                <h2 className="text-[15px] font-semibold text-ink">Slowest DB operations</h2>
                <div className="overflow-x-auto border-t border-b border-line">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                        <th className="py-2.5 pr-4 font-medium">Operation</th>
                        <th className="py-2.5 px-3 font-medium text-right">Calls</th>
                        <th className="py-2.5 px-3 font-medium text-right">Errors</th>
                        <th className="py-2.5 px-3 font-medium text-right">Avg</th>
                        <th className="py-2.5 px-3 font-medium text-right">p95</th>
                        <th className="py-2.5 pl-3 font-medium text-right">Max</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {dbData.slowestOperations.map((op) => (
                        <tr
                          key={`${op.serviceName}-${op.operationName}`}
                          onClick={() => onNavigate(`/traces/${encodeURIComponent(op.sampleTraceId)}`)}
                          className="hover:bg-surface transition-colors cursor-pointer"
                        >
                          <td className="py-3 pr-4 max-w-[340px]">
                            <p className="font-mono text-[12.5px] text-ink truncate">{op.operationName}</p>
                            <p className="text-[12px] text-ink-muted">{op.serviceName}</p>
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink-secondary">
                            {op.count}
                          </td>
                          <td
                            className={cn(
                              'py-3 px-3 text-right font-mono text-[12.5px] tabular-nums',
                              op.errorCount > 0 ? 'text-status-err' : 'text-ink-muted',
                            )}
                          >
                            {op.errorCount}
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
                <h2 className="text-[15px] font-semibold text-ink">Recent slow or failed queries</h2>
                {dbData.recentIssues.length === 0 ? (
                  <p className="border-t border-line py-4 text-[13px] text-ink-muted">
                    No slow or failed database operations in this window.
                  </p>
                ) : (
                  <div className="overflow-x-auto border-t border-b border-line">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                          <th className="py-2.5 pr-4 font-medium">Operation</th>
                          <th className="py-2.5 px-3 font-medium">Status</th>
                          <th className="py-2.5 px-3 font-medium hidden sm:table-cell">Env</th>
                          <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                          <th className="py-2.5 pl-3 font-medium text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {dbData.recentIssues.map((item) => (
                          <tr
                            key={item.id}
                            onClick={() => onNavigate(`/traces/${encodeURIComponent(item.traceId)}`)}
                            className="hover:bg-surface transition-colors cursor-pointer"
                          >
                            <td className="py-3 pr-4 max-w-[340px]">
                              <p className="font-mono text-[12.5px] text-ink truncate">{item.operationName}</p>
                              {item.error && (
                                <p className="text-[12px] text-status-err truncate mt-0.5">
                                  {item.error.name}: {item.error.message}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono text-[12px] whitespace-nowrap">
                              <span className={item.status === 'error' ? 'text-status-err' : 'text-status-warn'}>
                                {item.status === 'error' ? 'Error' : 'Slow'}
                              </span>
                            </td>
                            <td className="py-3 px-3 font-mono text-[12px] text-ink-muted hidden sm:table-cell">
                              {item.environment}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink">
                              {fmtMs(item.duration)}
                            </td>
                            <td className="py-3 pl-3 text-right font-mono text-[12px] text-ink-muted whitespace-nowrap">
                              {formatTimestamp(item.startedAt, timezone)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      ) : tab === 'external' && extData ? (
        <div className="space-y-9">
          <section className="grid grid-cols-2 lg:grid-cols-5 gap-x-8 gap-y-5 border-b border-line pb-6">
            <div>
              <p className="text-[13px] text-ink-muted">Outgoing calls</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
                {extData.summary.totalCalls.toLocaleString()}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                {extData.summary.slowCalls} slow
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Failed calls</p>
              <p
                className={cn(
                  'mt-1.5 font-mono text-[26px] font-semibold tabular-nums leading-none',
                  extData.summary.failedCalls > 0 ? 'text-status-err' : 'text-ink',
                )}
              >
                {extData.summary.failedCalls.toLocaleString()}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted tabular-nums">
                {extData.summary.errorRate}% error rate
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Timeouts</p>
              <p
                className={cn(
                  'mt-1.5 font-mono text-[26px] font-semibold tabular-nums leading-none',
                  extData.summary.timeoutCalls > 0 ? 'text-status-warn' : 'text-ink',
                )}
              >
                {extData.summary.timeoutCalls.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">Connection errors</p>
              <p
                className={cn(
                  'mt-1.5 font-mono text-[26px] font-semibold tabular-nums leading-none',
                  extData.summary.connectionErrorCalls > 0 ? 'text-status-err' : 'text-ink',
                )}
              >
                {extData.summary.connectionErrorCalls.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-[13px] text-ink-muted">p95 latency</p>
              <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-status-warn leading-none">
                {fmtMs(extData.summary.p95Duration)}
              </p>
              <p className="mt-2 text-[12.5px] text-ink-muted font-mono tabular-nums">
                avg {fmtMs(extData.summary.avgDuration)}
              </p>
            </div>
          </section>

          {extData.summary.totalCalls === 0 ? (
            <EmptyState
              icon={<Globe className="h-5 w-5" />}
              title="No http.client spans recorded"
              description="Wrap outgoing HTTP requests with client.traceHttpCall(method, url, fn) to track destinations, latency, timeouts, and connection failures."
            />
          ) : (
            <>
              <section className="space-y-3">
                <h2 className="text-[15px] font-semibold text-ink">Outgoing call volume &amp; errors</h2>
                <div className="rounded-md border border-line bg-surface p-5">
                  <MetricBarChart
                    points={extData.trends.map((b) => ({
                      key: b.timestamp,
                      label: b.label,
                      value: b.requests,
                      secondaryValue: b.errors,
                      readout: `${b.requests} calls`,
                      meta: `${b.errors} failed · avg ${fmtMs(b.avgDuration)}`,
                    }))}
                    color="accent"
                    secondaryColor="err"
                    height={170}
                    ariaLabel="External API call volume"
                  />
                </div>
              </section>

              <section className="space-y-3">
                <h2 className="text-[15px] font-semibold text-ink">Destinations</h2>
                <div className="overflow-x-auto border-t border-b border-line">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                        <th className="py-2.5 pr-4 font-medium">Destination</th>
                        <th className="py-2.5 px-3 font-medium">Methods</th>
                        <th className="py-2.5 px-3 font-medium text-right">Calls</th>
                        <th className="py-2.5 px-3 font-medium text-right">Errors</th>
                        <th className="py-2.5 px-3 font-medium text-right">Timeouts</th>
                        <th className="py-2.5 px-3 font-medium text-right">Avg</th>
                        <th className="py-2.5 pl-3 font-medium text-right">p95</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {extData.destinations.map((d) => (
                        <tr
                          key={d.destination}
                          onClick={() => onNavigate(`/traces/${encodeURIComponent(d.sampleTraceId)}`)}
                          className="hover:bg-surface transition-colors cursor-pointer"
                        >
                          <td className="py-3 pr-4 font-mono text-[12.5px] text-ink max-w-[280px] truncate">
                            {d.destination}
                          </td>
                          <td className="py-3 px-3 font-mono text-[12px] text-ink-muted">
                            {d.methods.join(', ') || '—'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink-secondary">
                            {d.count}
                          </td>
                          <td
                            className={cn(
                              'py-3 px-3 text-right font-mono text-[12.5px] tabular-nums',
                              d.errorCount > 0 ? 'text-status-err' : 'text-ink-muted',
                            )}
                          >
                            {d.errorCount} ({d.errorRate}%)
                          </td>
                          <td
                            className={cn(
                              'py-3 px-3 text-right font-mono text-[12.5px] tabular-nums',
                              d.timeoutCount > 0 ? 'text-status-warn' : 'text-ink-muted',
                            )}
                          >
                            {d.timeoutCount}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink">
                            {fmtMs(d.avgDuration)}
                          </td>
                          <td className="py-3 pl-3 text-right font-mono text-[12.5px] tabular-nums text-status-warn">
                            {fmtMs(d.p95Duration)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="space-y-3">
                <h2 className="text-[15px] font-semibold text-ink">Recent failures &amp; slow calls</h2>
                {extData.recentFailures.length === 0 ? (
                  <p className="border-t border-line py-4 text-[13px] text-ink-muted">
                    No failed or slow outgoing HTTP calls in this window.
                  </p>
                ) : (
                  <div className="overflow-x-auto border-t border-b border-line">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                          <th className="py-2.5 pr-4 font-medium">Request</th>
                          <th className="py-2.5 px-3 font-medium">Status / Kind</th>
                          <th className="py-2.5 px-3 font-medium hidden md:table-cell">Parent span</th>
                          <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                          <th className="py-2.5 pl-3 font-medium text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {extData.recentFailures.map((item) => (
                          <tr
                            key={item.id}
                            onClick={() => onNavigate(`/traces/${encodeURIComponent(item.traceId)}`)}
                            className="hover:bg-surface transition-colors cursor-pointer"
                          >
                            <td className="py-3 pr-4 max-w-[340px]">
                              <div className="flex items-center gap-2 min-w-0">
                                {item.method && (
                                  <MethodText
                                    method={item.method as HttpMethod}
                                    className="w-12 shrink-0 text-[11.5px]"
                                  />
                                )}
                                <span className="font-mono text-[12.5px] text-ink truncate">
                                  {item.url ?? item.destination}
                                </span>
                              </div>
                              {item.error && (
                                <p className="text-[12px] text-status-err truncate mt-0.5">
                                  {item.error.name}: {item.error.message}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap font-mono text-[12px]">
                              {item.failureKind === 'timeout' ? (
                                <span className="text-status-warn">Timeout</span>
                              ) : item.failureKind === 'connection' ? (
                                <span className="text-status-err">Connection failed</span>
                              ) : item.statusCode ? (
                                <StatusText code={item.statusCode} />
                              ) : (
                                <span className="text-status-err">Error</span>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono text-[12px] text-ink-muted hidden md:table-cell">
                              {item.parentSpanId ? item.parentSpanId.slice(0, 12) : '—'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink">
                              {fmtMs(item.duration)}
                            </td>
                            <td className="py-3 pl-3 text-right font-mono text-[12px] text-ink-muted whitespace-nowrap">
                              {formatTimestamp(item.startedAt, timezone)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
