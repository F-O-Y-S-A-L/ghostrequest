import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { CodeBlock } from '../components/ui/CodeBlock';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';

export type DocSection = 'getting-started' | 'sdk' | 'api' | 'privacy' | 'operations' | 'investigation';

interface DocsPageProps {
  initialSection?: DocSection;
  onNavigate: (path: string) => void;
}

const SECTIONS: Array<{ id: DocSection; label: string }> = [
  { id: 'getting-started', label: 'Getting started' },
  { id: 'sdk', label: 'Node.js SDK' },
  { id: 'api', label: 'Platform API' },
  { id: 'privacy', label: 'Privacy & limits' },
  { id: 'operations', label: 'Operations' },
];

export function DocsPage({ initialSection, onNavigate }: DocsPageProps) {
  const [section, setSection] = useState<DocSection>(initialSection ?? 'getting-started');

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection);
    }
  }, [initialSection]);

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

      <SegmentedTabs<DocSection>
        ariaLabel="Documentation sections"
        value={section}
        onChange={setSection}
        options={SECTIONS}
      />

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
                  <li>Express &amp; NestJS HTTP request capture</li>
                  <li>Manual nested spans via <code className="font-mono text-ink">ghost.trace()</code></li>
                  <li>Trace Explorer &amp; parent-child timeline</li>
                  <li>Fingerprinted error grouping &amp; lifecycle</li>
                  <li>MongoDB <code className="font-mono text-ink">$percentile</code> latency analytics</li>
                  <li>MongoDB-backed alert rules &amp; in-app/SMTP alerts</li>
                </ul>
              </div>
              <div className="rounded-md border border-line bg-canvas p-3.5 space-y-1">
                <p className="text-[12.5px] font-semibold text-ink">Current beta limitations</p>
                <ul className="space-y-1 text-[12.5px] text-ink-secondary list-disc list-inside">
                  <li>No automatic database or HTTP client monkey-patching</li>
                  <li>At-least-once HTTP delivery (not exactly-once)</li>
                  <li>Single-service Node.js traces (no W3C distributed context)</li>
                  <li>In-memory rate limits &amp; metrics per API instance</li>
                  <li>No AI root-cause analysis or trace replay</li>
                  <li>No billing or paid plan tiers</li>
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
              The SDK has zero runtime dependencies and ships dual ESM + CommonJS exports plus
              TypeScript declarations. During beta (prior to npm publication), install from the
              workspace or packed tarball.
            </p>
            <CodeBlock
              label="Terminal"
              language="bash"
              code={`# Once published to npm:
npm install @ghost-request/node

# Local beta tarball:
npm --prefix packages/sdk-node run build
npm pack ./packages/sdk-node
npm install ./ghost-request-node-0.1.0.tgz`}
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

      {section === 'api' && (
        <div className="space-y-5 text-[13.5px] leading-relaxed text-ink-secondary">
          <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
            <h2 className="text-[16px] font-semibold text-ink">Platform API endpoints (`/api/v1`)</h2>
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
                    ['DELETE /api/v1/auth/account', 'JWT + CSRF', 'Permanently delete account & all owned data'],
                    ['POST /api/v1/ingest/events', 'x-api-key', 'Ingest single event or batch ({ events: [...] })'],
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
              <li><strong className="text-ink">Off by default:</strong> Query strings, request bodies, response bodies, and headers are not captured unless explicitly opted in.</li>
              <li><strong className="text-ink">Automatic redaction:</strong> Both SDK and backend scrub sensitive keys (<code className="font-mono text-ink">authorization</code>, <code className="font-mono text-ink">cookie</code>, <code className="font-mono text-ink">password</code>, <code className="font-mono text-ink">token</code>, <code className="font-mono text-ink">x-api-key</code>, <code className="font-mono text-ink">gr_...</code> secrets).</li>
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
            <h2 className="text-[16px] font-semibold text-ink">Deployment &amp; runbook references</h2>
            <p>
              Full operational documentation lives in the repository alongside deployment configs:
            </p>
            <ul className="list-disc list-inside space-y-1.5 font-mono text-[12.5px] text-ink">
              <li>docs/DEVELOPER_DOCS.md</li>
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
