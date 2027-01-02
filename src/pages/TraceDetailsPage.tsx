import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, Copy, RefreshCw, Search } from 'lucide-react';
import { EVENT_TYPE_LABEL, SpanTimeline } from '../components/trace/SpanTimeline';
import { Button } from '../components/ui/Button';
import { CodeBlock } from '../components/ui/CodeBlock';
import { EmptyState } from '../components/ui/EmptyState';
import { MethodText, StatusText } from '../components/ui/HttpText';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { SkeletonRows } from '../components/ui/Skeleton';
import { useClipboard } from '../hooks/useClipboard';
import {
  ApiClientError,
  logsApi,
  tracesApi,
  type BackendLogEntry,
  type BackendSpan,
  type BackendTrace,
} from '../services/apiClient';
import type { HttpMethod, Trace } from '../types';
import { cn, formatDuration, formatTimestamp } from '../utils/format';

interface TraceDetailsPageProps {
  isAuthenticated: boolean;
  projectId: string;
  traceId: string;
  previewTrace: Trace | null;
  timezone: 'UTC' | 'local';
  autoExpandErrors: boolean;
  onNavigate: (path: string) => void;
}

type InspectorTab = 'summary' | 'request' | 'response' | 'error' | 'metadata' | 'logs';

function previewToBackend(trace: Trace): { trace: BackendTrace; spans: BackendSpan[] } {
  const baseMs = new Date(trace.timestamp).getTime();
  const spans: BackendSpan[] = trace.spans.map((sp) => {
    const startIso = new Date(baseMs + sp.startOffsetMs).toISOString();
    const endIso = new Date(baseMs + sp.startOffsetMs + sp.durationMs).toISOString();
    const isRoot = !sp.parentId;
    const eventType: BackendSpan['eventType'] =
      sp.kind === 'http'
        ? 'http.request'
        : sp.kind === 'external'
          ? 'http.client'
          : sp.kind === 'db'
            ? 'db.query'
            : sp.kind === 'cache'
              ? 'cache.op'
              : sp.kind === 'middleware'
                ? 'middleware'
                : 'custom';
    return {
      id: sp.id,
      schemaVersion: '1.0',
      eventId: sp.id,
      projectId: trace.projectId,
      traceId: trace.id,
      spanId: sp.id,
      parentSpanId: sp.parentId,
      serviceName: trace.projectId.replace('proj_', '') + '-service',
      environment: trace.environment,
      eventType,
      operationName: sp.name,
      status: sp.status,
      startedAt: startIso,
      completedAt: endIso,
      duration: sp.durationMs,
      request: isRoot
        ? { method: trace.method, route: trace.routePattern, url: trace.path }
        : null,
      response: isRoot
        ? {
            statusCode: trace.statusCode,
            outcome:
              trace.statusCode >= 500
                ? 'server_error'
                : trace.statusCode >= 400
                  ? 'client_error'
                  : 'success',
            duration: trace.durationMs,
          }
        : null,
      error:
        sp.status === 'error' && trace.error
          ? {
              name: trace.error.name,
              message: trace.error.message,
              stackTrace: trace.error.stack.join('\n'),
            }
          : null,
      metadata: sp.attributes,
    };
  });

  return {
    trace: {
      id: trace.id,
      projectId: trace.projectId,
      traceId: trace.id,
      serviceName: trace.projectId.replace('proj_', '') + '-service',
      environment: trace.environment,
      operationName: trace.path,
      httpMethod: trace.method,
      statusCode: trace.statusCode,
      status: trace.statusCode >= 500 || Boolean(trace.error) ? 'error' : 'ok',
      startedAt: trace.timestamp,
      completedAt: new Date(baseMs + trace.durationMs).toISOString(),
      duration: trace.durationMs,
      eventCount: trace.spans.length,
      errorCount: trace.spans.filter((s) => s.status === 'error').length,
      createdAt: trace.timestamp,
    },
    spans,
  };
}

export function TraceDetailsPage({
  isAuthenticated,
  projectId,
  traceId,
  previewTrace,
  timezone,
  autoExpandErrors,
  onNavigate,
}: TraceDetailsPageProps) {
  const { copy, copiedId } = useClipboard();

  const [backendTrace, setBackendTrace] = useState<BackendTrace | null>(null);
  const [backendSpans, setBackendSpans] = useState<BackendSpan[]>([]);
  const [traceLogs, setTraceLogs] = useState<BackendLogEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);

  const [spanSearch, setSpanSearch] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('all');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('summary');

  const loadDetail = useCallback(async () => {
    if (!isAuthenticated || !projectId || !traceId) return;
    setIsLoading(true);
    setError(null);
    try {
      const [res, logsRes] = await Promise.all([
        tracesApi.detail(projectId, traceId),
        logsApi
          .list({ projectId, traceId, limit: 50, sortOrder: 'asc' })
          .catch(() => ({ items: [] as BackendLogEntry[] })),
      ]);
      setBackendTrace(res.trace);
      setBackendSpans(res.spans);
      setTraceLogs(logsRes.items);
      setSelectedSpanId((prev) => {
        if (prev && res.spans.some((s) => s.spanId === prev)) return prev;
        if (autoExpandErrors) {
          const errSpan = res.spans.find((s) => s.status === 'error' || Boolean(s.error));
          if (errSpan) {
            setInspectorTab('error');
            return errSpan.spanId;
          }
        }
        return res.spans[0]?.spanId ?? null;
      });
    } catch (err) {
      setBackendTrace(null);
      setBackendSpans([]);
      setError(err instanceof ApiClientError ? err.message : 'Unable to load trace details.');
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, projectId, traceId, autoExpandErrors]);

  useEffect(() => {
    if (isAuthenticated) {
      void loadDetail();
    } else if (previewTrace) {
      const adapted = previewToBackend(previewTrace);
      setBackendTrace(adapted.trace);
      setBackendSpans(adapted.spans);
      const errSpan = autoExpandErrors
        ? adapted.spans.find((s) => s.status === 'error')
        : undefined;
      setSelectedSpanId(errSpan?.spanId ?? adapted.spans[0]?.spanId ?? null);
      if (errSpan) setInspectorTab('error');
    } else {
      setBackendTrace(null);
      setBackendSpans([]);
    }
  }, [isAuthenticated, previewTrace, loadDetail, autoExpandErrors]);

  const filteredSpans = useMemo(() => {
    const q = spanSearch.trim().toLowerCase();
    return backendSpans.filter((sp) => {
      if (errorsOnly && sp.status !== 'error' && !sp.error) return false;
      if (eventTypeFilter !== 'all' && sp.eventType !== eventTypeFilter) return false;
      if (!q) return true;
      return (
        sp.operationName.toLowerCase().includes(q) ||
        sp.spanId.toLowerCase().includes(q) ||
        sp.serviceName.toLowerCase().includes(q)
      );
    });
  }, [backendSpans, spanSearch, errorsOnly, eventTypeFilter]);

  const selectedSpan = useMemo(
    () => backendSpans.find((s) => s.spanId === selectedSpanId) ?? null,
    [backendSpans, selectedSpanId],
  );

  if (isLoading && !backendTrace) {
    return (
      <div className="p-6 sm:p-8 max-w-5xl mx-auto w-full">
        <SkeletonRows rows={8} columns={3} />
      </div>
    );
  }

  if (error || !backendTrace) {
    return (
      <div className="p-6 sm:p-8 max-w-3xl mx-auto w-full">
        <EmptyState
          icon={<AlertCircle className="h-5 w-5" />}
          title={error ? 'Unable to load trace' : 'Trace not found'}
          description={error ?? 'This trace may have expired or belongs to another project.'}
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/traces')}>
              Back to Trace Explorer
            </Button>
          }
          secondaryAction={
            isAuthenticated ? (
              <Button variant="secondary" size="sm" onClick={() => void loadDetail()}>
                Retry
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const isErrorTrace = backendTrace.status === 'error' || backendTrace.errorCount > 0;

  return (
    <div className="flex flex-col flex-1 min-h-0 lg:h-[calc(100dvh-52px)]">
      {/* Header strip */}
      <header className="border-b border-line bg-canvas px-4 py-4 sm:px-6 shrink-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('/traces')}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Traces</span>
            </button>
            <span className="text-line-strong">/</span>
            {backendTrace.httpMethod && (
              <MethodText method={backendTrace.httpMethod as HttpMethod} />
            )}
            <h1 className="font-mono text-[15.5px] font-semibold text-ink truncate">
              {backendTrace.operationName}
            </h1>
            {backendTrace.statusCode ? (
              <StatusText code={backendTrace.statusCode} />
            ) : (
              <span
                className={cn(
                  'font-mono text-[12.5px] font-medium',
                  isErrorTrace ? 'text-status-err' : 'text-status-ok',
                )}
              >
                {isErrorTrace ? 'Error' : 'OK'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAuthenticated && (
              <Button variant="secondary" size="sm" onClick={() => void loadDetail()}>
                <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
                <span>Refresh</span>
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]">
          <span>
            <span className="text-ink-muted mr-1.5">Duration</span>
            <span className="font-mono font-medium text-ink tabular-nums">
              {formatDuration(backendTrace.duration)}
            </span>
          </span>
          <span>
            <span className="text-ink-muted mr-1.5">Spans</span>
            <span className="font-mono font-medium text-ink tabular-nums">
              {backendSpans.length}
            </span>
          </span>
          <span>
            <span className="text-ink-muted mr-1.5">Errors</span>
            <span
              className={cn(
                'font-mono font-medium tabular-nums',
                backendTrace.errorCount > 0 ? 'text-status-err' : 'text-ink',
              )}
            >
              {backendTrace.errorCount}
            </span>
          </span>
          <span className="text-ink-muted">
            {backendTrace.serviceName} · {backendTrace.environment}
          </span>
          <span className="font-mono text-[12.5px] text-ink-muted tabular-nums">
            {formatTimestamp(backendTrace.startedAt, timezone)}
          </span>
          <button
            type="button"
            onClick={() => copy(backendTrace.traceId, 'trace-id')}
            className="inline-flex items-center gap-1 font-mono text-[12.5px] text-ink-secondary hover:text-ink cursor-pointer"
          >
            <span className="truncate max-w-[180px]">{backendTrace.traceId}</span>
            {copiedId === 'trace-id' ? (
              <Check className="h-3.5 w-3.5 text-status-ok" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* Main split: timeline left, inspector right */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        <div className="flex-1 flex flex-col bg-surface min-w-0 min-h-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 shrink-0">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
              <input
                type="search"
                value={spanSearch}
                onChange={(e) => setSpanSearch(e.target.value)}
                placeholder="Filter spans..."
                aria-label="Filter spans"
                className="h-8 w-full rounded-md border border-line bg-canvas pl-8 pr-3 text-[13px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by span type"
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value)}
              className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
            >
              <option value="all">All types</option>
              {Array.from(new Set(backendSpans.map((s) => s.eventType))).map((t) => (
                <option key={t} value={t}>{EVENT_TYPE_LABEL[t]}</option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setErrorsOnly((v) => !v)}
              className={cn(
                'h-8 rounded-md border px-3 text-[12.5px] font-medium transition-colors cursor-pointer',
                errorsOnly
                  ? 'border-status-err/40 bg-status-err-bg text-status-err'
                  : 'border-line bg-canvas text-ink-secondary hover:text-ink',
              )}
            >
              Errors only
            </button>
          </div>

          <div className="flex-1 overflow-y-auto min-h-0">
            <SpanTimeline
              spans={filteredSpans}
              traceStartedAt={backendTrace.startedAt}
              traceDurationMs={backendTrace.duration}
              selectedSpanId={selectedSpanId}
              onSelectSpan={(id) => {
                setSelectedSpanId(id);
                const sp = backendSpans.find((s) => s.spanId === id);
                if (sp?.status === 'error' || sp?.error) setInspectorTab('error');
              }}
            />
          </div>
        </div>

        {/* Right full-height inspector */}
        <aside
          aria-label="Span inspector"
          className="w-full lg:w-[400px] xl:w-[440px] lg:shrink-0 border-t lg:border-t-0 lg:border-l border-line bg-canvas flex flex-col min-h-[260px] lg:min-h-0"
        >
          <div className="border-b border-line px-5 pt-3 shrink-0">
            <SegmentedTabs
              ariaLabel="Span details tabs"
              variant="underline"
              size="sm"
              value={inspectorTab}
              onChange={setInspectorTab}
              options={[
                { id: 'summary', label: 'Summary' },
                { id: 'request', label: 'Request' },
                { id: 'response', label: 'Response' },
                { id: 'error', label: 'Error', count: selectedSpan?.error ? 1 : undefined },
                { id: 'metadata', label: 'Metadata' },
                { id: 'logs', label: 'Logs', count: traceLogs.length || undefined },
              ]}
            />
          </div>

          <div className="flex-1 overflow-y-auto p-5 text-[13px]">
            {!selectedSpan ? (
              <p className="text-ink-muted">Select a span in the timeline to inspect details.</p>
            ) : inspectorTab === 'summary' ? (
              <dl className="divide-y divide-line">
                {[
                  ['Operation', selectedSpan.operationName],
                  ['Event type', EVENT_TYPE_LABEL[selectedSpan.eventType]],
                  ['Status', selectedSpan.status === 'error' ? 'Error' : 'OK'],
                  ['Duration', formatDuration(selectedSpan.duration)],
                  ['Started at', formatTimestamp(selectedSpan.startedAt, timezone)],
                  ['Completed at', formatTimestamp(selectedSpan.completedAt, timezone)],
                  ['Span ID', selectedSpan.spanId],
                  ['Parent Span ID', selectedSpan.parentSpanId ?? 'Root span'],
                  ['Service', selectedSpan.serviceName],
                  ['Environment', selectedSpan.environment],
                ].map(([label, val]) => (
                  <div key={label} className="py-2.5">
                    <dt className="text-[12px] text-ink-muted">{label}</dt>
                    <dd className="mt-0.5 font-mono text-[12.5px] text-ink break-all">
                      {val}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : inspectorTab === 'request' ? (
              selectedSpan.request ? (
                <CodeBlock
                  language="json"
                  label="Request"
                  code={JSON.stringify(selectedSpan.request, null, 2)}
                />
              ) : (
                <p className="text-ink-muted">No request context captured for this span.</p>
              )
            ) : inspectorTab === 'response' ? (
              selectedSpan.response ? (
                <CodeBlock
                  language="json"
                  label="Response"
                  code={JSON.stringify(selectedSpan.response, null, 2)}
                />
              ) : (
                <p className="text-ink-muted">No response context captured for this span.</p>
              )
            ) : inspectorTab === 'error' ? (
              selectedSpan.error ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <p className="font-mono text-[13.5px] font-semibold text-status-err">
                      {selectedSpan.error.name}
                    </p>
                    <p className="text-[13.5px] text-ink leading-relaxed">
                      {selectedSpan.error.message}
                    </p>
                  </div>
                  {selectedSpan.error.stackTrace && (
                    <CodeBlock label="Stack trace" code={selectedSpan.error.stackTrace} />
                  )}
                </div>
              ) : (
                <p className="text-ink-muted">No error recorded on this span.</p>
              )
            ) : inspectorTab === 'logs' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-ink-muted">
                    {traceLogs.length} correlated log{traceLogs.length === 1 ? '' : 's'}
                  </span>
                  {isAuthenticated && (
                    <button
                      type="button"
                      onClick={() => onNavigate(`/logs?traceId=${encodeURIComponent(backendTrace.traceId)}`)}
                      className="text-[12px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                    >
                      Open in Logs
                    </button>
                  )}
                </div>
                {traceLogs.length === 0 ? (
                  <p className="text-ink-muted">No structured logs linked to this trace ID.</p>
                ) : (
                  <ul className="divide-y divide-line border-t border-b border-line">
                    {traceLogs.map((log) => (
                      <li key={log.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11.5px]">
                          <span
                            className={cn(
                              'font-mono font-semibold uppercase',
                              log.level === 'error'
                                ? 'text-status-err'
                                : log.level === 'warn'
                                  ? 'text-status-warn'
                                  : log.level === 'info'
                                    ? 'text-accent'
                                    : 'text-ink-muted',
                            )}
                          >
                            {log.level}
                          </span>
                          <span className="font-mono text-ink-muted tabular-nums">
                            {formatTimestamp(log.timestamp, timezone)}
                          </span>
                        </div>
                        <p className="font-mono text-[12px] text-ink break-words">{log.message}</p>
                        {log.requestId && (
                          <p className="font-mono text-[11px] text-ink-muted">req: {log.requestId}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : selectedSpan.metadata && Object.keys(selectedSpan.metadata).length > 0 ? (
              <CodeBlock
                language="json"
                label="Metadata"
                code={JSON.stringify(selectedSpan.metadata, null, 2)}
              />
            ) : (
              <p className="text-ink-muted">No metadata attached to this span.</p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
