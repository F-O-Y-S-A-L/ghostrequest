import { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import type { TraceTimeRange } from '../../types';
import { cn } from '../../utils/format';

interface DateRangePickerProps {
  value: TraceTimeRange;
  customFrom: string;
  customTo: string;
  onChange: (range: TraceTimeRange, nextCustomFrom?: string, nextCustomTo?: string) => void;
}

const PRESETS: Array<{ id: Exclude<TraceTimeRange, 'custom'>; label: string }> = [
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
];

function toDatetimeLocalValue(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function DateRangePicker({
  value,
  customFrom,
  customTo,
  onChange,
}: DateRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(() =>
    toDatetimeLocalValue(customFrom || new Date(Date.now() - 24 * 60 * 60_000).toISOString()),
  );
  const [draftTo, setDraftTo] = useState(() =>
    toDatetimeLocalValue(customTo || new Date().toISOString()),
  );
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleApplyCustom = () => {
    const start = new Date(draftFrom);
    const end = new Date(draftTo);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setError('Enter valid start and end timestamps.');
      return;
    }
    if (start.getTime() >= end.getTime()) {
      setError('Start time must be earlier than end time.');
      return;
    }
    setError(null);
    onChange('custom', start.toISOString(), end.toISOString());
    setOpen(false);
  };

  return (
    <div className="relative flex flex-wrap items-center gap-1" ref={containerRef}>
      <div
        role="tablist"
        aria-label="Dashboard date range"
        className="inline-flex items-center rounded-md border border-line bg-surface p-0.5"
      >
        {PRESETS.map((preset) => {
          const active = value === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setOpen(false);
                onChange(preset.id);
              }}
              className={cn(
                'h-7 rounded-[4px] px-2 font-mono text-[12px] transition-colors cursor-pointer whitespace-nowrap',
                active
                  ? 'bg-surface-elevated text-ink font-medium'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              {preset.label}
            </button>
          );
        })}
        <button
          type="button"
          role="tab"
          aria-selected={value === 'custom'}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2 text-[12px] transition-colors cursor-pointer whitespace-nowrap',
            value === 'custom'
              ? 'bg-surface-elevated text-ink font-medium'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          <Calendar className="h-3.5 w-3.5" />
          <span>Custom</span>
        </button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Custom date range"
          className="absolute right-0 top-full z-30 mt-2 w-[300px] rounded-md border border-line bg-surface p-4 shadow-lg space-y-3"
        >
          <p className="text-[13px] font-medium text-ink">Custom range</p>
          <div className="space-y-2.5">
            <label className="block space-y-1">
              <span className="text-[12px] text-ink-muted">From</span>
              <input
                type="datetime-local"
                value={draftFrom}
                onChange={(e) => setDraftFrom(e.target.value)}
                className="h-8.5 w-full rounded-md border border-line bg-canvas px-2.5 font-mono text-[12px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[12px] text-ink-muted">To</span>
              <input
                type="datetime-local"
                value={draftTo}
                onChange={(e) => setDraftTo(e.target.value)}
                className="h-8.5 w-full rounded-md border border-line bg-canvas px-2.5 font-mono text-[12px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
          </div>
          {error && <p className="text-[12px] text-status-err">{error}</p>}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-7.5 rounded-md border border-line px-2.5 text-[12px] text-ink-secondary hover:bg-surface-hover cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyCustom}
              className="h-7.5 rounded-md bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
