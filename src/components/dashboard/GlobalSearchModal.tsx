import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Search,
  Server,
  Terminal,
  X,
} from 'lucide-react';
import {
  ApiClientError,
  tracesApi,
  type GlobalSearchResponse,
} from '../../services/apiClient';
import { cn, formatDuration } from '../../utils/format';
import { RelativeTime } from '../ui/RelativeTime';

interface GlobalSearchModalProps {
  open: boolean;
  isAuthenticated: boolean;
  projectId: string;
  environment?: string;
  timezone: 'UTC' | 'local';
  onClose: () => void;
  onNavigate: (path: string) => void;
}

interface SearchRow {
  key: string;
  group: 'Traces' | 'Errors' | 'Logs' | 'Services' | 'Alerts';
  title: string;
  subtitle: string;
  meta: string;
  timestamp: string;
  tone: 'ok' | 'warn' | 'err' | 'muted';
  path: string;
}

export function GlobalSearchModal({
  open,
  isAuthenticated,
  projectId,
  environment,
  timezone,
  onClose,
  onNavigate,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GlobalSearchResponse | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    window.setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  useEffect(() => {
    if (!open || !isAuthenticated || !projectId) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }

    const trimmed = query.trim();
    if (!trimmed) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }

    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError(null);

    const timer = window.setTimeout(() => {
      void tracesApi
        .search({
          projectId,
          q: trimmed,
          environment: environment && environment !== 'all' ? environment : undefined,
          limit: 6,
        })
        .then((res) => {
          if (reqId !== reqIdRef.current) return;
          setResult(res);
          setActiveIndex(0);
        })
        .catch((err) => {
          if (reqId !== reqIdRef.current) return;
          setError(err instanceof ApiClientError ? err.message : 'Search failed.');
        })
        .finally(() => {
          if (reqId === reqIdRef.current) setLoading(false);
        });
    }, 220);

    return () => window.clearTimeout(timer);
  }, [open, isAuthenticated, projectId, environment, query]);

  const rows = useMemo<SearchRow[]>(() => {
    if (!result) return [];
    const list: SearchRow[] = [];

    for (const t of result.traces) {
      list.push({
        key: `trace:${t.id}`,
        group: 'Traces',
        title: `${t.httpMethod ? `${t.httpMethod} ` : ''}${t.operationName}`,
        subtitle: `${t.serviceName} · ${t.environment} · ${t.traceId}`,
        meta: formatDuration(t.duration),
        timestamp: t.startedAt,
        tone: t.status === 'error' || t.errorCount > 0 ? 'err' : 'ok',
        path: `/traces/${encodeURIComponent(t.traceId)}`,
      });
    }
    for (const e of result.errors) {
      list.push({
        key: `error:${e.id}`,
        group: 'Errors',
        title: e.title || `${e.name}: ${e.message}`,
        subtitle: `${e.affectedServices.join(', ') || 'Service'} · ${e.occurrenceCount} hits`,
        meta: e.status,
        timestamp: e.lastSeenAt,
        tone: 'err',
        path: `/errors/${encodeURIComponent(e.id)}`,
      });
    }
    for (const l of result.logs) {
      list.push({
        key: `log:${l.id}`,
        group: 'Logs',
        title: l.operationName,
        subtitle: l.errorMessage ? `${l.serviceName} · ${l.errorMessage}` : `${l.serviceName} · ${l.eventType}`,
        meta: formatDuration(l.duration),
        timestamp: l.startedAt,
        tone: l.status === 'error' ? 'err' : 'muted',
        path: `/traces/${encodeURIComponent(l.traceId)}`,
      });
    }
    for (const s of result.services) {
      list.push({
        key: `service:${s.serviceName}`,
        group: 'Services',
        title: s.serviceName,
        subtitle: `${s.total.toLocaleString()} traces · ${s.errorRate.toFixed(2)}% error rate`,
        meta: s.status,
        timestamp: s.lastSeenAt,
        tone: s.status === 'down' ? 'err' : s.status === 'degraded' ? 'warn' : 'ok',
        path: `/traces?serviceName=${encodeURIComponent(s.serviceName)}`,
      });
    }
    for (const a of result.alerts) {
      list.push({
        key: `alert:${a.id}`,
        group: 'Alerts',
        title: a.title,
        subtitle: a.message,
        meta: a.severity,
        timestamp: a.triggeredAt,
        tone: a.severity === 'critical' ? 'err' : 'warn',
        path: '/alerts',
      });
    }
    return list;
  }, [result]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((prev) => (rows.length > 0 ? (prev + 1) % rows.length : 0));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((prev) =>
          rows.length > 0 ? (prev - 1 + rows.length) % rows.length : 0,
        );
      } else if (event.key === 'Enter' && rows[activeIndex]) {
        event.preventDefault();
        onNavigate(rows[activeIndex].path);
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, rows, activeIndex, onClose, onNavigate]);

  if (!open) return null;

  const GroupIcon = ({ group }: { group: SearchRow['group'] }) => {
    if (group === 'Errors') return <AlertTriangle className="h-3.5 w-3.5 text-status-err shrink-0" />;
    if (group === 'Logs') return <Terminal className="h-3.5 w-3.5 text-ink-muted shrink-0" />;
    if (group === 'Services') return <Server className="h-3.5 w-3.5 text-accent shrink-0" />;
    if (group === 'Alerts') return <Bell className="h-3.5 w-3.5 text-status-warn shrink-0" />;
    return <Activity className="h-3.5 w-3.5 text-status-ok shrink-0" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[10vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Global search"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[640px] overflow-hidden rounded-lg border border-line bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search className="h-4 w-4 text-ink-muted shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search traces, trace IDs, errors, logs, services, alerts…"
            className="flex-1 bg-transparent text-[14px] text-ink placeholder:text-ink-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto">
          {!isAuthenticated ? (
            <p className="px-4 py-8 text-center text-[13px] text-ink-muted">
              Sign in to search across your project telemetry.
            </p>
          ) : !projectId ? (
            <p className="px-4 py-8 text-center text-[13px] text-ink-muted">
              Select a project to search traces, errors, logs, and services.
            </p>
          ) : !query.trim() ? (
            <p className="px-4 py-8 text-center text-[13px] text-ink-muted">
              Type an operation path, trace ID, error message, or service name.
            </p>
          ) : loading ? (
            <p className="px-4 py-8 text-center text-[13px] text-ink-muted">Searching…</p>
          ) : error ? (
            <p className="px-4 py-8 text-center text-[13px] text-status-err">{error}</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-ink-muted">
              No matches found for &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((row, idx) => (
                <li key={row.key}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onNavigate(row.path);
                      onClose();
                    }}
                    className={cn(
                      'flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer',
                      idx === activeIndex ? 'bg-surface-elevated' : 'hover:bg-surface-hover/60',
                    )}
                  >
                    <span className="mt-1">
                      <GroupIcon group={row.group} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[12.5px] text-ink truncate">
                          {row.title}
                        </span>
                        <span className="text-[11px] text-ink-muted shrink-0">
                          {row.group}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-ink-muted truncate">
                        {row.subtitle}
                      </p>
                    </div>
                    <div className="flex flex-col items-end shrink-0 gap-0.5">
                      <span
                        className={cn(
                          'font-mono text-[11.5px] tabular-nums',
                          row.tone === 'err'
                            ? 'text-status-err'
                            : row.tone === 'warn'
                              ? 'text-status-warn'
                              : row.tone === 'ok'
                                ? 'text-status-ok'
                                : 'text-ink-muted',
                        )}
                      >
                        {row.meta}
                      </span>
                      <RelativeTime
                        iso={row.timestamp}
                        timezone={timezone}
                        className="font-mono text-[11px] text-ink-muted tabular-nums"
                      />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-canvas px-4 py-2 text-[11.5px] text-ink-muted">
          <span>Use ↑ ↓ to navigate · Enter to open · Esc to close</span>
          {result && (
            <span className="font-mono tabular-nums">
              {result.totalMatches} {result.totalMatches === 1 ? 'result' : 'results'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
