import { useState } from 'react';
import type { ActivityBucket } from '../../types';
import { formatDuration } from '../../utils/format';

interface ActivityChartProps {
  data: ActivityBucket[];
  series: 'requests' | 'errors' | 'combined';
  height?: number;
  emptyLabel?: string;
}

export function ActivityChart({
  data,
  series,
  height = 190,
  emptyLabel = 'No telemetry buckets recorded yet.',
}: ActivityChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-md border border-line bg-surface/50 text-[13px] text-ink-muted"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const values = data.map((d) => (series === 'errors' ? d.errors : d.requests));
  const maxVal = Math.max(1, ...values);
  const midVal = Math.round(maxVal / 2);
  const activePoint = hoveredIndex !== null ? data[hoveredIndex] : null;
  const barColor = series === 'errors' ? 'var(--gr-status-err)' : 'var(--gr-accent)';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 min-h-[20px] text-[12.5px]">
        {activePoint ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ink tabular-nums">
            <span className="font-mono text-ink-secondary">{activePoint.label}</span>
            <span aria-hidden="true" className="text-ink-muted">·</span>
            {series === 'combined' ? (
              <>
                <span className="font-mono font-medium text-ink">
                  {activePoint.requests.toLocaleString()} requests
                </span>
                <span aria-hidden="true" className="text-ink-muted">·</span>
                <span className={activePoint.errors > 0 ? 'font-mono font-medium text-status-err' : 'font-mono text-ink-muted'}>
                  {activePoint.errors.toLocaleString()} errors
                </span>
              </>
            ) : (
              <span className="font-mono font-medium">
                {series === 'requests'
                  ? `${activePoint.requests.toLocaleString()} requests`
                  : `${activePoint.errors.toLocaleString()} errors`}
              </span>
            )}
            <span aria-hidden="true" className="text-ink-muted">·</span>
            <span className="font-mono text-ink-muted">
              {formatDuration(activePoint.avgDurationMs)} avg
            </span>
          </div>
        ) : (
          <span className="text-ink-muted">Hover a bar to inspect values</span>
        )}
        <div className="flex items-center gap-4 text-[12px] text-ink-muted shrink-0">
          {series === 'combined' && (
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-accent" aria-hidden="true" />
                Requests
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-status-err" aria-hidden="true" />
                Errors
              </span>
            </div>
          )}
          <span className="font-mono tabular-nums">Peak {maxVal.toLocaleString()}</span>
        </div>
      </div>

      <div className="flex items-stretch gap-3">
        <div
          className="hidden sm:flex flex-col justify-between pb-1 pt-1 text-right font-mono text-[12px] text-ink-muted tabular-nums select-none w-10 shrink-0"
          aria-hidden="true"
        >
          <span>{maxVal >= 1000 ? `${(maxVal / 1000).toFixed(1)}k` : maxVal}</span>
          <span>{midVal >= 1000 ? `${(midVal / 1000).toFixed(1)}k` : midVal}</span>
          <span>0</span>
        </div>

        <div
          className="relative flex-1 flex items-end gap-1 border-b border-line pb-px pt-1 min-w-0"
          style={{ height: height - 42 }}
          onMouseLeave={() => setHoveredIndex(null)}
          role="img"
          aria-label={
            series === 'errors'
              ? 'Error count over selected time window'
              : 'Request and error volume over selected time window'
          }
        >
          <div
            className="pointer-events-none absolute inset-x-0 top-1 border-t border-line/60"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-line/50"
            aria-hidden="true"
          />

          {data.map((bucket, idx) => {
            const val = series === 'errors' ? bucket.errors : bucket.requests;
            const pct = val > 0 ? Math.max(4, Math.round((val / maxVal) * 100)) : 2;
            const errSharePct =
              series === 'combined' && bucket.errors > 0 && bucket.requests > 0
                ? Math.min(100, Math.round((bucket.errors / bucket.requests) * 100))
                : 0;
            const isHovered = hoveredIndex === idx;

            return (
              <button
                key={`${bucket.label}-${idx}`}
                type="button"
                onMouseEnter={() => setHoveredIndex(idx)}
                onFocus={() => setHoveredIndex(idx)}
                onBlur={() => setHoveredIndex(null)}
                className="relative flex h-full flex-1 items-end justify-center focus-visible:outline-accent cursor-pointer"
                aria-label={`${bucket.label}: ${val} ${series === 'errors' ? 'errors' : 'requests'}`}
              >
                <span
                  className="relative w-full max-w-[28px] overflow-hidden rounded-t-[3px] transition-opacity duration-150"
                  style={{
                    height: `${pct}%`,
                    backgroundColor: val > 0 ? barColor : 'var(--gr-line)',
                    opacity: hoveredIndex === null ? (val > 0 ? 0.85 : 0.45) : isHovered ? 1 : 0.3,
                  }}
                >
                  {errSharePct > 0 && (
                    <span
                      className="absolute bottom-0 inset-x-0 bg-status-err"
                      style={{ height: `${errSharePct}%` }}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between sm:pl-13 text-[12px] font-mono text-ink-muted tabular-nums">
        <span>{data[0]?.label}</span>
        {data.length > 2 && <span>{data[Math.floor(data.length / 2)]?.label}</span>}
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}

export interface MetricBarPoint {
  key: string;
  label: string;
  value: number;
  secondaryValue?: number;
  isHighlight?: boolean;
  readout: string;
  meta?: string;
}

interface MetricBarChartProps {
  points: MetricBarPoint[];
  color?: 'accent' | 'err' | 'warn' | 'muted';
  secondaryColor?: 'err';
  height?: number;
  maxOverride?: number;
  emptyLabel?: string;
  formatTick?: (val: number) => string;
  hintText?: string;
  ariaLabel: string;
}

export function MetricBarChart({
  points,
  color = 'accent',
  secondaryColor,
  height = 176,
  maxOverride,
  emptyLabel = 'No buckets in this window.',
  formatTick = (v) => v.toLocaleString(),
  hintText = 'Hover a bar to inspect values',
  ariaLabel,
}: MetricBarChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-md border border-line bg-surface/50 text-[13px] text-ink-muted"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const maxVal = maxOverride ?? Math.max(1, ...points.map((p) => p.value));
  const midVal = maxVal / 2;
  const active = hoveredIdx !== null ? points[hoveredIdx] : null;

  const resolveFill = (point: MetricBarPoint) => {
    if (point.isHighlight) return 'var(--gr-status-warn)';
    if (color === 'err') return 'var(--gr-status-err)';
    if (color === 'warn') return 'var(--gr-status-warn)';
    if (color === 'muted') return 'var(--gr-ink-secondary)';
    return 'var(--gr-accent)';
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 min-h-[20px] text-[12.5px]">
        {active ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums min-w-0">
            <span className="font-mono text-ink-secondary">{active.label}</span>
            <span aria-hidden="true" className="text-ink-muted">·</span>
            <span className="font-mono font-medium text-ink">{active.readout}</span>
            {active.meta && (
              <>
                <span aria-hidden="true" className="text-ink-muted">·</span>
                <span className="font-mono text-ink-muted">{active.meta}</span>
              </>
            )}
          </div>
        ) : (
          <span className="text-ink-muted">{hintText}</span>
        )}
        <span className="font-mono text-[12px] text-ink-muted tabular-nums shrink-0">
          Peak {formatTick(maxVal)}
        </span>
      </div>

      <div className="flex items-stretch gap-3">
        <div
          className="hidden sm:flex flex-col justify-between pb-1 pt-1 text-right font-mono text-[12px] text-ink-muted tabular-nums select-none w-12 shrink-0"
          aria-hidden="true"
        >
          <span>{formatTick(maxVal)}</span>
          <span>{formatTick(midVal)}</span>
          <span>{formatTick(0)}</span>
        </div>

        <div
          className="relative flex-1 flex items-end gap-1 border-b border-line pb-px pt-1 min-w-0"
          style={{ height: height - 42 }}
          onMouseLeave={() => setHoveredIdx(null)}
          role="img"
          aria-label={ariaLabel}
        >
          <div
            className="pointer-events-none absolute inset-x-0 top-1 border-t border-line/60"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-line/50"
            aria-hidden="true"
          />

          {points.map((point, idx) => {
            const pct = point.value > 0 ? Math.max(4, Math.round((point.value / maxVal) * 100)) : 2;
            const secPct =
              secondaryColor && point.secondaryValue && point.value > 0
                ? Math.min(100, Math.round((point.secondaryValue / point.value) * 100))
                : 0;
            const isHovered = hoveredIdx === idx;

            return (
              <button
                key={point.key}
                type="button"
                onMouseEnter={() => setHoveredIdx(idx)}
                onFocus={() => setHoveredIdx(idx)}
                onBlur={() => setHoveredIdx(null)}
                className="relative flex h-full flex-1 items-end justify-center focus-visible:outline-accent cursor-pointer"
                aria-label={`${point.label}: ${point.readout}`}
              >
                <span
                  className="relative w-full max-w-[26px] overflow-hidden rounded-t-[3px] transition-opacity duration-150"
                  style={{
                    height: `${pct}%`,
                    backgroundColor: point.value > 0 ? resolveFill(point) : 'var(--gr-line)',
                    opacity: hoveredIdx === null ? (point.value > 0 ? 0.85 : 0.45) : isHovered ? 1 : 0.3,
                  }}
                >
                  {secPct > 0 && (
                    <span
                      className="absolute bottom-0 left-0 right-0 bg-status-err"
                      style={{ height: `${secPct}%` }}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between sm:pl-15 text-[12px] font-mono text-ink-muted tabular-nums">
        <span>{points[0]?.label}</span>
        {points.length > 2 && <span>{points[Math.floor(points.length / 2)]?.label}</span>}
        <span>{points[points.length - 1]?.label}</span>
      </div>
    </div>
  );
}
