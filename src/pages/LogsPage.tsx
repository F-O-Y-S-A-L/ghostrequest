import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ScrollText,
  Search,
  X,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { CodeBlock } from '../components/ui/CodeBlock';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { SkeletonRows } from '../components/ui/Skeleton';
import {
  ApiClientError,
  logsApi,
  type BackendLogEntry,
  type StructuredLogLevel,
} from '../services/apiClient';
import type { Project } from '../types';
import { cn, formatTimestamp } from '../utils/format';

interface LogsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment: string;
  initialTraceId?: string;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

type LevelTab = 'all' | StructuredLogLevel;
type DatePreset = '15m' | '1h' | '24h' | '7d' | 'all';

const LEVEL_STYLES: Record<StructuredLogLevel, string> = {
  debug: 'text-ink-muted',
  info: 'text-accent',
  warn: 'text-status-warn',
  error: 'text-status-err',
};

export function LogsPage({
  isAuthenticated,
  activeProject,
  activeEnvironment,
  initialTraceId,
  timezone,
  onNavigate,
}: LogsPageProps) {
  const [items, setItems] = useState<BackendLogEntry[]>([]);
  const [levelCounts, setLevelCounts] = useState<Record<StructuredLogLevel, number>>({
    debug: 0,
    info: 0,
    warn: 0,
    error: 0,
  });
  const [services, setServices] = useState<string[]>([]);
  const [environments, setEnvironments] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [levelTab, setLevelTab] = useState<LevelTab>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [traceIdFilter, setTraceIdFilter] = useState(initialTraceId ?? '');
  const [requestIdFilter, setRequestIdFilter] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [envFilter, setEnvFilter] = useState('');
  const [datePreset, setDatePreset] = useState<DatePreset>('24h');

  useEffect(() => {
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
    setPage(1);
  }, [activeEnvironment, activeProject?.id]);

  useEffect(() => {
    if (initialTraceId) {
      setTraceIdFilter(initialTraceId);
      setDatePreset('all');
      setPage(1);
    }
  }, [initialTraceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadLogs = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setItems([]);
      setTotal(0);
      setTotalPages(1);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const windowMs: Record<Exclude<DatePreset, 'all'>, number> = {
        '15m': 15 * 60_000,
        '1h': 60 * 60_000,
        '24h': 24 * 60 * 60_000,
        '7d': 7 * 24 * 60 * 60_000,
      };
      const from =
        datePreset === 'all'
          ? undefined
          : new Date(Date.now() - windowMs[datePreset]).toISOString();

      const res = await logsApi.list({
        projectId: activeProject.id,
        page,
        limit: 50,
        level: levelTab === 'all' ? undefined : levelTab,
        serviceName: serviceFilter || undefined,
        environment: envFilter || undefined,
        traceId: traceIdFilter.trim() || undefined,
        requestId: requestIdFilter.trim() || undefined,
        search: searchQuery || undefined,
        from,
        sortOrder: 'desc',
      });
      setItems(res.items);
      setTotal(res.meta.total);
      setTotalPages(res.meta.totalPages);
      setLevelCounts(res.summary.levelCounts);
      setServices(res.facets.services);
      setEnvironments(res.facets.environments);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load structured logs.');
    } finally {
      setLoading(false);
    }
  }, [
    isAuthenticated,
    activeProject,
    page,
    levelTab,
    serviceFilter,
    envFilter,
    traceIdFilter,
    requestIdFilter,
    searchQuery,
    datePreset,
  ]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const hasFilters =
    searchInput !== '' ||
    traceIdFilter !== '' ||
    requestIdFilter !== '' ||
    serviceFilter !== '' ||
    envFilter !== (activeEnvironment === 'all' ? '' : activeEnvironment) ||
    datePreset !== '24h';

  const resetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setTraceIdFilter('');
    setRequestIdFilter('');
    setServiceFilter('');
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
    setDatePreset('24h');
    setLevelTab('all');
    setPage(1);
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Logs"
          description="Structured DEBUG, INFO, WARN, and ERROR logs correlated with traces and requests."
        />
        <EmptyState
          icon={<ScrollText className="h-5 w-5" />}
          title="Sign in to search structured logs"
          description="Logs are ingested via POST /api/v1/ingest/logs or the @ghost-request/node log() helper with automatic secret redaction."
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
        title="Logs"
        description="Structured application logs redacted server-side and correlated with trace and request IDs."
        actions={
          <SegmentedTabs
            ariaLabel="Filter logs by level"
            size="sm"
            value={levelTab}
            onChange={(id) => {
              setLevelTab(id);
              setPage(1);
            }}
            options={[
              { id: 'all', label: 'All' },
              { id: 'error', label: 'ERROR', count: levelCounts.error || undefined },
              { id: 'warn', label: 'WARN', count: levelCounts.warn || undefined },
              { id: 'info', label: 'INFO', count: levelCounts.info || undefined },
              { id: 'debug', label: 'DEBUG', count: levelCounts.debug || undefined },
            ]}
          />
        }
      />

      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:flex-wrap">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search log message, service, trace ID..."
            aria-label="Search logs"
            className="h-8.5 w-full rounded-md border border-line bg-surface pl-8.5 pr-3 text-[13px] text-ink placeholder:text-ink-muted hover:border-line-strong focus:border-accent focus:outline-none"
          />
        </div>

        <input
          type="text"
          value={traceIdFilter}
          onChange={(e) => {
            setTraceIdFilter(e.target.value);
            setPage(1);
          }}
          placeholder="Trace ID"
          aria-label="Filter by trace ID"
          className="h-8.5 w-[150px] rounded-md border border-line bg-surface px-2.5 font-mono text-[12px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        />

        <input
          type="text"
          value={requestIdFilter}
          onChange={(e) => {
            setRequestIdFilter(e.target.value);
            setPage(1);
          }}
          placeholder="Request ID"
          aria-label="Filter by request ID"
          className="h-8.5 w-[140px] rounded-md border border-line bg-surface px-2.5 font-mono text-[12px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        />

        <select
          value={serviceFilter}
          onChange={(e) => {
            setServiceFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by service"
          className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer max-w-[160px]"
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
          onChange={(e) => {
            setEnvFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by environment"
          className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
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

        <select
          value={datePreset}
          onChange={(e) => {
            setDatePreset(e.target.value as DatePreset);
            setPage(1);
          }}
          aria-label="Date range"
          className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
        >
          <option value="15m">Last 15m</option>
          <option value="1h">Last 1h</option>
          <option value="24h">Last 24h</option>
          <option value="7d">Last 7d</option>
          <option value="all">All time</option>
        </select>

        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            <X className="h-3.5 w-3.5" />
            <span>Reset</span>
          </Button>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadLogs()} />}

      {!activeProject ? (
        <EmptyState
          title="No project selected"
          description="Select a project to inspect structured logs."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/projects')}>
              Open Projects
            </Button>
          }
        />
      ) : loading ? (
        <div className="border-t border-b border-line">
          <SkeletonRows rows={8} columns={5} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ScrollText className="h-5 w-5" />}
          title="No logs match your filters"
          description="Send structured logs with client.log(level, message, metadata) or POST /api/v1/ingest/logs."
        />
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto border-t border-b border-line">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                  <th className="py-2.5 pr-3 font-medium">Time</th>
                  <th className="py-2.5 px-3 font-medium">Level</th>
                  <th className="py-2.5 px-3 font-medium hidden sm:table-cell">Service</th>
                  <th className="py-2.5 px-3 font-medium hidden md:table-cell">Env</th>
                  <th className="py-2.5 px-3 font-medium">Message</th>
                  <th className="py-2.5 pl-3 font-medium text-right hidden lg:table-cell">Trace</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((entry) => {
                  const expanded = expandedId === entry.id;
                  return (
                    <Fragment key={entry.id}>
                      <tr
                        onClick={() => setExpandedId(expanded ? null : entry.id)}
                        className="hover:bg-surface transition-colors cursor-pointer"
                      >
                        <td className="py-2.5 pr-3 font-mono text-[12px] text-ink-muted whitespace-nowrap tabular-nums">
                          {formatTimestamp(entry.timestamp, timezone)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={cn(
                              'font-mono text-[11.5px] font-semibold uppercase tracking-wide',
                              LEVEL_STYLES[entry.level],
                            )}
                          >
                            {entry.level}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[12px] text-ink-secondary whitespace-nowrap hidden sm:table-cell">
                          {entry.serviceName}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[12px] text-ink-muted whitespace-nowrap hidden md:table-cell">
                          {entry.environment}
                        </td>
                        <td className="py-2.5 px-3 max-w-[460px]">
                          <div className="flex items-center gap-2 min-w-0">
                            <ChevronDown
                              className={cn(
                                'h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform',
                                expanded && 'rotate-180',
                              )}
                            />
                            <span className="font-mono text-[12.5px] text-ink truncate">
                              {entry.message}
                            </span>
                          </div>
                        </td>
                        <td
                          className="py-2.5 pl-3 text-right whitespace-nowrap hidden lg:table-cell"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {entry.traceId ? (
                            <button
                              type="button"
                              onClick={() => onNavigate(`/traces/${encodeURIComponent(entry.traceId!)}`)}
                              className="font-mono text-[12px] text-accent hover:text-accent-hover cursor-pointer"
                            >
                              {entry.traceId.slice(0, 12)}
                            </button>
                          ) : (
                            <span className="font-mono text-[12px] text-ink-muted">—</span>
                          )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr key={`${entry.id}-detail`} className="bg-surface/60">
                          <td colSpan={6} className="px-4 py-4 space-y-3">
                            <p className="font-mono text-[12.5px] text-ink whitespace-pre-wrap break-words">
                              {entry.message}
                            </p>
                            <div className="flex flex-wrap gap-x-6 gap-y-2 text-[12px]">
                              <span>
                                <span className="text-ink-muted mr-1.5">Trace ID</span>
                                {entry.traceId ? (
                                  <button
                                    type="button"
                                    onClick={() => onNavigate(`/traces/${encodeURIComponent(entry.traceId!)}`)}
                                    className="font-mono text-accent hover:text-accent-hover cursor-pointer"
                                  >
                                    {entry.traceId}
                                  </button>
                                ) : (
                                  <span className="font-mono text-ink-muted">—</span>
                                )}
                              </span>
                              <span>
                                <span className="text-ink-muted mr-1.5">Span ID</span>
                                <span className="font-mono text-ink">{entry.spanId ?? '—'}</span>
                              </span>
                              <span>
                                <span className="text-ink-muted mr-1.5">Request ID</span>
                                <span className="font-mono text-ink">{entry.requestId ?? '—'}</span>
                              </span>
                              {entry.errorGroupId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onNavigate(`/errors/${encodeURIComponent(entry.errorGroupId!)}`)
                                  }
                                  className="font-mono text-status-err hover:underline cursor-pointer"
                                >
                                  View error group
                                </button>
                              )}
                            </div>
                            {entry.metadata && Object.keys(entry.metadata).length > 0 && (
                              <CodeBlock
                                language="json"
                                label="Metadata (redacted server-side)"
                                code={JSON.stringify(entry.metadata, null, 2)}
                              />
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-[12.5px] text-ink-muted">
            <span className="tabular-nums">
              {total.toLocaleString()} {total === 1 ? 'log entry' : 'log entries'}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </Button>
              <span className="font-mono tabular-nums px-1">
                {page} / {totalPages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
