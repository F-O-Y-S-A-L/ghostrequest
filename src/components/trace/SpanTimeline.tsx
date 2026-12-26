import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { BackendSpan } from '../../services/apiClient';
import { cn, formatDuration } from '../../utils/format';

export const EVENT_TYPE_LABEL: Record<BackendSpan['eventType'], string> = {
  'http.request': 'HTTP',
  'http.client': 'Outbound',
  'db.query': 'Database',
  'cache.op': 'Cache',
  middleware: 'Middleware',
  error: 'Error',
  custom: 'Custom',
};

function spanBarColor(span: BackendSpan, isSlow: boolean): string {
  if (span.status === 'error') return 'var(--gr-status-err)';
  if (isSlow) return 'var(--gr-status-warn)';
  if (span.eventType === 'cache.op') return 'var(--gr-status-ok)';
  if (span.eventType === 'http.request' || span.eventType === 'http.client' || span.eventType === 'db.query') {
    return 'var(--gr-accent)';
  }
  return 'var(--gr-ink-muted)';
}

interface TreeNode {
  span: BackendSpan;
  children: TreeNode[];
  isOrphan: boolean;
}

interface FlatRow {
  span: BackendSpan;
  depth: number;
  hasChildren: boolean;
  isOrphan: boolean;
  offsetPct: number;
  widthPct: number;
  isSlow: boolean;
}

interface SpanTimelineProps {
  spans: BackendSpan[];
  traceStartedAt: string;
  traceDurationMs: number;
  selectedSpanId: string | null;
  onSelectSpan: (spanId: string) => void;
  slowThresholdMs?: number;
  compact?: boolean;
}

export function SpanTimeline({
  spans,
  traceStartedAt,
  traceDurationMs,
  selectedSpanId,
  onSelectSpan,
  slowThresholdMs = 500,
  compact = false,
}: SpanTimelineProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const { rows, totalWindowMs } = useMemo(() => {
    if (spans.length === 0) {
      return { rows: [] as FlatRow[], totalWindowMs: Math.max(1, traceDurationMs) };
    }

    const bySpanId = new Map<string, BackendSpan>();
    for (const sp of spans) {
      bySpanId.set(sp.spanId, sp);
    }

    const nodeMap = new Map<string, TreeNode>();
    for (const sp of spans) {
      nodeMap.set(sp.spanId, { span: sp, children: [], isOrphan: false });
    }

    const roots: TreeNode[] = [];
    for (const sp of spans) {
      const node = nodeMap.get(sp.spanId)!;
      if (sp.parentSpanId && sp.parentSpanId !== sp.spanId) {
        const parent = nodeMap.get(sp.parentSpanId);
        if (parent) {
          parent.children.push(node);
        } else {
          node.isOrphan = true;
          roots.push(node);
        }
      } else {
        roots.push(node);
      }
    }

    const sortByStart = (a: TreeNode, b: TreeNode) =>
      new Date(a.span.startedAt).getTime() - new Date(b.span.startedAt).getTime();

    const sortTree = (nodes: TreeNode[]) => {
      nodes.sort(sortByStart);
      for (const n of nodes) sortTree(n.children);
    };
    sortTree(roots);

    const traceStartMs = new Date(traceStartedAt).getTime();
    let minStart = Number.isFinite(traceStartMs) ? traceStartMs : Infinity;
    let maxEnd = minStart + Math.max(0, traceDurationMs);

    for (const sp of spans) {
      const s = new Date(sp.startedAt).getTime();
      const e = s + Math.max(0, sp.duration);
      if (Number.isFinite(s) && s < minStart) minStart = s;
      if (Number.isFinite(e) && e > maxEnd) maxEnd = e;
    }

    const windowMs = Math.max(1, maxEnd - minStart);
    const out: FlatRow[] = [];

    const walk = (node: TreeNode, depth: number) => {
      const s = new Date(node.span.startedAt).getTime();
      const relStart = Number.isFinite(s) ? Math.max(0, s - minStart) : 0;
      const offsetPct = Math.min(99, (relStart / windowMs) * 100);
      const rawWidth = (Math.max(0, node.span.duration) / windowMs) * 100;
      const widthPct = Math.max(0.8, Math.min(100 - offsetPct, rawWidth));
      const isSlow =
        node.span.status !== 'error' &&
        node.span.parentSpanId !== null &&
        node.span.duration >= slowThresholdMs;

      out.push({
        span: node.span,
        depth,
        hasChildren: node.children.length > 0,
        isOrphan: node.isOrphan,
        offsetPct,
        widthPct,
        isSlow,
      });

      if (!collapsed.has(node.span.spanId)) {
        for (const child of node.children) {
          walk(child, depth + 1);
        }
      }
    };

    for (const root of roots) walk(root, 0);
    return { rows: out, totalWindowMs: windowMs };
  }, [spans, traceStartedAt, traceDurationMs, collapsed, slowThresholdMs]);

  const toggleCollapse = (spanId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(spanId)) next.delete(spanId);
      else next.add(spanId);
      return next;
    });
  };

  if (spans.length === 0) {
    return (
      <div className="py-10 text-center text-[13px] text-ink-muted">
        No spans match the current filter.
      </div>
    );
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="min-w-0">
      {/* Header ruler */}
      <div className="grid grid-cols-[minmax(190px,40%)_minmax(0,1fr)_84px] items-center gap-3 border-b border-line bg-surface-elevated/50 px-3 py-2 text-[12px] font-medium text-ink-muted select-none">
        <span>Operation</span>
        <div className="relative flex items-center justify-between font-mono text-[11.5px] tabular-nums">
          {ticks.map((t) => (
            <span key={t}>{formatDuration(Math.round(totalWindowMs * t))}</span>
          ))}
        </div>
        <span className="text-right">Duration</span>
      </div>

      {/* Rows */}
      <div className="divide-y divide-line">
        {rows.map((row) => {
          const isSelected = row.span.spanId === selectedSpanId;
          const isError = row.span.status === 'error';
          const isCollapsed = collapsed.has(row.span.spanId);
          const barColor = spanBarColor(row.span, row.isSlow);

          return (
            <div
              key={row.span.spanId}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSpan(row.span.spanId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSpan(row.span.spanId);
                }
              }}
              aria-selected={isSelected}
              className={cn(
                'grid grid-cols-[minmax(190px,40%)_minmax(0,1fr)_84px] items-center gap-3 px-3 transition-colors duration-100 cursor-pointer focus-visible:outline-accent focus-visible:outline-offset-[-2px]',
                compact ? 'h-9' : 'h-10',
                isSelected
                  ? 'bg-accent-subtle'
                  : 'hover:bg-surface-hover/60',
              )}
            >
              {/* Operation tree cell */}
              <div
                className="flex items-center gap-1.5 min-w-0"
                style={{ paddingLeft: `${Math.min(row.depth, 6) * 16}px` }}
              >
                {row.hasChildren ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCollapse(row.span.spanId);
                    }}
                    aria-label={isCollapsed ? 'Expand child spans' : 'Collapse child spans'}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : (
                  <span className="h-5 w-5 shrink-0" aria-hidden="true" />
                )}

                <span
                  className={cn(
                    'truncate text-[13px]',
                    isError ? 'text-status-err font-medium' : isSelected ? 'text-ink font-medium' : 'text-ink',
                  )}
                  title={row.span.operationName}
                >
                  {row.span.operationName}
                </span>

                <span className="hidden xl:inline text-[12px] text-ink-muted shrink-0">
                  {EVENT_TYPE_LABEL[row.span.eventType]}
                </span>

                {row.isOrphan && (
                  <span className="text-[11.5px] text-status-warn shrink-0" title="Parent span not present in this trace">
                    orphan
                  </span>
                )}
              </div>

              {/* Timeline bar cell */}
              <div className="relative h-full flex items-center min-w-0">
                <div className="pointer-events-none absolute inset-y-0 left-0 right-0 flex justify-between" aria-hidden="true">
                  <span className="w-px bg-line/45 h-full" />
                  <span className="w-px bg-line/45 h-full" />
                  <span className="w-px bg-line/45 h-full" />
                  <span className="w-px bg-line/45 h-full" />
                  <span className="w-px bg-line/45 h-full" />
                </div>
                <div className="relative w-full h-2.5 rounded-[2px] bg-surface-elevated/50">
                  <span
                    className="absolute top-0 bottom-0 rounded-[2px]"
                    style={{
                      left: `${row.offsetPct}%`,
                      width: `${row.widthPct}%`,
                      backgroundColor: barColor,
                      opacity: isSelected ? 1 : 0.82,
                    }}
                  />
                </div>
              </div>

              {/* Duration cell */}
              <div
                className={cn(
                  'text-right font-mono text-[12.5px] tabular-nums whitespace-nowrap shrink-0',
                  isError
                    ? 'text-status-err font-medium'
                    : row.isSlow
                      ? 'text-status-warn font-medium'
                      : 'text-ink-secondary',
                )}
              >
                {formatDuration(row.span.duration)}
              </div>
            </div>
          );
        })}
      </div>

      {/* Quiet legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line px-3 py-2.5 text-[12px] text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-accent" aria-hidden="true" />
          HTTP &amp; Database
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-status-ok" aria-hidden="true" />
          Cache
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-ink-muted" aria-hidden="true" />
          Middleware / Custom
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-status-warn" aria-hidden="true" />
          Slow (&ge; {formatDuration(slowThresholdMs)})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-status-err" aria-hidden="true" />
          Error
        </span>
      </div>
    </div>
  );
}
