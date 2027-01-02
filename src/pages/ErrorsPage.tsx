import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { SkeletonRows } from '../components/ui/Skeleton';
import {
  ApiClientError,
  errorsApi,
  type BackendErrorGroup,
  type ErrorCategory,
  type ErrorGroupStatus,
} from '../services/apiClient';
import type { Project } from '../types';
import { cn, formatTimestamp } from '../utils/format';

interface ErrorsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment: string;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

type StatusTab = 'all' | ErrorGroupStatus;
type DatePreset = '1h' | '24h' | '7d' | '30d' | 'all';

function statusStyle(status: ErrorGroupStatus): {
  label: string;
  text: string;
} {
  if (status === 'resolved') return { label: 'Resolved', text: 'text-status-ok' };
  if (status === 'ignored') return { label: 'Ignored', text: 'text-ink-muted' };
  return { label: 'Open', text: 'text-status-err' };
}

function categoryMeta(category: ErrorCategory): { label: string; text: string } {
  if (category === 'expected_http') return { label: 'Expected HTTP', text: 'text-status-warn' };
  if (category === 'unexpected_app') return { label: 'App failure', text: 'text-status-err' };
  return { label: 'Unclassified', text: 'text-ink-muted' };
}

export function ErrorsPage({
  isAuthenticated,
  activeProject,
  activeEnvironment,
  timezone,
  onNavigate,
}: ErrorsPageProps) {
  const [items, setItems] = useState<BackendErrorGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [services, setServices] = useState<string[]>([]);
  const [environments, setEnvironments] = useState<string[]>([]);

  const [statusTab, setStatusTab] = useState<StatusTab>('open');
  const [categoryFilter, setCategoryFilter] = useState<'' | ErrorCategory>('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [envFilter, setEnvFilter] = useState('');
  const [datePreset, setDatePreset] = useState<DatePreset>('7d');
  const [sortBy, setSortBy] = useState<
    'lastSeenAt' | 'firstSeenAt' | 'occurrenceCount' | 'affectedTraceCount'
  >('lastSeenAt');
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  useEffect(() => {
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
    setPage(1);
  }, [activeEnvironment, activeProject?.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadErrors = useCallback(async () => {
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
        '1h': 60 * 60_000,
        '24h': 24 * 60 * 60_000,
        '7d': 7 * 24 * 60 * 60_000,
        '30d': 30 * 24 * 60 * 60_000,
      };
      const from =
        datePreset === 'all'
          ? undefined
          : new Date(Date.now() - windowMs[datePreset]).toISOString();

      const res = await errorsApi.list({
        projectId: activeProject.id,
        page,
        limit: 20,
        status: statusTab === 'all' ? undefined : statusTab,
        category: categoryFilter || undefined,
        serviceName: serviceFilter || undefined,
        environment: envFilter || undefined,
        from,
        search: searchQuery || undefined,
        sortBy,
        sortOrder: 'desc',
      });
      setItems(res.items);
      setTotal(res.meta.total);
      setTotalPages(res.meta.totalPages);
      setServices(res.facets.services);
      setEnvironments(res.facets.environments);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load error groups.');
    } finally {
      setLoading(false);
    }
  }, [
    isAuthenticated,
    activeProject,
    page,
    statusTab,
    categoryFilter,
    serviceFilter,
    envFilter,
    datePreset,
    searchQuery,
    sortBy,
  ]);

  useEffect(() => {
    void loadErrors();
  }, [loadErrors]);

  const handleQuickStatus = async (group: BackendErrorGroup, nextStatus: ErrorGroupStatus) => {
    if (!activeProject) return;
    setMutatingId(group.id);
    try {
      await errorsApi.updateStatus(activeProject.id, group.id, nextStatus);
      await loadErrors();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update status.');
    } finally {
      setMutatingId(null);
    }
  };

  const hasFilters =
    searchInput !== '' ||
    categoryFilter !== '' ||
    serviceFilter !== '' ||
    envFilter !== (activeEnvironment === 'all' ? '' : activeEnvironment) ||
    datePreset !== '7d' ||
    sortBy !== 'lastSeenAt';

  const resetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setCategoryFilter('');
    setServiceFilter('');
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
    setDatePreset('7d');
    setSortBy('lastSeenAt');
    setPage(1);
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Errors"
          description="Grouped exceptions and runtime failures deduplicated by deterministic fingerprints."
        />
        <EmptyState
          icon={<AlertTriangle className="h-5 w-5" />}
          title="Sign in to investigate project errors"
          description="Error groups are computed strictly from real telemetry ingested into your authenticated project."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  const maxOccurrences = Math.max(1, ...items.map((g) => g.occurrenceCount));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Errors"
        description="Runtime failures grouped by normalized error type, message, stack frames, service, and operation."
        actions={
          <SegmentedTabs
            ariaLabel="Filter error groups by status"
            size="sm"
            value={statusTab}
            onChange={(id) => {
              setStatusTab(id);
              setPage(1);
            }}
            options={[
              { id: 'open', label: 'Open' },
              { id: 'resolved', label: 'Resolved' },
              { id: 'ignored', label: 'Ignored' },
              { id: 'all', label: 'All' },
            ]}
          />
        }
      />

      {/* Filter toolbar (unboxed) */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search error name, message, operation, or fingerprint..."
            aria-label="Search errors"
            className="h-8.5 w-full rounded-md border border-line bg-surface pl-8.5 pr-3 text-[13px] text-ink placeholder:text-ink-muted hover:border-line-strong focus:border-accent focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as '' | ErrorCategory);
              setPage(1);
            }}
            aria-label="Filter by error category"
            className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="">All types</option>
            <option value="unexpected_app">Unexpected app failure</option>
            <option value="expected_http">Expected HTTP (4xx)</option>
          </select>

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
            <option value="1h">Last 1h</option>
            <option value="24h">Last 24h</option>
            <option value="7d">Last 7d</option>
            <option value="30d">Last 30d</option>
            <option value="all">All time</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as typeof sortBy);
              setPage(1);
            }}
            aria-label="Sort errors"
            className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="lastSeenAt">Sort: Latest</option>
            <option value="occurrenceCount">Sort: Events</option>
            <option value="affectedTraceCount">Sort: Traces</option>
            <option value="firstSeenAt">Sort: First seen</option>
          </select>

          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <X className="h-3.5 w-3.5" />
              <span>Reset</span>
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadErrors()} />}

      {!activeProject ? (
        <EmptyState
          title="No project selected"
          description="Create or select a project to inspect grouped errors."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/projects')}>
              Open Projects
            </Button>
          }
        />
      ) : loading ? (
        <div className="border-t border-b border-line">
          <SkeletonRows rows={6} columns={5} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-5 w-5 text-status-ok" />}
          title="No matching error groups"
          description={
            statusTab === 'open'
              ? 'No open error groups match your active filters. Failing spans ingested through your SDK are grouped automatically.'
              : 'No error groups match the selected status and filter criteria.'
          }
          action={
            statusTab !== 'all' ? (
              <Button variant="secondary" size="sm" onClick={() => setStatusTab('all')}>
                View all statuses
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto border-t border-b border-line">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                  <th className="py-2.5 pr-4 font-medium">Error group</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium text-right">Events</th>
                  <th className="py-2.5 px-3 font-medium text-right hidden sm:table-cell">Traces</th>
                  <th className="py-2.5 px-3 font-medium hidden lg:table-cell">Services</th>
                  <th className="py-2.5 px-3 font-medium hidden md:table-cell">Last seen</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((group) => {
                  const st = statusStyle(group.status);
                  const busy = mutatingId === group.id;
                  const sharePct = Math.max(
                    5,
                    Math.round((group.occurrenceCount / maxOccurrences) * 100),
                  );
                  return (
                    <tr
                      key={group.id}
                      onClick={() => onNavigate(`/errors/${encodeURIComponent(group.id)}`)}
                      tabIndex={0}
                      role="link"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onNavigate(`/errors/${encodeURIComponent(group.id)}`);
                        }
                      }}
                      className="group hover:bg-surface transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 pr-4 max-w-[420px] min-w-[240px]">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <span className="font-mono text-[13px] font-semibold text-status-err shrink-0">
                            {group.name}
                          </span>
                          <span className="text-[12px] font-mono text-ink-muted truncate">
                            {group.operationName}
                          </span>
                        </div>
                        <p className="mt-1 text-[13px] text-ink group-hover:text-accent transition-colors truncate">
                          {group.normalizedMessage}
                        </p>
                        <p className="mt-1 font-mono text-[12px] text-ink-muted">
                          {group.fingerprint.slice(0, 12)}
                          {' · '}
                          <span className={categoryMeta(group.errorCategory).text}>
                            {categoryMeta(group.errorCategory).label}
                            {group.statusCode ? ` (${group.statusCode})` : ''}
                          </span>
                          {group.reopenedAt ? ' · reopened' : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span className={cn('text-[12.5px] font-medium', st.text)}>
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2.5">
                          <div className="w-12 h-1.5 rounded-[2px] bg-surface-elevated overflow-hidden hidden xl:block">
                            <div
                              className="h-full rounded-[2px] bg-status-err/80"
                              style={{ width: `${sharePct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[13px] tabular-nums text-ink">
                            {group.occurrenceCount.toLocaleString()}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-[13px] tabular-nums text-ink-secondary whitespace-nowrap hidden sm:table-cell">
                        {group.affectedTraceCount.toLocaleString()}
                      </td>
                      <td className="py-3.5 px-3 text-[12.5px] text-ink-secondary max-w-[160px] truncate hidden lg:table-cell">
                        {group.affectedServices.join(', ') || '—'}
                      </td>
                      <td className="py-3.5 px-3 font-mono text-[12px] text-ink-muted whitespace-nowrap tabular-nums hidden md:table-cell">
                        {formatTimestamp(group.lastSeenAt, timezone)}
                      </td>
                      <td
                        className="py-3.5 pl-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-0.5">
                          {group.status !== 'resolved' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              title="Mark resolved"
                              aria-label="Mark resolved"
                              onClick={() => void handleQuickStatus(group, 'resolved')}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-ink-muted hover:text-status-ok" />
                            </Button>
                          )}
                          {group.status !== 'ignored' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              title="Ignore group"
                              aria-label="Ignore group"
                              onClick={() => void handleQuickStatus(group, 'ignored')}
                            >
                              <EyeOff className="h-3.5 w-3.5 text-ink-muted hover:text-ink" />
                            </Button>
                          )}
                          {group.status !== 'open' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              title="Reopen group"
                              aria-label="Reopen group"
                              onClick={() => void handleQuickStatus(group, 'open')}
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-ink-muted hover:text-accent" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-[12.5px] text-ink-muted">
            <span className="tabular-nums">
              {total} {total === 1 ? 'error group' : 'error groups'}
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
