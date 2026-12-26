interface BrandMarkProps {
  compact?: boolean;
}

export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 select-none">
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1.5"
          y="1.5"
          width="17"
          height="17"
          rx="4"
          className="fill-surface-elevated stroke-line-strong"
          strokeWidth="1"
        />
        <rect x="4.5" y="6" width="11" height="1.75" rx="0.875" className="fill-ink" />
        <rect x="6.5" y="9.125" width="7.5" height="1.75" rx="0.875" className="fill-accent" />
        <rect x="8.5" y="12.25" width="4" height="1.75" rx="0.875" className="fill-ink-muted" />
      </svg>
      {!compact && (
        <span className="text-[14.5px] font-semibold tracking-[-0.015em] text-ink">
          Ghost Request
        </span>
      )}
    </span>
  );
}
