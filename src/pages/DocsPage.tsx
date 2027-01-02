import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { CodeBlock } from '../components/ui/CodeBlock';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';

export type DocSection =
  | 'getting-started'
  | 'sdk'
  | 'multi-language'
  | 'investigation'
  | 'api'
  | 'privacy'
  | 'operations';

interface DocsPageProps {
  initialSection?: DocSection;
  onNavigate: (path: string) => void;
}

const SECTIONS: Array<{ id: DocSection; label: string }> = [
  { id: 'getting-started', label: 'Getting started' },
  { id: 'sdk', label: 'Node.js SDK' },
  { id: 'multi-language', label: 'Multi-language & OTel' },
  { id: 'investigation', label: 'Investigation' },
  { id: 'api', label: 'Platform API' },
  { id: 'privacy', label: 'Privacy & limits' },
  { id: 'operations', label: 'Operations & FAQ' },
];

const SEARCH_INDEX: Array<{
  section: DocSection;
  sectionLabel: string;
  title: string;
  summary: string;
  keywords: string;
}> = [
  {
    section: 'getting-started',
    sectionLabel: 'Getting started',
    title: 'What Ghost Request does',
    summary: 'Overview of Express/NestJS capture, manual spans, error grouping, and current beta limits.',
    keywords: 'overview beta express nestjs spans analytics alerts',
  },
  {
    section: 'getting-started',
    sectionLabel: 'Getting started',
    title: 'Quick start checklist',
    summary: 'Create an account, project, API key, install the SDK, and verify your first trace.',
    keywords: 'install setup api key onboarding first trace',
  },
  {
    section: 'sdk',
    sectionLabel: 'Node.js SDK',
    title: 'Installation & beta tarball',
    summary: 'Install @ghost-request/node on Node.js >= 18.17 with zero runtime dependencies.',
    keywords: 'npm install tarball package node version esm commonjs',
  },
  {
    section: 'sdk',
    sectionLabel: 'Node.js SDK',
    title: 'Express integration & manual spans',
    summary: 'Use ghostExpressMiddleware, ghostExpressErrorMiddleware, and ghost.trace().',
    keywords: 'express middleware error handler manual trace db query async',
  },
  {
    section: 'sdk',
    sectionLabel: 'Node.js SDK',
    title: 'NestJS middleware, interceptor & shutdown',
    summary: 'Register createGhostNestMiddleware, GhostRequestNestInterceptor, and GhostRequestLifecycle.',
    keywords: 'nestjs module interceptor lifecycle httpexception 404 4xx',
  },
  {
    section: 'sdk',
    sectionLabel: 'Node.js SDK',
    title: 'Graceful shutdown & error capture',
    summary: 'Drain buffered telemetry on SIGTERM/SIGINT and call ghost.captureError().',
    keywords: 'shutdown flush sigterm captureError sampleRate fastify nextjs',
  },
  {
    section: 'multi-language',
    sectionLabel: 'Multi-language & OTel',
    title: 'Language & framework support matrix',
    summary: 'Honest native SDK vs external OpenTelemetry coverage for Python, Go, Java, .NET, PHP, Ruby, Rust, Kotlin, Scala, Elixir.',
    keywords: 'python django flask fastapi go gin echo fiber java spring boot dotnet php laravel ruby rails rust axum actix otel collector protobuf grpc 415',
  },
  {
    section: 'multi-language',
    sectionLabel: 'Multi-language & OTel',
    title: 'OTLP/HTTP JSON & OpenTelemetry Collector',
    summary: 'Direct OTLP/HTTP JSON ingestion, W3C traceparent propagation, and Collector config for gRPC/Protobuf.',
    keywords: 'otlp json protobuf grpc collector kubernetes docker traceparent',
  },
  {
    section: 'investigation',
    sectionLabel: 'Investigation',
    title: 'Investigating traces & timelines',
    summary: 'Filter by status, service, environment, and duration to inspect parent-child spans.',
    keywords: 'trace explorer timeline spans latency root cause slow',
  },
  {
    section: 'investigation',
    sectionLabel: 'Investigation',
    title: 'Error grouping & alerts',
    summary: 'Fingerprinted error groups, occurrence history, resolve/ignore workflow, and cooldown alerts.',
    keywords: 'errors fingerprint resolve ignore reopen alert rules smtp email',
  },
  {
    section: 'api',
    sectionLabel: 'Platform API',
    title: 'Platform API endpoints (/api/v1)',
    summary: 'JWT auth, API key ingestion, traces, errors, analytics, alerts, notifications, and health probes.',
    keywords: 'rest endpoint jwt refresh cookie csrf ingest events health',
  },
  {
    section: 'privacy',
    sectionLabel: 'Privacy & limits',
    title: 'Privacy, redaction & deletion',
    summary: 'Automatic secret scrubbing, backend-enforced body/header redaction, retention, and cascade deletion.',
    keywords: 'redaction headers body jwt api key env retention delete archive',
  },
  {
    section: 'operations',
    sectionLabel: 'Operations & FAQ',
    title: 'Deployment & runbook references',
    summary: 'Docker Compose, nginx proxy, MongoDB backup/restore scripts, and production runbook.',
    keywords: 'docker nginx backup restore runbook deploy production',
  },
  {
    section: 'operations',
    sectionLabel: 'Operations & FAQ',
    title: 'Troubleshooting & FAQ',
    summary: 'Fix missing traces, 401/403/429 responses, environment matching, and common beta questions.',
    keywords: 'troubleshooting faq 401 403 429 missing traces sampling headers',
  },
];

export function DocsPage({ initialSection, onNavigate }: DocsPageProps) {
  const [section, setSection] = useState<DocSection>(initialSection ?? 'getting-started');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection);
    }
  }, [initialSection]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.sectionLabel.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Documentation"
        meta="Public Beta · v0.1.0-beta.1"
        description={
          <>
            Accurate reference matching the current Ghost Request backend and{' '}
            <code className="font-mono text-ink">@ghost-request/node</code> SDK.
          </>
        }
      />

      <div className="space-y-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search documentation (e.g. NestJS, redaction, 429, alerts)…"
            aria-label="Search documentation"
            className="h-9 w-full rounded-md border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
        </div>

        {query.trim() ? (
          <div className="rounded-lg border border-line bg-surface divide-y divide-line">
            {searchResults.length === 0 ? (
              <p className="px-4 py-5 text-[13px] text-ink-muted">
                No documentation matches &ldquo;{query.trim()}&rdquo;.
              </p>
            ) : (
              searchResults.map((hit) => (
                <button
                  key={`${hit.section}-${hit.title}`}
                  type="button"
                  onClick={() => {
                    setSection(hit.section);
                    setQuery('');
                  }}
                  className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left hover:bg-surface-hover transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-ink">{hit.title}</p>
                    <p className="mt-0.5 text-[12.5px] text-ink-secondary">{hit.summary}</p>
                  </div>
                  <span className="shrink-0 text-[12px] text-ink-muted">{hit.sectionLabel}</span>
                </button>
              ))
            )}
          </div>
        ) : null}
      </div>

      <div className="overflow-x-auto pb-1">
        <SegmentedTabs
          ariaLabel="Documentation sections"
          value={section}
          onChange={setSection}
          options={SECTIONS}
        />
      </div>

      {section === 'getting-started' && (
        <div className="space-y-6 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">What Ghost Request does</h2>
            <p>
              Ghost Request is an API execution intelligence platform for Node.js developers running
              Express or NestJS services. You integrate the zero-dependency{' '}
              <code className="font-mono text-ink">@ghost-request/node</code> SDK to capture HTTP
              request lifecycles, manual child spans, performance durations, and error stacks into
              MongoDB for investigation in the dashboard.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 pt-2">
              <div className="rounded-md border border-line bg-canvas p-3.5 space-y-1">
                <p className="text-[12.5px] font-semibold text-ink">Included in this beta</p>
                <ul className="space-y-1 text-[12.5px] text-ink-secondary list-disc list-inside">
                  <li>Express, NestJS, Fastify &amp; Next.js App Router (Node SDK)</li>
                  <li>Python WSGI/ASGI native SDK (<code className="font-mono text-ink">ghost-request</code>)</li>
                  <li>OTLP/HTTP JSON ingestion &amp; W3C <code className="font-mono text-ink">traceparent</code></li>
                  <li>Multi-language Service Map discovery &amp; timeline</li>
                  <li>Fingerprinted error grouping &amp; alert rules</li>
                  <li>MongoDB <code className="font-mono text-ink">$percentile</code> latency analytics</li>
                </ul>
              </div>
              <div className="rounded-md border border-line bg-canvas p-3.5 space-y-1">
                <p className="text-[12.5px] font-semibold text-ink">Current limitations</p>
                <ul className="space-y-1 text-[12.5px] text-ink-secondary list-disc list-inside">
                  <li>Go, Java, .NET, PHP SDKs &amp; Ruby/Rust/Kotlin/Scala/Elixir apps are CI-pending (not yet runtime-verified here)</li>
                  <li>Direct Protobuf/gRPC OTLP returns <code className="font-mono text-ink">415</code> (use Collector)</li>
                  <li>Browser RUM (<code className="font-mono text-ink">@ghost-request/web</code>) exports via Collector (no API keys in browser)</li>
                  <li>At-least-once HTTP delivery (not exactly-once)</li>
                  <li>In-memory rate limits &amp; metrics per API instance</li>
                </ul>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <Button variant="primary" size="sm" onClick={() => onNavigate('/onboarding')}>
                <span>Open Onboarding</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
              <Button variant="secondary" size="sm" onClick={() => onNavigate('/feedback')}>
                Send beta feedback
              </Button>
            </div>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Quick start checklist</h2>
            <ol className="list-decimal list-inside space-y-1.5">
              <li>Create an account or sign in to Ghost Request.</li>
              <li>Create a project in <code className="font-mono text-ink">Projects</code> to scope your data.</li>
              <li>Generate a project API key (shown once, stored hashed with Argon2id).</li>
              <li>Install <code className="font-mono text-ink">@ghost-request/node</code> and set <code className="font-mono text-ink">GHOST_REQUEST_API_KEY</code> and <code className="font-mono text-ink">GHOST_REQUEST_ENDPOINT</code>.</li>
              <li>Send a real request and verify it arrives in <code className="font-mono text-ink">Onboarding</code> or <code className="font-mono text-ink">Trace Explorer</code>.</li>
            </ol>
          </section>
        </div>
      )}

      {section === 'sdk' && (
        <div className="space-y-5 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Installation (Node.js &gt;= 18.17)</h2>
            <p>
              The SDK has zero runtime dependencies, ships as <strong className="text-ink">ESM-only</strong>{' '}
              (<code className="font-mono text-ink">&quot;type&quot;: &quot;module&quot;</code>) with
              TypeScript declarations, and provides subpath exports for{' '}
              <code className="font-mono text-ink">./express</code>,{' '}
              <code className="font-mono text-ink">./fastify</code>,{' '}
              <code className="font-mono text-ink">./fetch</code>, and{' '}
              <code className="font-mono text-ink">./nestjs</code>. During beta (prior to npm
              publication), install from the workspace or packed tarball.
            </p>
            <CodeBlock
              label="Terminal"
              language="bash"
              code={`# Once published to npm:
npm install @ghost-request/node@beta

# Local beta tarball:
npm --prefix packages/sdk-node run build
npm --prefix packages/sdk-node pack
npm install ./packages/sdk-node/ghost-request-node-0.1.0-beta.1.tgz`}
            />
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Express integration &amp; manual spans</h2>
            <CodeBlock
              label="src/server.ts"
              language="typescript"
              code={`import express from 'express';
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
  sampleRate: 1, // 0..1
});

const app = express();
app.use(ghostExpressMiddleware(ghost));

app.post('/v1/orders', async (_req, res, next) => {
  try {
    const order = await ghost.trace(
      'orders.insert',
      async (span) => {
        span.setMetadata('currency', 'USD');
        return { id: 'ord_1' };
      },
      { eventType: 'db.query' },
    );
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

app.use(ghostExpressErrorMiddleware(ghost));`}
            />
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">NestJS integration</h2>
            <p>
              Works without runtime dependencies on <code className="font-mono text-ink">@nestjs/common</code>{' '}
              or <code className="font-mono text-ink">rxjs</code>. The interceptor preserves 4xx{' '}
              <code className="font-mono text-ink">HttpException</code> status codes instead of forcing 500.
            </p>
            <CodeBlock
              label="src/app.module.ts"
              language="typescript"
              code={`import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { GhostRequest } from '@ghost-request/node';
import {
  GhostRequestLifecycle,
  GhostRequestNestInterceptor,
  createGhostNestMiddleware,
} from '@ghost-request/node/nestjs';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: 'billing-api',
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
    const mw = createGhostNestMiddleware(ghost);
    consumer.apply(mw.use.bind(mw)).forRoutes('*');
  }
}

// Optional in main.ts:
// app.useGlobalInterceptors(new GhostRequestNestInterceptor(ghost));`}
            />
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Graceful shutdown &amp; error capture</h2>
            <CodeBlock
              label="shutdown.ts"
              language="typescript"
              code={`process.on('SIGTERM', async () => {
  await ghost.shutdown(5000); // cancels pending retry waits & drains buffer
  process.exit(0);
});

// Standalone error capture:
ghost.captureError(err, { operationName: 'webhook.dispatch' });`}
            />
          </section>
        </div>
      )}

      {section === 'multi-language' && (
        <div className="space-y-5 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Language &amp; framework compatibility</h2>
            <p>
              Ghost Request ingests standards-compliant <strong className="text-ink">OTLP/HTTP JSON</strong>{' '}
              directly (preserving <code className="font-mono text-ink">spanEvents</code>,{' '}
              <code className="font-mono text-ink">spanLinks</code>, <code className="font-mono text-ink">statusMessage</code>,
              and W3C <code className="font-mono text-ink">traceparent</code>) and supports Protobuf/gRPC via the
              bundled Collector. Labels reflect real automated verification status.
            </p>
            <div className="overflow-x-auto rounded-md border border-line">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead className="bg-canvas border-b border-line text-ink-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Language</th>
                    <th className="px-3 py-2 font-medium">Frameworks</th>
                    <th className="px-3 py-2 font-medium">Verification status</th>
                    <th className="px-3 py-2 font-medium">Recommended path</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {[
                    ['JavaScript / TS', 'Node.js, Express, NestJS, Fastify, Next.js', 'Fully tested', '@ghost-request/node'],
                    ['Browser (Web JS)', 'React, Vue, Angular', 'Fully tested', '@ghost-request/web → Collector'],
                    ['Python', 'Django, Flask, FastAPI, Starlette', 'Fully tested', 'ghost-request (WSGI/ASGI)'],
                    ['Go', 'Gin, Echo, Fiber, net/http', 'Collector compatible', 'packages/sdk-go (CI pending) / OTel Go'],
                    ['Java', 'Spring Boot, Quarkus, Micronaut', 'Collector compatible', 'packages/sdk-java (CI pending) / javaagent'],
                    ['C# / .NET', 'ASP.NET Core, Web API, Workers', 'Collector compatible', 'packages/sdk-dotnet (CI pending) / OTel .NET'],
                    ['PHP', 'Laravel, Symfony, CodeIgniter', 'Collector compatible', 'packages/sdk-php (CI pending) / PECL OTel'],
                    ['Ruby', 'Rails, Sinatra', 'Collector compatible', 'examples/otel/ruby (CI pending) → Collector'],
                    ['Rust', 'Actix Web, Axum', 'Collector compatible', 'examples/otel/rust (CI pending) → OTLP/Collector'],
                    ['Kotlin', 'Ktor, Spring Boot', 'Collector compatible', 'examples/otel/kotlin (CI pending) / javaagent'],
                    ['Scala', 'Play Framework, Pekko', 'Collector compatible', 'examples/otel/scala (CI pending) / javaagent'],
                    ['Elixir', 'Phoenix, Plug', 'Collector compatible', 'examples/otel/elixir (CI pending) → Collector'],
                  ].map(([lang, fw, tier, path]) => (
                    <tr key={lang}>
                      <td className="px-3 py-2 font-medium text-ink whitespace-nowrap">{lang}</td>
                      <td className="px-3 py-2">{fw}</td>
                      <td className="px-3 py-2 font-mono text-ink whitespace-nowrap">{tier}</td>
                      <td className="px-3 py-2 text-ink-muted">{path}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Canonical Service Map identity &amp; Collector</h2>
            <CodeBlock
              label=".env (OpenTelemetry standard)"
              language="bash"
              code={`OTEL_SERVICE_NAME=orders-api
OTEL_RESOURCE_ATTRIBUTES=service.namespace=commerce,service.version=1.4.2,deployment.environment.name=production
OTEL_EXPORTER_OTLP_ENDPOINT=https://ghostrequest-backend.vercel.app/api/v1/otel
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=YOUR_PROJECT_API_KEY

# Run local Collector to bridge OTLP gRPC (:4317) or Protobuf (:4318):
docker compose -f docker-compose.otel.yml up`}
            />
            <p className="text-[12.5px] text-ink-muted">
              Full configs &amp; troubleshooting live in{' '}
              <code className="font-mono text-ink">docs/MULTI_LANGUAGE_INTEGRATIONS.md</code>,{' '}
              <code className="font-mono text-ink">deploy/otel-collector/otel-collector-config.yaml</code>, and{' '}
              <code className="font-mono text-ink">deploy/k8s/ghost-request-otel-collector.yaml</code>.
            </p>
          </section>
        </div>
      )}

      {section === 'investigation' && (
        <div className="space-y-5 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Investigating traces &amp; timelines</h2>
            <ol className="list-decimal list-inside space-y-1.5">
              <li>Open <button type="button" onClick={() => onNavigate('/traces')} className="text-accent hover:underline cursor-pointer">Trace Explorer</button> and filter by environment, service, status (<code className="font-mono text-ink">error</code> / <code className="font-mono text-ink">ok</code>), or minimum duration.</li>
              <li>Select any trace row to view the parent-child span waterfall, total request duration, HTTP status, and error details.</li>
              <li>Use <code className="font-mono text-ink">x-ghost-trace-id</code> returned on HTTP responses to locate a specific request directly.</li>
              <li>Adjust slow-trace thresholds per project under <button type="button" onClick={() => onNavigate('/settings')} className="text-accent hover:underline cursor-pointer">Settings → Project</button>.</li>
            </ol>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Error grouping &amp; alert lifecycle</h2>
            <ul className="list-disc list-inside space-y-1.5">
              <li><strong className="text-ink">Fingerprinting:</strong> Related failures are grouped using normalized error name, message (stripping dynamic IDs/timestamps), stack frames, service, and operation.</li>
              <li><strong className="text-ink">Workflow states:</strong> Mark groups <code className="font-mono text-ink">resolved</code> or <code className="font-mono text-ink">ignored</code>. If a resolved error happens again, Ghost Request automatically reopens it.</li>
              <li><strong className="text-ink">Alert rules:</strong> Create rules for error rate, error count, p95 latency, new error group, or reopened error group. Environment matching is case-insensitive and normalized to lowercase.</li>
              <li><strong className="text-ink">Notifications:</strong> In-app alerts are always stored when enabled; email alerts use your server&rsquo;s SMTP config with bounded retries.</li>
            </ul>
          </section>
        </div>
      )}

      {section === 'api' && (
        <div className="space-y-5 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Platform API endpoints (<code className="font-mono">/api/v1</code>)</h2>
            <p>
              Dashboard endpoints authenticate via short-lived Bearer JWT access tokens (refresh
              tokens live in HttpOnly cookies scoped to <code className="font-mono text-ink">/api/v1/auth</code>).
              Telemetry ingestion uses project-scoped <code className="font-mono text-ink">x-api-key</code> headers only.
            </p>
            <div className="overflow-x-auto rounded-md border border-line">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead className="bg-canvas border-b border-line text-ink-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Method &amp; Path</th>
                    <th className="px-3 py-2 font-medium">Auth</th>
                    <th className="px-3 py-2 font-medium">Purpose</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {[
                    ['POST /api/v1/auth/register', 'Public', 'Create user account & refresh cookie'],
                    ['POST /api/v1/auth/login', 'Public', 'Sign in with Argon2id verification'],
                    ['POST /api/v1/auth/refresh', 'Cookie + CSRF', 'Rotate refresh cookie & access token'],
                    ['POST /api/v1/auth/account/request-deletion', 'JWT + CSRF', 'Schedule deletion (30-day grace period), revoke sessions & API keys'],
                    ['POST /api/v1/auth/account/cancel-deletion', 'Re-auth + CSRF', 'Cancel pending deletion within 30 days (API keys stay revoked)'],
                    ['POST /api/v1/ingest/events', 'x-api-key', 'Ingest single event or batch ({ events: [...] })'],
                    ['POST /api/v1/otel/v1/traces|metrics|logs', 'x-api-key', 'OTLP/HTTP JSON ingestion (Protobuf/gRPC return 415)'],
                    ['GET /api/v1/otel/capabilities', 'Public', 'Supported OTLP transports, native SDKs, and external OTel languages'],
                    ['GET /api/v1/traces', 'JWT', 'Search & filter traces by project, status, duration'],
                    ['GET /api/v1/errors', 'JWT', 'List fingerprinted error groups'],
                    ['GET /api/v1/analytics/overview', 'JWT', 'MongoDB $percentile latency & slow traces'],
                    ['POST /api/v1/alerts/evaluate', 'JWT', 'Evaluate enabled alert rules with cooldown lock'],
                    ['GET /api/v1/notifications', 'JWT', 'List in-app & email alert delivery rows'],
                    ['POST /api/v1/feedback', 'JWT', 'Submit beta feedback (rate-limited)'],
                    ['GET /api/v1/ops/limits', 'JWT', 'Read real configured limits & project counts'],
                    ['GET /health/live · /health/ready', 'Public', 'Liveness & MongoDB readiness probes'],
                  ].map(([ep, auth, desc]) => (
                    <tr key={ep}>
                      <td className="px-3 py-2 font-mono text-ink whitespace-nowrap">{ep}</td>
                      <td className="px-3 py-2 text-ink-muted whitespace-nowrap">{auth}</td>
                      <td className="px-3 py-2">{desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {section === 'privacy' && (
        <div className="space-y-5 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Privacy, redaction &amp; deletion</h2>
            <ul className="list-disc list-inside space-y-1.5">
              <li><strong className="text-ink">Off by default:</strong> Query strings, request bodies, response bodies, and headers are not captured by default in the SDK.</li>
              <li><strong className="text-ink">Backend defense-in-depth:</strong> Even if SDK opt-in flags (<code className="font-mono text-ink">captureHeaders</code>, <code className="font-mono text-ink">captureRequestBody</code>, <code className="font-mono text-ink">captureResponseBody</code>) are enabled, the backend ingestion sanitizer always replaces <code className="font-mono text-ink">headers</code>, <code className="font-mono text-ink">requestBody</code>, <code className="font-mono text-ink">responseBody</code>, and <code className="font-mono text-ink">body</code> metadata keys with <code className="font-mono text-ink">[REDACTED]</code>.</li>
              <li><strong className="text-ink">Automatic secret scrubbing:</strong> Both SDK and backend scrub sensitive keys (<code className="font-mono text-ink">authorization</code>, <code className="font-mono text-ink">cookie</code>, <code className="font-mono text-ink">password</code>, <code className="font-mono text-ink">token</code>, <code className="font-mono text-ink">x-api-key</code>, exact <code className="font-mono text-ink">env</code>/<code className="font-mono text-ink">dotenv</code>/<code className="font-mono text-ink">process_env</code> while preserving <code className="font-mono text-ink">environment</code>), <code className="font-mono text-ink">gr_...</code> API keys, raw JWTs, and common provider key prefixes (<code className="font-mono text-ink">sk_live_</code>, <code className="font-mono text-ink">sk_test_</code>, <code className="font-mono text-ink">ghp_</code>, <code className="font-mono text-ink">AIza</code>).</li>
              <li><strong className="text-ink">API key storage:</strong> Full keys are shown once on creation and stored only as Argon2id hashes.</li>
              <li><strong className="text-ink">Retention:</strong> Default 30 days for traces/spans/occurrences (configurable per project, 1–365 days), 90 days for settled notifications and resolved/ignored error groups.</li>
              <li><strong className="text-ink">Deletion:</strong> Archiving a project hides it and blocks ingestion while keeping historical records. Permanent project deletion and account deletion cascade across all dependent MongoDB collections (traces, spans, error groups, occurrences, alert rules/events, notifications, API keys, and feedback).</li>
            </ul>
            <p className="pt-1 text-[12.5px] text-ink-muted">
              Inspect exact live limits configured on this instance under{' '}
              <button
                type="button"
                onClick={() => onNavigate('/settings')}
                className="text-accent hover:underline cursor-pointer"
              >
                Settings → Usage limits
              </button>.
            </p>
          </section>
        </div>
      )}

      {section === 'operations' && (
        <div className="space-y-5 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Troubleshooting</h2>
            <dl className="space-y-3 text-[13px]">
              <div>
                <dt className="font-medium text-ink">No traces appear after sending requests</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  Confirm <code className="font-mono text-ink">GHOST_REQUEST_ENDPOINT</code> points to your backend origin, set <code className="font-mono text-ink">debug: true</code> in <code className="font-mono text-ink">new GhostRequest(...)</code> to check batch HTTP status codes, and call <code className="font-mono text-ink">await ghost.shutdown()</code> before short-lived processes exit.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-ink">401 Unauthorized / 403 Forbidden on ingestion</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  <code className="font-mono text-ink">401</code> means the API key is missing, invalid, revoked, or expired. <code className="font-mono text-ink">403</code> means the project is archived. Generate a new key under API Keys if unsure.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-ink">429 Too Many Requests on ingestion</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  Per-API-key request rate limit or per-project event quota was hit. The SDK honors <code className="font-mono text-ink">Retry-After</code> with jittered backoff; lower <code className="font-mono text-ink">sampleRate</code> or raise instance limits if needed.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-ink">415 Unsupported Media Type on OTLP endpoints</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  Your OTel exporter sent <code className="font-mono text-ink">application/x-protobuf</code> or <code className="font-mono text-ink">application/grpc</code> directly. Set <code className="font-mono text-ink">OTEL_EXPORTER_OTLP_PROTOCOL=http/json</code> or send via the bundled OpenTelemetry Collector.
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">FAQ</h2>
            <dl className="space-y-3 text-[13px]">
              <div>
                <dt className="font-medium text-ink">Does Ghost Request capture database queries automatically?</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  No. Wrap database calls, cache lookups, queue calls, or outbound HTTP requests in{' '}
                  <code className="font-mono text-ink">ghost.traceDbQuery()</code>,{' '}
                  <code className="font-mono text-ink">ghost.traceCacheOp()</code>,{' '}
                  <code className="font-mono text-ink">ghost.traceMessaging()</code>,{' '}
                  <code className="font-mono text-ink">ghost.traceHttpCall()</code>, or{' '}
                  <code className="font-mono text-ink">ghost.trace(name, fn, &#123; eventType: &apos;db.query&apos; &#125;)</code>.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-ink">Where do I configure sampling rate?</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  Set <code className="font-mono text-ink">sampleRate</code> (between <code className="font-mono text-ink">0</code> and <code className="font-mono text-ink">1</code>) when instantiating <code className="font-mono text-ink">GhostRequest</code> in your Node.js service.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-ink">Why are captured headers or bodies shown as [REDACTED]?</dt>
                <dd className="mt-0.5 text-ink-secondary">
                  The backend ingestion sanitizer enforces strict redaction on <code className="font-mono text-ink">headers</code>, <code className="font-mono text-ink">requestBody</code>, <code className="font-mono text-ink">responseBody</code>, and <code className="font-mono text-ink">body</code> keys to prevent accidental secret or PII storage.
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Deployment &amp; runbook references</h2>
            <p>
              Full operational documentation lives in the repository alongside deployment configs:
            </p>
            <ul className="list-disc list-inside space-y-1.5 font-mono text-[12.5px] text-ink">
              <li>README.md · docs/README.md</li>
              <li>docs/getting-started/quickstart.md</li>
              <li>docs/sdk-guides/ (nodejs, web, python, go, java, php, dotnet)</li>
              <li>docs/MULTI_LANGUAGE_INTEGRATIONS.md</li>
              <li>docs/PRIVACY_AND_DATA.md</li>
              <li>docs/RELEASE_STRATEGY.md</li>
              <li>docs/BETA_TESTING.md</li>
              <li>backend/docs/PRODUCTION_RUNBOOK.md</li>
              <li>docker-compose.yml · backend/Dockerfile · Dockerfile.frontend · deploy/nginx.conf</li>
              <li>scripts/backup-mongodb.sh · scripts/restore-mongodb.sh</li>
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
