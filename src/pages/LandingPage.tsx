import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  ChevronDown,
  Clock,
  KeyRound,
  Lock,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { Button } from "../components/ui/Button";
import { CodeBlock } from "../components/ui/CodeBlock";
import { MethodText, StatusText } from "../components/ui/HttpText";
import { SegmentedTabs } from "../components/ui/SegmentedTabs";
import { PublicFooter, PublicHeader } from "../layouts/PublicHeader";
import { cn } from "../utils/format";

interface LandingPageProps {
  isAuthenticated: boolean;
  onNavigate: (path: string) => void;
}

interface SampleSpan {
  id: string;
  parentId: string | null;
  operation: string;
  eventType: "http.request" | "middleware" | "db.query" | "http.client";
  typeLabel: string;
  depth: number;
  startMs: number;
  durationMs: number;
  status: "ok" | "error";
  metadata: Record<string, string>;
  error?: {
    name: string;
    message: string;
    stack: string;
  };
}

const SAMPLE_TRACE_DURATION_MS = 642;

const SAMPLE_SPANS: SampleSpan[] = [
  {
    id: "sp_01",
    parentId: null,
    operation: "POST /v1/orders",
    eventType: "http.request",
    typeLabel: "HTTP Request",
    depth: 0,
    startMs: 0,
    durationMs: 642,
    status: "error",
    metadata: {
      service: "orders-api",
      environment: "production",
      method: "POST",
      route: "/v1/orders",
      authorization: "[REDACTED]",
      contentType: "application/json",
    },
  },
  {
    id: "sp_02",
    parentId: "sp_01",
    operation: "auth.verifyToken",
    eventType: "middleware",
    typeLabel: "Middleware",
    depth: 1,
    startMs: 8,
    durationMs: 18,
    status: "ok",
    metadata: {
      service: "orders-api",
      strategy: "bearer-jwt",
      tokenHeader: "[REDACTED]",
    },
  },
  {
    id: "sp_03",
    parentId: "sp_01",
    operation: "db.orders.insert",
    eventType: "db.query",
    typeLabel: "Database",
    depth: 1,
    startMs: 32,
    durationMs: 74,
    status: "ok",
    metadata: {
      service: "orders-api",
      collection: "orders",
      operation: "insertOne",
    },
  },
  {
    id: "sp_04",
    parentId: "sp_01",
    operation: "payments.authorizeCharge",
    eventType: "http.client",
    typeLabel: "Outbound HTTP",
    depth: 1,
    startMs: 112,
    durationMs: 518,
    status: "error",
    metadata: {
      service: "orders-api",
      upstream: "payments.internal",
      attempt: "1",
      currency: "USD",
    },
    error: {
      name: "UpstreamTimeoutError",
      message: "Payment authorization timed out after 500ms",
      stack: `UpstreamTimeoutError: Payment authorization timed out after 500ms
    at authorizeCharge (src/services/payments.ts:64:15)
    at processTicksAndRejections (node:internal/process/task_queues:95:5)
    at async createOrder (src/controllers/orders.ts:41:20)`,
    },
  },
  {
    id: "sp_05",
    parentId: "sp_01",
    operation: "db.orders.markFailed",
    eventType: "db.query",
    typeLabel: "Database",
    depth: 1,
    startMs: 632,
    durationMs: 9,
    status: "ok",
    metadata: {
      service: "orders-api",
      collection: "orders",
      state: "authorization_failed",
    },
  },
];

const EXPRESS_SNIPPET = `import express from 'express';
import {
  GhostRequest,
  ghostExpressMiddleware,
  ghostExpressErrorMiddleware,
} from '@ghost-request/node';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: 'orders-api',
  environment: process.env.NODE_ENV ?? 'development',
});

const app = express();
app.use(ghostExpressMiddleware(ghost));

app.post('/v1/orders', async (_req, res, next) => {
  try {
    const result = await ghost.trace(
      'db.orders.insert',
      async (span) => {
        span.setMetadata('collection', 'orders');
        return { id: 'ord_example' };
      },
      { eventType: 'db.query' },
    );
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.use(ghostExpressErrorMiddleware(ghost));`;

const NESTJS_SNIPPET = `import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import {
  GhostRequest,
  GhostRequestLifecycle,
  createGhostNestMiddleware,
} from '@ghost-request/node/nestjs';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: 'orders-api',
  environment: process.env.NODE_ENV ?? 'development',
});

@Module({
  providers: [
    { provide: GhostRequest, useValue: ghost },
    { provide: GhostRequestLifecycle, useFactory: () => new GhostRequestLifecycle(ghost) },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    const middleware = createGhostNestMiddleware(ghost);
    consumer.apply(middleware.use.bind(middleware)).forRoutes('*');
  }
}`;

const FAQS = [
  {
    q: "Which Node.js frameworks does Ghost Request support?",
    a: "The @ghost-request/node SDK includes built-in middleware and lifecycle helpers for Express and NestJS on Node.js 18.17 and newer, with zero runtime dependencies and dual ESM/CommonJS builds.",
  },
  {
    q: "Does the SDK automatically monkey-patch database drivers or HTTP clients?",
    a: "No. In this beta, HTTP request lifecycles are captured via middleware and inner steps are instrumented explicitly with ghost.trace(). This keeps behavior predictable and avoids hidden runtime patching.",
  },
  {
    q: "How is sensitive data handled before storage?",
    a: "Query strings, request bodies, response bodies, and headers are not captured by default unless you opt in. Both the SDK and ingestion API automatically redact sensitive keys such as authorization, cookie, password, token, and x-api-key.",
  },
  {
    q: "Can I delete my traces, projects, or account permanently?",
    a: "Yes. Projects support soft-delete archiving as well as permanent cascading deletion across traces, spans, error groups, alerts, notifications, and API keys. Account deletion removes all owned records permanently.",
  },
  {
    q: "Is @ghost-request/node already published to npm?",
    a: "During the current public beta, the SDK package is prepared for npm publishing (MIT licensed, verified tarball) and can be packed locally from packages/sdk-node until the @ghost-request npm scope is published.",
  },
  {
    q: "What database and infrastructure does Ghost Request use?",
    a: "Ghost Request runs as a NestJS modular monolith backed by MongoDB for traces, spans, fingerprinted error groups, latency percentile aggregations ($percentile), alert rules, and notifications—with no Redis or BullMQ dependency.",
  },
];

function spanBarColor(
  eventType: SampleSpan["eventType"],
  isError: boolean,
): string {
  if (isError) return "var(--gr-status-err)";
  if (eventType === "db.query") return "var(--gr-accent)";
  if (eventType === "http.client") return "var(--gr-status-warn)";
  return "var(--gr-ink-muted)";
}

export function LandingPage({ isAuthenticated, onNavigate }: LandingPageProps) {
  const [selectedSpanId, setSelectedSpanId] = useState<string>("sp_04");
  const [sdkTab, setSdkTab] = useState<"express" | "nestjs">("express");
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const selectedSpan =
    SAMPLE_SPANS.find((s) => s.id === selectedSpanId) ?? SAMPLE_SPANS[0];

  const scrollToSection = (sectionId: string) => {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col">
      <PublicHeader
        isAuthenticated={isAuthenticated}
        onNavigate={onNavigate}
        onSectionClick={scrollToSection}
        activePage="home"
      />

      <main className="flex-1">
        {/* Hero */}
        <section className="border-b border-line">
          <div className="mx-auto max-w-[1200px] px-4 pt-14 pb-16 sm:px-6 sm:pt-20 sm:pb-20 lg:px-8">
            <div className="max-w-3xl space-y-5">
              <p className="text-[12.5px] font-mono text-ink-muted">
                Public Beta · Node.js API execution intelligence
              </p>
              <h1 className="text-[clamp(2.25rem,4.4vw,3.5rem)] font-semibold tracking-tight leading-[1.08] text-ink text-balance">
                Understand every request. Find every failure.
              </h1>
              <p className="text-[16px] sm:text-[17px] leading-relaxed text-ink-secondary max-w-2xl">
                Capture Node.js API request lifecycles, inspect parent-child
                execution timelines, group recurring errors by fingerprint, and
                track latency percentiles in one focused workspace.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button
                  variant="primary"
                  className="h-10 px-5 text-[14px]"
                  onClick={() =>
                    onNavigate(isAuthenticated ? "/overview" : "/auth/register")
                  }
                >
                  <span>
                    {isAuthenticated ? "Open Dashboard" : "Get Started"}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
                <Button
                  variant="secondary"
                  className="h-10 px-5 text-[14px]"
                  onClick={() => onNavigate("/docs")}
                >
                  Explore Documentation
                </Button>
              </div>

              <p className="pt-1 text-[12.5px] text-ink-muted">
                Express &amp; NestJS middleware · Zero-dependency SDK ·
                MongoDB-backed telemetry
              </p>
            </div>

            {/* Interactive Trace Timeline Product Preview */}
            <div
              className="mt-12 overflow-hidden rounded-lg border border-line bg-surface"
              aria-label="Interactive sample API trace preview"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                  <MethodText method="POST" />
                  <span className="font-mono text-[13px] font-medium text-ink">
                    /v1/orders
                  </span>
                  <span aria-hidden="true" className="text-ink-muted">
                    ·
                  </span>
                  <StatusText
                    code={504}
                    statusText="Gateway Timeout"
                    showLabel
                  />
                  <span
                    aria-hidden="true"
                    className="text-ink-muted hidden sm:inline"
                  >
                    ·
                  </span>
                  <span className="font-mono text-[12px] text-ink-muted tabular-nums hidden sm:inline">
                    642ms · 5 spans
                  </span>
                </div>
                <span className="text-[12px] text-ink-muted whitespace-nowrap">
                  Sample trace preview
                </span>
              </div>

              <div className="grid lg:grid-cols-12">
                {/* Timeline list */}
                <div className="lg:col-span-7 border-b lg:border-b-0 lg:border-r border-line">
                  <div className="grid grid-cols-12 items-center border-b border-line px-4 py-2 text-[11.5px] font-medium text-ink-muted sm:px-5">
                    <div className="col-span-6 sm:col-span-5">Operation</div>
                    <div className="col-span-4 sm:col-span-5 flex items-center justify-between font-mono text-[10.5px]">
                      <span>0ms</span>
                      <span className="hidden sm:inline">320ms</span>
                      <span>642ms</span>
                    </div>
                    <div className="col-span-2 text-right">Time</div>
                  </div>

                  <div className="divide-y divide-line">
                    {SAMPLE_SPANS.map((span) => {
                      const leftPct =
                        (span.startMs / SAMPLE_TRACE_DURATION_MS) * 100;
                      const widthPct = Math.max(
                        2,
                        (span.durationMs / SAMPLE_TRACE_DURATION_MS) * 100,
                      );
                      const isSelected = span.id === selectedSpan.id;
                      const isErr = span.status === "error";

                      return (
                        <button
                          key={span.id}
                          type="button"
                          onClick={() => setSelectedSpanId(span.id)}
                          aria-pressed={isSelected}
                          className={cn(
                            "grid w-full grid-cols-12 items-center gap-2 px-4 py-3 text-left transition-colors duration-150 sm:px-5 cursor-pointer",
                            isSelected
                              ? "bg-accent-subtle"
                              : "hover:bg-surface-hover",
                          )}
                        >
                          <div
                            className="col-span-6 sm:col-span-5 min-w-0"
                            style={{ paddingLeft: `${span.depth * 14}px` }}
                          >
                            <p className="font-mono text-[12px] text-ink truncate">
                              {span.depth > 0 && (
                                <span
                                  className="mr-1.5 text-ink-muted"
                                  aria-hidden="true"
                                >
                                  └
                                </span>
                              )}
                              {span.operation}
                            </p>
                            <p className="mt-0.5 text-[11px] text-ink-muted truncate">
                              {span.typeLabel}
                              {isErr ? " · Error" : ""}
                            </p>
                          </div>

                          <div className="col-span-4 sm:col-span-5">
                            <div className="relative h-2.5 w-full rounded-sm bg-canvas overflow-hidden">
                              <div
                                className="absolute top-0 bottom-0 rounded-sm transition-opacity duration-150"
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${widthPct}%`,
                                  backgroundColor: spanBarColor(
                                    span.eventType,
                                    isErr,
                                  ),
                                }}
                              />
                            </div>
                          </div>

                          <div
                            className={cn(
                              "col-span-2 text-right font-mono text-[12px] tabular-nums whitespace-nowrap",
                              isErr
                                ? "text-status-err font-medium"
                                : "text-ink-secondary",
                            )}
                          >
                            {span.durationMs}ms
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2.5 text-[11.5px] text-ink-muted sm:px-5">
                    <span>Click any span to inspect execution details</span>
                    <span className="hidden sm:inline" aria-hidden="true">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-[2px] bg-accent"
                        aria-hidden="true"
                      />
                      Database
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-[2px] bg-status-warn"
                        aria-hidden="true"
                      />
                      Outbound HTTP
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-[2px] bg-status-err"
                        aria-hidden="true"
                      />
                      Error
                    </span>
                  </div>
                </div>

                {/* Execution details panel */}
                <div className="lg:col-span-5 bg-canvas/50 p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[12.5px] font-medium text-ink truncate">
                        {selectedSpan.operation}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-ink-muted font-mono">
                        {selectedSpan.id}
                        {selectedSpan.parentId
                          ? ` · parent ${selectedSpan.parentId}`
                          : " · root"}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "font-mono text-[12px] font-medium shrink-0",
                        selectedSpan.status === "error"
                          ? "text-status-err"
                          : "text-status-ok",
                      )}
                    >
                      {selectedSpan.status === "error" ? "Error" : "OK"}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px]">
                    <div>
                      <dt className="text-ink-muted">Span type</dt>
                      <dd className="mt-0.5 font-mono text-ink">
                        {selectedSpan.eventType}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Duration</dt>
                      <dd className="mt-0.5 font-mono text-ink tabular-nums">
                        {selectedSpan.durationMs}ms (offset +
                        {selectedSpan.startMs}ms)
                      </dd>
                    </div>
                  </dl>

                  {selectedSpan.error && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-[12px] font-medium text-status-err">
                        {selectedSpan.error.name}
                      </p>
                      <p className="text-[12.5px] text-ink">
                        {selectedSpan.error.message}
                      </p>
                      <pre className="overflow-x-auto rounded-md border border-line bg-surface p-3 font-mono text-[11px] leading-relaxed text-ink-secondary">
                        {selectedSpan.error.stack}
                      </pre>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="text-[11.5px] font-medium text-ink-muted">
                      Sanitized metadata
                    </p>
                    <dl className="divide-y divide-line rounded-md border border-line bg-surface text-[12px]">
                      {Object.entries(selectedSpan.metadata).map(([k, v]) => (
                        <div
                          key={k}
                          className="grid grid-cols-5 gap-2 px-3 py-1.5"
                        >
                          <dt className="col-span-2 font-mono text-ink-muted truncate">
                            {k}
                          </dt>
                          <dd className="col-span-3 font-mono text-ink truncate">
                            {v}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="border-b border-line scroll-mt-14"
        >
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="max-w-2xl space-y-2 mb-10">
              <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-semibold tracking-tight text-ink">
                How Ghost Request works
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Three explicit steps from installing the SDK to isolating a
                failing span in your project dashboard.
              </p>
            </div>

            <div className="grid gap-8 md:grid-cols-3 md:gap-0 md:divide-x md:divide-line">
              {[
                {
                  step: "01",
                  title: "Install SDK",
                  description:
                    "Add the zero-dependency @ghost-request/node package to your Express or NestJS service and configure your project API key.",
                  meta: "Node.js >= 18.17 · ESM & CommonJS",
                },
                {
                  step: "02",
                  title: "Capture Telemetry",
                  description:
                    "Middleware records HTTP request lifecycles and response outcomes. Wrap database queries or outbound calls with ghost.trace() to link child spans.",
                  meta: "Batched ingestion · Automatic redaction",
                },
                {
                  step: "03",
                  title: "Investigate Requests",
                  description:
                    "Filter traces by status, duration, service, or environment. Inspect span waterfalls, fingerprinted error groups, and latency percentiles.",
                  meta: "MongoDB storage · Alert rules included",
                },
              ].map((item, idx) => (
                <div
                  key={item.step}
                  className={cn(
                    "space-y-3",
                    idx === 0 ? "md:pr-8" : idx === 1 ? "md:px-8" : "md:pl-8",
                  )}
                >
                  <p className="font-mono text-[12px] text-accent">
                    {item.step}
                  </p>
                  <h3 className="text-[18px] font-semibold tracking-tight text-ink">
                    {item.title}
                  </h3>
                  <p className="text-[14px] leading-relaxed text-ink-secondary">
                    {item.description}
                  </p>
                  <p className="pt-1 text-[12px] font-mono text-ink-muted">
                    {item.meta}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Core Features */}
        <section id="features" className="border-b border-line scroll-mt-14">
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="max-w-2xl space-y-2 mb-10">
              <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-semibold tracking-tight text-ink">
                Built for debugging APIs
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Focused developer workflows for finding why a request failed or
                slowed down—without sifting through unstructured console logs.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {[
                {
                  icon: Activity,
                  title: "Trace Explorer",
                  description:
                    "Search and filter ingested requests by trace ID, operation name, HTTP method, status, service, environment, duration preset, and date range with server-side pagination.",
                  detail:
                    "Owner-isolated queries · Sort by timestamp or duration",
                },
                {
                  icon: Clock,
                  title: "Execution Timeline",
                  description:
                    "Inspect parent-child span hierarchies rendered directly from stored parentSpanId links. Click any span to review timing offsets, sanitized metadata, and captured error details.",
                  detail:
                    "Explicit parent links · Orphan spans marked honestly",
                },
                {
                  icon: AlertTriangle,
                  title: "Error Investigation",
                  description:
                    "Failing spans are deduplicated into error groups using deterministic fingerprints that normalize dynamic IDs and timestamps. Track occurrences, affected traces, and open/resolved/ignored state.",
                  detail: "Occurrence history · Redacted stack traces",
                },
                {
                  icon: BarChart3,
                  title: "Performance Insights",
                  description:
                    "View throughput trends, error rates, slowest operations, environment comparisons, and p50–p99 latency percentiles calculated in MongoDB using $percentile.",
                  detail:
                    "Per-project slow thresholds · Alert evaluation rules",
                },
              ].map((feature) => {
                const Icon = feature.icon;
                return (
                  <article
                    key={feature.title}
                    className="rounded-lg border border-line bg-surface p-6 space-y-3"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-md border border-line bg-canvas text-accent">
                      <Icon className="h-4 w-4" />
                    </div>
                    <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                      {feature.title}
                    </h3>
                    <p className="text-[14px] leading-relaxed text-ink-secondary">
                      {feature.description}
                    </p>
                    <p className="pt-1 text-[12px] font-mono text-ink-muted">
                      {feature.detail}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* SDK Integration */}
        <section id="sdk" className="border-b border-line scroll-mt-14">
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-5 space-y-4">
                <div className="flex h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-accent">
                  <Terminal className="h-4 w-4" />
                </div>
                <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-semibold tracking-tight text-ink">
                  Straightforward Node.js SDK
                </h2>
                <p className="text-[15px] leading-relaxed text-ink-secondary">
                  Instrument Express or NestJS routes explicitly with zero
                  runtime dependencies. Events buffer asynchronously and flush
                  in batches with abort-aware retries on shutdown.
                </p>
                <ul className="space-y-2 text-[13.5px] text-ink-secondary pt-1">
                  <li>Dual ESM + CommonJS exports with TypeScript types</li>
                  <li>
                    Explicit child spans via{" "}
                    <code className="font-mono text-ink">ghost.trace()</code>
                  </li>
                  <li>
                    Standalone error capture via{" "}
                    <code className="font-mono text-ink">
                      ghost.captureError()
                    </code>
                  </li>
                  <li>
                    Graceful drain via{" "}
                    <code className="font-mono text-ink">ghost.shutdown()</code>
                  </li>
                </ul>
                <div className="pt-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onNavigate("/docs?section=sdk")}
                  >
                    <span>Read full SDK guide</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div className="lg:col-span-7 space-y-3 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SegmentedTabs<"express" | "nestjs">
                    ariaLabel="SDK framework example"
                    value={sdkTab}
                    onChange={setSdkTab}
                    size="sm"
                    mono
                    options={[
                      { id: "express", label: "Express" },
                      { id: "nestjs", label: "NestJS" },
                    ]}
                  />
                  <span className="text-[12px] font-mono text-ink-muted">
                    @ghost-request/node · MIT
                  </span>
                </div>
                <CodeBlock
                  label={
                    sdkTab === "express" ? "src/server.ts" : "src/app.module.ts"
                  }
                  language="typescript"
                  code={sdkTab === "express" ? EXPRESS_SNIPPET : NESTJS_SNIPPET}
                />
                <p className="text-[12px] text-ink-muted">
                  Beta note: pack locally from{" "}
                  <code className="font-mono text-ink-secondary">
                    packages/sdk-node
                  </code>{" "}
                  prior to public npm registry publication.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Security & Privacy */}
        <section className="border-b border-line">
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="max-w-2xl space-y-2 mb-10">
              <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-semibold tracking-tight text-ink">
                Security and privacy by default
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Telemetry collection should never turn into a credential leak.
                Sensitive payloads stay off by default and common secret
                patterns are scrubbed before storage.
              </p>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  icon: ShieldCheck,
                  title: "Off-by-default capture",
                  description:
                    "Query strings, request bodies, response bodies, and headers are excluded unless you explicitly opt in.",
                },
                {
                  icon: Lock,
                  title: "Sensitive-key redaction",
                  description:
                    "Both SDK and backend redact keys such as authorization, cookie, password, token, and x-api-key automatically.",
                },
                {
                  icon: KeyRound,
                  title: "Argon2id API keys",
                  description:
                    "Project ingestion keys are displayed once at creation and stored solely as Argon2id hashes with scoped ownership checks.",
                },
                {
                  icon: Trash2,
                  title: "Retention & deletion",
                  description:
                    "Default 30-day trace retention (configurable 1–365 days per project) plus permanent cascading deletion for projects and accounts.",
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="space-y-2.5 border-t border-line pt-5"
                  >
                    <Icon className="h-4 w-4 text-accent" />
                    <h3 className="text-[15px] font-semibold text-ink">
                      {item.title}
                    </h3>
                    <p className="text-[13.5px] leading-relaxed text-ink-secondary">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Practical Use Cases */}
        <section className="border-b border-line">
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="max-w-2xl space-y-2 mb-10">
              <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-semibold tracking-tight text-ink">
                Practical workflows
              </h2>
              <p className="text-[15px] text-ink-secondary leading-relaxed">
                Everyday questions Ghost Request is designed to answer from your
                own Node.js telemetry.
              </p>
            </div>

            <div className="divide-y divide-line border-y border-line">
              {[
                {
                  scenario: "Slow checkout endpoint",
                  action:
                    "Sort traces by duration, open the slowest request, and see whether time was spent in middleware, a database query, or an outbound payment call.",
                },
                {
                  scenario: "Recurring production exception",
                  action:
                    "Open the Errors view to see identical failures grouped under a single fingerprint with occurrence history, affected trace links, and resolve/ignore controls.",
                },
                {
                  scenario: "Latency comparison across environments",
                  action:
                    "Use Analytics to compare average and p95 durations side by side across development, staging, and production without separate spreadsheets.",
                },
                {
                  scenario: "Regression after a deploy",
                  action:
                    "Configure MongoDB-backed alert rules for error rate, error count, p95 latency, new error groups, or reopened regressions with cooldown protection and in-app or optional SMTP notifications.",
                },
              ].map((row) => (
                <div
                  key={row.scenario}
                  className="grid gap-2 py-5 md:grid-cols-12 md:gap-6 md:items-baseline"
                >
                  <h3 className="md:col-span-4 text-[15px] font-semibold text-ink">
                    {row.scenario}
                  </h3>
                  <p className="md:col-span-8 text-[14px] leading-relaxed text-ink-secondary">
                    {row.action}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Documentation Preview */}
        <section className="border-b border-line">
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between mb-8">
              <div className="space-y-2 max-w-xl">
                <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-semibold tracking-tight text-ink">
                  Clear documentation
                </h2>
                <p className="text-[15px] text-ink-secondary">
                  Reference docs aligned directly with the current API
                  endpoints, SDK exports, and beta limitations.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onNavigate("/docs")}
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>All docs</span>
              </Button>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {[
                {
                  title: "Getting Started",
                  description:
                    "Account setup, project creation, API key handling, and verifying your first ingested trace.",
                  path: "/docs?section=getting-started",
                  cta: "Read guide",
                },
                {
                  title: "SDK Guide",
                  description:
                    "Install @ghost-request/node, wire Express or NestJS middleware, record manual spans, and shut down gracefully.",
                  path: "/docs?section=sdk",
                  cta: "View SDK docs",
                },
                {
                  title: "API Reference",
                  description:
                    "Exact /api/v1 ingestion, query, analytics, alerts, feedback, limits, and health probe endpoints.",
                  path: "/docs?section=api",
                  cta: "Browse endpoints",
                },
              ].map((card) => (
                <button
                  key={card.title}
                  type="button"
                  onClick={() => onNavigate(card.path)}
                  className="group flex flex-col justify-between rounded-lg border border-line bg-surface p-5 text-left transition-colors duration-150 hover:border-line-strong hover:bg-surface-hover/50 cursor-pointer"
                >
                  <div className="space-y-2">
                    <h3 className="text-[16px] font-semibold text-ink group-hover:text-accent transition-colors">
                      {card.title}
                    </h3>
                    <p className="text-[13.5px] leading-relaxed text-ink-secondary">
                      {card.description}
                    </p>
                  </div>
                  <span className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent">
                    <span>{card.cta}</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-b border-line scroll-mt-14">
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-12">
              <div className="lg:col-span-4 space-y-2">
                <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-semibold tracking-tight text-ink">
                  Frequently asked questions
                </h2>
                <p className="text-[14px] leading-relaxed text-ink-secondary">
                  Straight answers about capabilities, data handling, and beta
                  scope.
                </p>
              </div>

              <div className="lg:col-span-8 divide-y divide-line border-y border-line">
                {FAQS.map((item, idx) => {
                  const isOpen = openFaq === idx;
                  return (
                    <div key={item.q}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaq(isOpen ? null : idx)}
                        className="flex w-full items-center justify-between gap-4 py-4 text-left text-[15px] font-medium text-ink hover:text-accent transition-colors cursor-pointer"
                      >
                        <span>{item.q}</span>
                        <ChevronDown
                          className={cn(
                            "h-4 w-4 text-ink-muted shrink-0 transition-transform duration-150",
                            isOpen && "rotate-180 text-ink",
                          )}
                        />
                      </button>
                      {isOpen && (
                        <p className="pb-4 pr-8 text-[14px] leading-relaxed text-ink-secondary">
                          {item.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section>
          <div className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
            <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div className="space-y-2 max-w-xl">
                <h2 className="text-[clamp(1.6rem,2.8vw,2.25rem)] font-semibold tracking-tight text-ink text-balance">
                  Start tracing your Node.js APIs
                </h2>
                <p className="text-[15px] text-ink-secondary leading-relaxed">
                  Create a free beta account, generate a scoped API key, and
                  inspect your first captured request timeline in minutes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <Button
                  variant="primary"
                  className="h-10 px-5 text-[14px]"
                  onClick={() =>
                    onNavigate(isAuthenticated ? "/overview" : "/auth/register")
                  }
                >
                  <span>
                    {isAuthenticated ? "Open Dashboard" : "Get Started"}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
                <Button
                  variant="secondary"
                  className="h-10 px-5 text-[14px]"
                  onClick={() => onNavigate("/docs")}
                >
                  Explore Documentation
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter onNavigate={onNavigate} />
    </div>
  );
}
