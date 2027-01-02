import { useState } from 'react';
import { Activity, AlertTriangle, Bell, Terminal } from 'lucide-react';
import type { RefreshConnectionState } from '../../hooks/useDashboardRefresh';
import type { LiveActivityEvent, LiveActivityEventKind } from '../../services/apiClient';
import { cn, formatDuration } from '../../utils/format';
import { RelativeTime } from '../ui/RelativeTime';

interface LiveActivityFeedProps {
  events: LiveActivityEvent[];
  loading: boolean;
  error: string | null;
  connectionState: RefreshConnectionState;
  timezone: 'UTC' | 'local';
  onNavigate: (path: string) => void;
}

const FILTER_OPTIONS: Array<{ id: 'all' | LiveActivityEventKind; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'trace', label: 'Traces' },
  { id: 'error', label: 'Errors' },
  { id: 'log', label: 'Logs' },
  { id: 'alert', label: 'Alerts' },
];

const CONNECTION_BADGE: Record<
  RefreshConnectionState,
  { label: string; dotClass: string }
> = {
  live: { label: 'Live', dotClass: 'bg-status-ok' },
  connecting: { label: 'Connecting', dotClass: 'bg-status-warn' },
  reconnecting: { label: 'Reconnecting', dotClass: 'bg-status-warn' },
  polling: { label: 'Auto-refresh', dotClass: 'bg-accent' },
  paused: { label: 'Paused', dotClass: 'bg-ink-muted' },
  offline: { label: 'Reconnecting', dotClass: 'bg-status-err' },
  manual: { label: 'Manual', dotClass: 'bg-ink-muted' },
};

function KindIcon({ kind, status }: { kind: LiveActivityEventKind; status: LiveActivityEvent['status'] }) {
  if (kind === 'alert') {
    return (
      <Bell
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          status === 'error' ? 'text-status-err' : 'text-status-warn',
        )}
      />
    );
  }
  if (kind === 'error') {
    return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-status-err" />;
  }
  if (kind === 'log') {
    return <Terminal className="h-3.5 w-3.5 shrink-0 text-ink-muted" />;
  }
  return (
    <Activity
      className={cn(
        'h-3.5 w-3.5 shrink-0',
        status === 'error' ? 'text-status-err' : 'text-status-ok',
      )}
    />
  );
}

export function LiveActivityFeed({
  events,
  loading,
  error,
  connectionState,
  timezone,
  onNavigate,
}: LiveActivityFeedProps) {
  const [kindFilter, setKindFilter] = useState<'all' | LiveActivityEventKind>('all');
  const filtered =
    kindFilter === 'all' ? events : events.filter((item) => item.kind === kindFilter);
  const badge = CONNECTION_BADGE[connectionState];

  const handleOpenEvent = (event: LiveActivityEvent) => {
    if (event.kind === 'alert') {
      onNavigate('/alerts');
      return;
    }
    if (event.errorGroupId) {
      onNavigate(`/errors/${encodeURIComponent(event.errorGroupId)}`);
      return;
    }
    if (event.traceId) {
      onNavigate(`/traces/${encodeURIComponent(event.traceId)}`);
    }
  };

  return (
    <section aria-label="Live activity feed" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-[15px] font-semibold text-ink">Activity feed</h2>
          <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-muted">
            <span className={cn('h-1.5 w-1.5 rounded-full', badge.dotClass)} aria-hidden="true" />
            <span>{badge.label}</span>
          </span>
        </div>
        <div className="flex items-center gap-1">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setKindFilter(opt.id)}
              className={cn(
                'rounded px-1.5 py-0.5 text-[11.5px] transition-colors cursor-pointer',
                kindFilter === opt.id
                  ? 'bg-surface-elevated text-ink font-medium'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="text-[12px] text-status-err border-t border-line pt-3">{error}</p>
      )}

      {loading && events.length === 0 ? (
        <div className="border-t border-b border-line py-6 text-[13px] text-ink-muted">
          Loading recent activity…
        </div>
      ) : filtered.length === 0 ? (
        <div className="border-t border-b border-line py-6 text-[13px] text-ink-muted">
          No {kindFilter === 'all' ? 'activity' : `${kindFilter} events`} in this window yet.
        </div>
      ) : (
        <ul className="divide-y divide-line border-t border-b border-line max-h-[360px] overflow-y-auto">
          {filtered.slice(0, 25).map((event) => {
            const clickable = Boolean(event.traceId || event.errorGroupId || event.kind === 'alert');
            return (
              <li key={event.id}>
                <button
                  type="button"
                  disabled={!clickable}
                  onClick={() => handleOpenEvent(event)}
                  className={cn(
                    'flex w-full items-start gap-2.5 py-2.5 px-1 text-left transition-colors',
                    clickable ? 'hover:bg-surface cursor-pointer' : 'cursor-default',
                  )}
                >
                  <span className="mt-0.5">
                    <KindIcon kind={event.kind} status={event.status} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[12.5px] text-ink truncate">
                      {event.httpMethod ? `${event.httpMethod} ` : ''}
                      {event.title}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-ink-muted">
                      {event.serviceName && <span className="truncate">{event.serviceName}</span>}
                      {event.environment && <span>{event.environment}</span>}
                      {event.statusCode && (
                        <span
                          className={cn(
                            'font-mono tabular-nums',
                            event.statusCode >= 500
                              ? 'text-status-err'
                              : event.statusCode >= 400
                                ? 'text-status-warn'
                                : 'text-status-ok',
                          )}
                        >
                          {event.statusCode}
                        </span>
                      )}
                      {event.duration !== null && (
                        <span className="font-mono tabular-nums">
                          {formatDuration(event.duration)}
                        </span>
                      )}
                    </p>
                  </div>
                  <RelativeTime
                    iso={event.timestamp}
                    timezone={timezone}
                    className="font-mono text-[11.5px] text-ink-muted tabular-nums shrink-0 mt-0.5"
                  />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
