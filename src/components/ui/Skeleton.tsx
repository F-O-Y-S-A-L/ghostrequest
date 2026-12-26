interface SkeletonRowsProps {
  rows?: number;
  columns?: number;
}

export function SkeletonRows({ rows = 6, columns = 5 }: SkeletonRowsProps) {
  return (
    <div className="divide-y divide-line" role="status" aria-label="Loading records">
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <div
          key={rowIdx}
          className="grid items-center gap-4 px-4 py-3.5"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: columns }).map((__, colIdx) => (
            <div
              key={colIdx}
              className="h-3.5 rounded bg-surface-elevated animate-pulse"
              style={{ width: colIdx === 0 ? '82%' : colIdx === columns - 1 ? '55%' : '68%' }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
