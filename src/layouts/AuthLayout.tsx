import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '../components/ui/BrandMark';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
  onBackToHome: () => void;
}

const PREVIEW_SPANS = [
  { name: 'POST /v1/orders', width: '100%', offset: '0%', ms: '642ms', err: true },
  { name: 'auth.verifyToken', width: '10%', offset: '1%', ms: '18ms', err: false },
  { name: 'db.orders.insert', width: '14%', offset: '12%', ms: '74ms', err: false },
  { name: 'payments.authorizeCharge', width: '68%', offset: '27%', ms: '518ms', err: true },
  { name: 'db.orders.markFailed', width: '5%', offset: '95%', ms: '9ms', err: false },
];

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
  onBackToHome,
}: AuthLayoutProps) {
  return (
    <div className="min-h-dvh bg-canvas text-ink grid lg:grid-cols-12">
      {/* Left architectural column */}
      <aside className="hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between border-r border-line bg-surface px-12 py-10">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToHome}
            className="cursor-pointer rounded-sm focus-visible:outline-accent"
            aria-label="Ghost Request home"
          >
            <BrandMark />
          </button>
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to home</span>
          </button>
        </div>

        <div className="max-w-xl space-y-8">
          <div className="space-y-3">
            <h2 className="text-[clamp(1.75rem,2.5vw,2.25rem)] font-semibold tracking-tight leading-[1.18] text-ink text-balance">
              Understand every request. Find every failure.
            </h2>
            <p className="text-[15px] leading-relaxed text-ink-secondary max-w-lg">
              Trace Node.js API request lifecycles, inspect slow spans, and group recurring errors
              in a single focused workspace.
            </p>
          </div>

          <div
            className="rounded-lg border border-line bg-canvas p-5 space-y-3"
            aria-hidden="true"
          >
            <div className="flex items-center justify-between border-b border-line pb-2.5 text-[12px] text-ink-muted">
              <span className="font-mono">Sample execution timeline</span>
              <span className="font-mono tabular-nums">504 · 642ms</span>
            </div>
            <div className="space-y-2.5">
              {PREVIEW_SPANS.map((span) => (
                <div key={span.name} className="grid grid-cols-12 items-center gap-3">
                  <span className="col-span-5 truncate font-mono text-[11.5px] text-ink-secondary">
                    {span.name}
                  </span>
                  <div className="col-span-5 h-2 rounded-sm bg-surface-elevated overflow-hidden relative">
                    <div
                      className="absolute top-0 bottom-0 rounded-sm"
                      style={{
                        left: span.offset,
                        width: span.width,
                        backgroundColor: span.err ? 'var(--gr-status-err)' : 'var(--gr-accent)',
                        opacity: span.err ? 0.9 : 0.72,
                      }}
                    />
                  </div>
                  <span
                    className={`col-span-2 text-right font-mono text-[11px] tabular-nums ${
                      span.err ? 'text-status-err' : 'text-ink-muted'
                    }`}
                  >
                    {span.ms}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="text-[12px] text-ink-muted">
          Ghost Request · Public Beta · Node.js API observability
        </div>
      </aside>

      {/* Right form column */}
      <main className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between px-6 py-8 sm:px-10">
        <div className="flex items-center justify-between lg:justify-end">
          <button
            type="button"
            onClick={onBackToHome}
            className="lg:hidden cursor-pointer rounded-sm"
            aria-label="Ghost Request home"
          >
            <BrandMark />
          </button>
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer lg:hidden"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Home</span>
          </button>
        </div>

        <div className="mx-auto w-full max-w-[400px] py-10">
          <div className="space-y-2 mb-7">
            <h1 className="text-[24px] font-semibold tracking-tight text-ink">{title}</h1>
            <p className="text-[14px] leading-relaxed text-ink-secondary">{subtitle}</p>
          </div>

          {children}

          <div className="mt-6 pt-5 border-t border-line text-[13px] text-ink-secondary">
            {footer}
          </div>
        </div>

        <div className="text-center lg:text-left text-[12px] text-ink-muted">
          Passwords hashed with Argon2id · Codes &amp; reset tokens never stored in plaintext.
        </div>
      </main>
    </div>
  );
}
