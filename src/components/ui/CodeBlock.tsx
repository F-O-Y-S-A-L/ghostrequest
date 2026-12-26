import { Check, Copy } from 'lucide-react';
import { useClipboard } from '../../hooks/useClipboard';
import { cn } from '../../utils/format';

interface CodeBlockProps {
  code: string;
  label?: string;
  language?: string;
  className?: string;
}

export function CodeBlock({ code, label, language, className }: CodeBlockProps) {
  const { copy, copiedId } = useClipboard();
  const isCopied = copiedId === 'code';

  return (
    <div
      className={cn(
        'overflow-hidden rounded-md border border-line bg-surface',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-4 border-b border-line bg-surface-elevated/60 px-3.5 py-2">
        <div className="flex items-center gap-2 text-[12px] text-ink-muted min-w-0">
          {label && <span className="font-medium text-ink-secondary truncate">{label}</span>}
          {label && language && <span aria-hidden="true">·</span>}
          {language && <span className="font-mono">{language}</span>}
        </div>
        <button
          type="button"
          onClick={() => copy(code, 'code')}
          className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Copy code snippet"
        >
          {isCopied ? (
            <>
              <Check className="h-3.5 w-3.5 text-status-ok" />
              <span className="text-status-ok">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-[12.5px] leading-relaxed font-mono text-ink bg-canvas/50">
        <code>{code}</code>
      </pre>
    </div>
  );
}
