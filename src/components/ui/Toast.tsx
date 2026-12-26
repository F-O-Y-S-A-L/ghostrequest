import { X } from 'lucide-react';
import type { ToastMessage } from '../../types';
import { cn } from '../../utils/format';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))]"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            'flex items-start justify-between gap-3 rounded-lg border bg-surface px-4 py-3 shadow-lg shadow-black/25',
            toast.tone === 'error'
              ? 'border-status-err/40'
              : toast.tone === 'success'
                ? 'border-status-ok/40'
                : 'border-line-strong'
          )}
        >
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ink">{toast.title}</p>
            {toast.description && (
              <p className="mt-0.5 text-[12px] text-ink-secondary">{toast.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="text-ink-muted hover:text-ink transition-colors shrink-0 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
