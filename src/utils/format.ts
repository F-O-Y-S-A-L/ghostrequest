export function formatDuration(ms: number): string {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${Math.round(ms)}ms`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(iso: string, timezone: 'UTC' | 'local' = 'UTC'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    ...(timezone === 'UTC' ? { timeZone: 'UTC' } : {}),
  };
  const formatted = new Intl.DateTimeFormat('en-US', options).format(date);
  return timezone === 'UTC' ? `${formatted} UTC` : formatted;
}

export function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function formatRelativeTime(iso: string | null, nowMs = Date.now()): string {
  if (!iso) return 'Never used';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export const TRACE_TIME_RANGE_WINDOW_MS: Record<
  '5m' | '15m' | '1h' | '24h' | '7d' | '30d',
  number
> = {
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '24h': 24 * 60 * 60_000,
  '7d': 7 * 24 * 60 * 60_000,
  '30d': 30 * 24 * 60 * 60_000,
};

export function resolveDateRangeBounds(
  range: '5m' | '15m' | '1h' | '24h' | '7d' | '30d' | 'custom',
  customFrom?: string,
  customTo?: string,
  nowMs = Date.now(),
): { from: string; to?: string } {
  if (range === 'custom') {
    const fromDate = customFrom ? new Date(customFrom) : null;
    const toDate = customTo ? new Date(customTo) : null;
    if (
      fromDate &&
      !Number.isNaN(fromDate.getTime()) &&
      toDate &&
      !Number.isNaN(toDate.getTime())
    ) {
      if (fromDate.getTime() <= toDate.getTime()) {
        return { from: fromDate.toISOString(), to: toDate.toISOString() };
      }
      return { from: new Date(nowMs - TRACE_TIME_RANGE_WINDOW_MS['24h']).toISOString() };
    }
    if (fromDate && !Number.isNaN(fromDate.getTime()) && !customTo) {
      return { from: fromDate.toISOString() };
    }
    return { from: new Date(nowMs - TRACE_TIME_RANGE_WINDOW_MS['24h']).toISOString() };
  }
  return { from: new Date(nowMs - TRACE_TIME_RANGE_WINDOW_MS[range]).toISOString() };
}

export function mergeActivityEvents<T extends { id: string; timestamp: string }>(
  existing: T[],
  incoming: T[],
  maxItems = 50,
): T[] {
  const byId = new Map<string, T>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    const current = byId.get(item.id);
    if (!current || new Date(item.timestamp).getTime() >= new Date(current.timestamp).getTime()) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, maxItems);
}

export function formatEnvLabel(env: string): string {
  if (env === 'production') return 'Production';
  if (env === 'staging') return 'Staging';
  if (env === 'development') return 'Development';
  return 'All environments';
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
