import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  EyeOff,
  RotateCcw,
} from 'lucide-react';
import { MetricBarChart } from '../components/charts/ActivityChart';
import { Button } from '../components/ui/Button';
import { CodeBlock } from '../components/ui/CodeBlock';
import { EmptyState } from '../components/ui/EmptyState';
import { MethodText, StatusText } from '../components/ui/HttpText';
import { useClipboard } from '../hooks/useClipboard';
import {
  ApiClientError,
  errorsApi,
  type ErrorAffectedTraceItem,
  type ErrorDetailResponse,
  type ErrorGroupStatus,
  type ErrorOccurrenceItem,
} from '../services/apiClient';
import type { HttpMethod } from '../types';
import { cn, formatDuration, formatTimestamp } from '../utils/format';

interface ErrorDetailsPageProps {
  isAuthenticated: boolean;
  projectId: string;
  errorId: string;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

export function ErrorDetailsPage({
  isAuthenticated,
  projectId,
  errorId,
  timezone,
  onNavigate,
}: ErrorDetailsPageProps) {
  const { copy, copiedId } = useClipboard();
  const [detail, setDetail] = useState<ErrorDetailResponse | null>(null);
  const [traces, setTraces] = useState<ErrorAffectedTraceItem[]>([]);
  const [occurrences, setOccurrences] = useState<ErrorOccurrenceItem[]>([]);
  const [selectedOccEventId, setSelectedOccEventId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isAuthenticated || !projectId || !errorId) return;
    setLoading(true);
    setError(null);
    try {
      const [detailRes, tracesRes, occRes] = await Promise.all([
        errorsApi.detail(projectId, errorId),
        errorsApi.traces({ projectId, errorId, page: 1, limit: 25 }),
        errorsApi.occurrences({ projectId, errorId, page: 1, limit: 20 }),
      ]);
      setDetail(detailRes);
      setTraces(tracesRes.items);
      setOccurrences(occRes.items);
      setSelectedOccEventId((prev) =>
        prev && occRes.items.some((o) => o.eventId === prev)
          ? prev
          : occRes.items[0]?.eventId ?? null,
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load error details.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, projectId, errorId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleStatusChange = async (next: ErrorGroupStatus) => {
    if (!detail) return;
    setMutating(true);
    try {
      const updated = await errorsApi.updateStatus(projectId, errorId, next);
      setDetail((prev) => (prev ? { ...prev, error: updated } : prev));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to update status.');
    } finally {
      setMutating(false);
    }
  };

  if (!isAuthenticated || !projectId) {
    return (
      <EmptyState
        title="Sign in required"
        description="Authenticate and select a project to inspect error details."
        action={
          <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
            Sign in
          </Button>
        }
      />
    );
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-7 w-72 rounded-md bg-surface-elevated animate-pulse" />
        <div className="h-24 rounded-md border border-line bg-surface animate-pulse" />
        <div className="h-48 rounded-md border border-line bg-surface animate-pulse" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => onNavigate('/errors')}>
          <ArrowLeft className="h-4 w-4" />
          Back to Errors
        </Button>
        <EmptyState
          title="Error group unavailable"
          description={error ?? 'This error group could not be found in the active project.'}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
              Retry
            </Button>
          }
        />
      </div>
    );
  }

  const group = detail.error;
  const chartPoints = detail.occurrenceHistory.map((b) => ({
    key: b.timestamp,
    label: b.label,
    value: b.count,
    readout: `${b.count.toLocaleString()} occurrence${b.count === 1 ? '' : 's'}`,
  }));

  return (
    <div className="space-y-8">
      <header className="space-y-4 border-b border-line pb-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/errors')}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Errors</span>
          </button>
          <button
            type="button"
            onClick={() => copy(group.fingerprint, 'fingerprint')}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 h-8 font-mono text-[12px] text-ink-secondary hover:bg-surface-hover hover:text-ink cursor-pointer"
          >
            <span>Fingerprint {group.fingerprint.slice(0, 12)}</span>
            {copiedId === 'fingerprint' ? (
              <Check className="h-3.5 w-3.5 text-status-ok" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-ink-muted" />
            )}
          </button>
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="font-mono font-semibold text-status-err">{group.name}</span>
              <span aria-hidden="true" className="text-ink-muted">·</span>
              <span
                className={cn(
                  'font-medium capitalize',
                  group.status === 'resolved'
                    ? 'text-status-ok'
                    : group.status === 'ignored'
                      ? 'text-ink-muted'
                      : 'text-status-err',
                )}
              >
                {group.status}
              </span>
              <span aria-hidden="true" className="text-ink-muted">·</span>
              <span
                className={cn(
                  'font-medium',
                  group.errorCategory === 'expected_http'
                    ? 'text-status-warn'
                    : group.errorCategory === 'unexpected_app'
                      ? 'text-status-err'
                      : 'text-ink-muted',
                )}
              >
                {group.errorCategory === 'expected_http'
                  ? `Expected HTTP${group.statusCode ? ` (${group.statusCode})` : ''}`
                  : group.errorCategory === 'unexpected_app'
                    ? `Unexpected app failure${group.statusCode ? ` (${group.statusCode})` : ''}`
                    : 'Unclassified'}
              </span>
              <span aria-hidden="true" className="text-ink-muted">·</span>
              <span className="font-mono text-ink-muted truncate">{group.operationName}</span>
            </div>
            <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-ink break-words leading-snug">
              {group.message}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {group.status !== 'resolved' && (
              <Button
                variant="primary"
                size="sm"
                disabled={mutating}
                onClick={() => void handleStatusChange('resolved')}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Resolve
              </Button>
            )}
            {group.status !== 'ignored' && (
              <Button
                variant="secondary"
                size="sm"
                disabled={mutating}
                onClick={() => void handleStatusChange('ignored')}
              >
                <EyeOff className="h-3.5 w-3.5" />
                Ignore
              </Button>
            )}
            {group.status !== 'open' && (
              <Button
                variant="secondary"
                size="sm"
                disabled={mutating}
                onClick={() => void handleStatusChange('open')}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reopen
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Open metrics strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-5 border-b border-line pb-6">
        <div>
          <p className="text-[13px] text-ink-muted">Occurrences</p>
          <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
            {group.occurrenceCount.toLocaleString()}
          </p>
        </div>
        <div>
          <p className="text-[13px] text-ink-muted">Affected traces</p>
          <p className="mt-1.5 font-mono text-[26px] font-semibold tabular-nums text-ink leading-none">
            {group.affectedTraceCount.toLocaleString()}
          </p>
        </div>
        <div>
          <p className="text-[13px] text-ink-muted">First seen</p>
          <p className="mt-2 font-mono text-[13px] text-ink-secondary tabular-nums">
            {formatTimestamp(group.firstSeenAt, timezone)}
          </p>
        </div>
        <div>
          <p className="text-[13px] text-ink-muted">Latest seen</p>
          <p className="mt-2 font-mono text-[13px] text-ink-secondary tabular-nums">
            {formatTimestamp(group.lastSeenAt, timezone)}
          </p>
        </div>
      </section>

      {/* Occurrence chart + impact scope */}
      <div className="grid gap-10 lg:grid-cols-3">
        <section className="lg:col-span-2 space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[15px] font-semibold text-ink">Occurrence history</h2>
            <span className="text-[12.5px] font-mono text-ink-muted tabular-nums">
              {detail.occurrenceHistory.length} hourly {detail.occurrenceHistory.length === 1 ? 'bucket' : 'buckets'} (UTC)
            </span>
          </div>
          <div className="rounded-md border border-line bg-surface p-5">
            <MetricBarChart
              points={chartPoints}
              color="err"
              height={180}
              emptyLabel="No hourly occurrence buckets recorded yet."
              ariaLabel="Hourly error occurrence history"
            />
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-[15px] font-semibold text-ink">Impact scope</h2>
          <dl className="divide-y divide-line border-t border-b border-line text-[13px]">
            <div className="py-3">
              <dt className="text-[12px] text-ink-muted">Affected services</dt>
              <dd className="mt-0.5 font-mono text-ink">
                {group.affectedServices.length > 0 ? group.affectedServices.join(', ') : '—'}
              </dd>
            </div>
            <div className="py-3">
              <dt className="text-[12px] text-ink-muted">Environments</dt>
              <dd className="mt-0.5 font-mono text-ink">
                {group.affectedEnvironments.length > 0
                  ? group.affectedEnvironments.join(', ')
                  : '—'}
              </dd>
            </div>
            <div className="py-3">
              <dt className="text-[12px] text-ink-muted">Latest trace</dt>
              <dd className="mt-0.5">
                <button
                  type="button"
                  onClick={() => onNavigate(`/traces/${encodeURIComponent(group.latestTraceId)}`)}
                  className="font-mono text-[12.5px] text-accent hover:text-accent-hover cursor-pointer break-all text-left"
                >
                  {group.latestTraceId}
                </button>
              </dd>
            </div>
            {group.reopenedAt && (
              <div className="py-3">
                <dt className="text-[12px] text-ink-muted">Last reopened</dt>
                <dd className="mt-0.5 font-mono text-[12.5px] text-status-warn">
                  {formatTimestamp(group.reopenedAt, timezone)}
                </dd>
              </div>
            )}
          </dl>
        </section>
      </div>

      {/* Stack trace */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold text-ink">Stack trace</h2>
        {group.sampleStackTrace ? (
          <CodeBlock
            label="Sample stack trace (redacted server-side)"
            language="text"
            code={group.sampleStackTrace}
          />
        ) : (
          <div className="border-t border-b border-line py-5 text-[13px] text-ink-muted">
            No stack trace was attached to the captured error spans.
          </div>
        )}
      </section>

      {/* Individual occurrences with safe request context */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-ink">Individual occurrences</h2>
          <span className="text-[12.5px] font-mono tabular-nums text-ink-muted">
            {occurrences.length} latest
          </span>
        </div>
        {occurrences.length === 0 ? (
          <p className="border-t border-line py-4 text-[13px] text-ink-muted">
            No individual occurrence records found.
          </p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-5">
            <ul className="lg:col-span-2 divide-y divide-line border-t border-b border-line max-h-[340px] overflow-y-auto">
              {occurrences.map((occ) => {
                const active = selectedOccEventId === occ.eventId;
                return (
                  <li key={occ.eventId}>
                    <button
                      type="button"
                      onClick={() => setSelectedOccEventId(occ.eventId)}
                      className={cn(
                        'w-full text-left px-3 py-2.5 transition-colors cursor-pointer',
                        active ? 'bg-surface-elevated' : 'hover:bg-surface',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="font-mono text-ink truncate">{occ.serviceName}</span>
                        <span className="font-mono text-ink-muted shrink-0">
                          {occ.environment}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11.5px] text-ink-muted tabular-nums">
                        {formatTimestamp(occ.occurredAt, timezone)}
                        {occ.response?.statusCode ? ` · HTTP ${occ.response.statusCode}` : ''}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="lg:col-span-3 space-y-3">
              {(() => {
                const occ = occurrences.find((o) => o.eventId === selectedOccEventId) ?? occurrences[0];
                if (!occ) return null;
                return (
                  <div className="rounded-md border border-line bg-surface p-4 space-y-3 text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[12px] text-ink-muted">
                        Span: <span className="text-ink">{occ.spanId ?? '—'}</span>
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onNavigate(`/logs?traceId=${encodeURIComponent(occ.traceId)}`)}
                          className="text-[12px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                        >
                          View logs
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/traces/${encodeURIComponent(occ.traceId)}`)}
                          className="text-[12px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                        >
                          Inspect trace
                        </button>
                      </div>
                    </div>
                    <dl className="grid grid-cols-2 gap-3 text-[12px] border-t border-line pt-3">
                      <div>
                        <dt className="text-ink-muted">Request</dt>
                        <dd className="mt-0.5 font-mono text-ink break-all">
                          {occ.request ? `${occ.request.method} ${occ.request.url}` : occ.operationName ?? '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">Response</dt>
                        <dd className="mt-0.5 font-mono text-ink">
                          {occ.response
                            ? `HTTP ${occ.response.statusCode} · ${formatDuration(occ.response.duration)}`
                            : occ.duration !== null
                              ? formatDuration(occ.duration)
                              : '—'}
                        </dd>
                      </div>
                    </dl>
                    {occ.metadata && Object.keys(occ.metadata).length > 0 && (
                      <CodeBlock
                        language="json"
                        label="Safe metadata (redacted)"
                        code={JSON.stringify(occ.metadata, null, 2)}
                      />
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </section>

      {/* Affected traces */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-ink">Affected traces</h2>
          <span className="text-[12.5px] font-mono tabular-nums text-ink-muted">
            {traces.length} shown
          </span>
        </div>
        {traces.length === 0 ? (
          <p className="border-t border-line py-5 text-[13px] text-ink-muted">
            No affected traces found.
          </p>
        ) : (
          <div className="overflow-x-auto border-t border-b border-line">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                  <th className="py-2.5 pr-4 font-medium">Request</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium hidden sm:table-cell">Service</th>
                  <th className="py-2.5 px-3 font-medium hidden md:table-cell">Environment</th>
                  <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                  <th className="py-2.5 pl-3 font-medium text-right hidden sm:table-cell">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {traces.map((trace) => (
                  <tr
                    key={trace.id}
                    onClick={() => onNavigate(`/traces/${encodeURIComponent(trace.traceId)}`)}
                    className="group hover:bg-surface transition-colors cursor-pointer"
                  >
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {trace.httpMethod && (
                          <MethodText method={trace.httpMethod as HttpMethod} className="w-12 shrink-0 text-[12px]" />
                        )}
                        <span className="font-mono text-[13px] text-ink truncate max-w-[340px] group-hover:text-accent transition-colors">
                          {trace.operationName}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {trace.statusCode ? (
                        <StatusText code={trace.statusCode} />
                      ) : (
                        <span className="font-mono text-[12.5px] text-status-err">Error</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-[12.5px] text-ink-secondary whitespace-nowrap hidden sm:table-cell">
                      {trace.serviceName}
                    </td>
                    <td className="py-3 px-3 font-mono text-[12px] text-ink-muted whitespace-nowrap hidden md:table-cell">
                      {trace.environment}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-[12.5px] tabular-nums text-ink whitespace-nowrap">
                      {formatDuration(trace.duration)}
                    </td>
                    <td className="py-3 pl-3 text-right font-mono text-[12px] text-ink-muted tabular-nums whitespace-nowrap hidden sm:table-cell">
                      {formatTimestamp(trace.startedAt, timezone)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
