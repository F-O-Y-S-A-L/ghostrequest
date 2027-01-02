import { useState } from 'react';
import { ArrowRight, CheckCircle2, Circle, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { CodeBlock } from '../components/ui/CodeBlock';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { getApiOrigin } from '../services/apiClient';
import type { ApiKey, Project } from '../types';
import { cn } from '../utils/format';

interface OnboardingPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  projectApiKeys: ApiKey[];
  hasReceivedTelemetry: boolean;
  telemetryTraceCount: number;
  checkingConnection: boolean;
  onCheckConnection: () => void;
  onNavigate: (path: string) => void;
}

type FrameworkTab = 'express' | 'nestjs' | 'fastify' | 'nextjs' | 'python' | 'otel';

export function OnboardingPage({
  isAuthenticated,
  activeProject,
  projectApiKeys,
  hasReceivedTelemetry,
  telemetryTraceCount,
  checkingConnection,
  onCheckConnection,
  onNavigate,
}: OnboardingPageProps) {
  const [framework, setFramework] = useState<FrameworkTab>('express');

  const projectSlug = activeProject?.slug ?? 'my-api';
  const activeKey = projectApiKeys.find((k) => k.status === 'active');
  let origin = '<GHOST_REQUEST_ENDPOINT>';
  try {
    origin = getApiOrigin();
  } catch {
    // Keep placeholder when VITE_API_BASE_URL is not configured in preview.
  }

  const hasAccount = isAuthenticated;
  const hasProject = isAuthenticated && Boolean(activeProject);
  const hasKey = isAuthenticated && Boolean(activeKey);
  const verifiedTelemetry = isAuthenticated && hasReceivedTelemetry;

  const installSnippet =
    framework === 'python'
      ? `# Native Python SDK (zero runtime dependencies):
pip install ./packages/sdk-python`
      : framework === 'otel'
        ? `# External OpenTelemetry SDKs (Go, Java, .NET, PHP, Ruby, Rust, Kotlin, Scala, Elixir)
# Direct ingestion supports OTLP/HTTP JSON only. For gRPC or Protobuf, run the Collector:
docker compose -f docker-compose.otel.yml up`
        : `# During beta (before npm publication):
npm --prefix packages/sdk-node run build
npm pack ./packages/sdk-node
npm install ./ghost-request-node-0.1.0.tgz

# After @ghost-request/node is published to npm:
# npm install @ghost-request/node`;

  const envSnippet =
    framework === 'otel'
      ? `OTEL_SERVICE_NAME="${projectSlug}"
OTEL_RESOURCE_ATTRIBUTES="service.namespace=core,service.version=1.0.0,deployment.environment.name=development"
OTEL_EXPORTER_OTLP_ENDPOINT="${origin}/api/v1/otel"
OTEL_EXPORTER_OTLP_PROTOCOL="http/json"
OTEL_EXPORTER_OTLP_HEADERS="x-api-key=${activeKey ? `${activeKey.prefix}...${activeKey.lastFour}` : 'gr_xxxxxxxx_your_secret_key'}"`
      : `GHOST_REQUEST_API_KEY="${activeKey ? `${activeKey.prefix}...${activeKey.lastFour} (paste full key shown once at creation)` : 'gr_xxxxxxxx_your_secret_key'}"
GHOST_REQUEST_ENDPOINT="${origin}"
GHOST_REQUEST_SERVICE_NAMESPACE="core"
GHOST_REQUEST_SERVICE_VERSION="1.0.0"
GHOST_REQUEST_ENVIRONMENT="development"`;

  const expressSnippet = `import express from 'express';
import {
  GhostRequest,
  ghostExpressMiddleware,
  ghostExpressErrorMiddleware,
} from '@ghost-request/node';

export const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: '${projectSlug}',
  serviceNamespace: 'core',
  environment: process.env.NODE_ENV ?? 'development',
});

const app = express();
app.use(ghostExpressMiddleware(ghost));

app.get('/health', async (_req, res) => {
  await ghost.traceDbQuery('db.ping', async () => ({ ok: true }), { dbSystem: 'mongodb' });
  res.json({ status: 'ok' });
});

app.use(ghostExpressErrorMiddleware(ghost));`;

  const nestSnippet = `import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import {
  GhostRequest,
  GhostRequestLifecycle,
  createGhostNestMiddleware,
} from '@ghost-request/node/nestjs';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: '${projectSlug}',
  serviceNamespace: 'core',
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
}`;

  const fastifySnippet = `import Fastify from 'fastify';
import { GhostRequest, registerGhostFastifyHooks } from '@ghost-request/node';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: '${projectSlug}',
  serviceNamespace: 'core',
});

const fastify = Fastify();
registerGhostFastifyHooks(fastify, ghost);

fastify.get('/health', async () => ({ status: 'ok' }));`;

  const nextjsSnippet = `// app/api/health/route.ts (Next.js App Router)
import { GhostRequest, withGhostRequestRoute } from '@ghost-request/node';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: process.env.GHOST_REQUEST_ENDPOINT,
  serviceName: '${projectSlug}',
  serviceNamespace: 'web',
});

export const GET = withGhostRequestRoute(ghost, '/api/health', async () => {
  return Response.json({ status: 'ok' });
});`;

  const pythonSnippet = `from ghost_request import (
    GhostRequestClient,
    GhostRequestConfig,
    GhostRequestASGIMiddleware,
    GhostRequestWSGIMiddleware,
)

cfg = GhostRequestConfig.from_env(service_name="${projectSlug}", service_namespace="core")
ghost = GhostRequestClient(cfg)

# Flask / Django (WSGI):
# app.wsgi_app = GhostRequestWSGIMiddleware(app.wsgi_app, ghost)

# FastAPI / Starlette (ASGI):
app = GhostRequestASGIMiddleware(app, ghost)

# Propagate W3C traceparent to downstream services:
headers = ghost.inject_trace_headers()`;

  const otelSnippet = `# Java / Kotlin / Scala (official OTel Java agent):
java -javaagent:opentelemetry-javaagent.jar \\
  -Dotel.service.name=${projectSlug} \\
  -Dotel.resource.attributes=service.namespace=core,deployment.environment.name=development \\
  -Dotel.exporter.otlp.protocol=http/json \\
  -Dotel.exporter.otlp.endpoint=${origin}/api/v1/otel \\
  -Dotel.exporter.otlp.headers=x-api-key=$GHOST_REQUEST_API_KEY \\
  -jar app.jar

# Browser SPAs (React / Vue / Angular) — @ghost-request/web (never embed API keys in browsers):
# Forward Collector upstream to ${origin}/api/v1/otel with GHOST_REQUEST_API_KEY.
# const ghostWeb = new GhostRequestWeb({ collectorEndpoint: 'https://otel.example.com/v1/traces', serviceName: '${projectSlug}', propagateTraceHeaderOrigins: ['https://api.example.com'] });

# Ruby / Rust / Kotlin / Scala / Elixir use official OTel SDKs -> Collector:
# otelcol --config deploy/otel-collector/otel-collector-multilang-example.yaml
# Example apps + CI tests live under examples/otel/{ruby,rust,kotlin,scala,elixir}/
# Go / Java / .NET / PHP SDK packages exist under packages/sdk-{go,java,dotnet,php}.
# See docs/MULTI_LANGUAGE_INTEGRATIONS.md for exact verification status.`;

  const snippetByFramework: Record<FrameworkTab, { label: string; lang: string; code: string }> = {
    express: { label: 'src/server.ts (Native SDK)', lang: 'typescript', code: expressSnippet },
    nestjs: { label: 'src/app.module.ts (Native SDK)', lang: 'typescript', code: nestSnippet },
    fastify: { label: 'src/server.ts (Native SDK)', lang: 'typescript', code: fastifySnippet },
    nextjs: { label: 'app/api/health/route.ts (Native SDK)', lang: 'typescript', code: nextjsSnippet },
    python: { label: 'app.py (Native Python SDK)', lang: 'python', code: pythonSnippet },
    otel: { label: 'External OTel / Collector', lang: 'bash', code: otelSnippet },
  };
  const activeSnippet = snippetByFramework[framework];

  const testRequestSnippet = `curl -i http://localhost:3001/health # replace 3001 with your app port`;

  // Never mark install/env/init/request/verify complete until real telemetry is verified in MongoDB.
  const steps = [
    { id: 'account', title: 'Create an account', done: hasAccount },
    { id: 'project', title: 'Create a project', done: hasProject },
    { id: 'api-key', title: 'Generate an API key', done: hasKey },
    { id: 'install', title: 'Install SDK or Collector', done: verifiedTelemetry },
    { id: 'env', title: 'Configure environment variables', done: verifiedTelemetry },
    { id: 'init', title: 'Add instrumentation code', done: verifiedTelemetry },
    { id: 'request', title: 'Send a test request', done: verifiedTelemetry },
    { id: 'verify', title: 'Verify your first trace appears', done: verifiedTelemetry },
  ];

  const completedCount = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-8 max-w-4xl">
      <header className="space-y-2 border-b border-line pb-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-[24px] font-semibold tracking-tight text-ink">
            Developer onboarding
          </h1>
          <span className="font-mono text-[13px] text-ink-secondary tabular-nums">
            {completedCount} / {steps.length} verified
          </span>
        </div>
        <p className="text-[14px] leading-relaxed text-ink-secondary max-w-2xl">
          Connect Node.js (<code className="font-mono text-ink">@ghost-request/node</code>), Python (
          <code className="font-mono text-ink">ghost-request</code>), or any OpenTelemetry language
          via OTLP/HTTP JSON and the bundled Collector. Steps remain unchecked until real data exists
          in MongoDB.
        </p>

        <div className="pt-2">
          <div className="h-1 w-full rounded-full bg-surface-elevated overflow-hidden">
            <div
              className="h-full bg-accent transition-all duration-200"
              style={{ width: `${(completedCount / steps.length) * 100}%` }}
            />
          </div>
        </div>
      </header>

      {/* Step 1: Account */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {hasAccount ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-status-ok shrink-0" />
            ) : (
              <Circle className="mt-0.5 h-5 w-5 text-ink-muted shrink-0" />
            )}
            <div>
              <p className="font-mono text-[12px] text-ink-muted">Step 1</p>
              <h2 className="text-[16px] font-semibold text-ink">Create an account</h2>
              <p className="text-[13.5px] text-ink-secondary">
                {hasAccount
                  ? 'Signed in to an authenticated Ghost Request account.'
                  : 'Register or sign in so projects, keys, and traces persist in MongoDB.'}
              </p>
            </div>
          </div>
          {!hasAccount && (
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/register')}>
              <span>Create account</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </section>

      {/* Step 2: Project */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {hasProject ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-status-ok shrink-0" />
            ) : (
              <Circle className="mt-0.5 h-5 w-5 text-ink-muted shrink-0" />
            )}
            <div>
              <p className="font-mono text-[12px] text-ink-muted">Step 2</p>
              <h2 className="text-[16px] font-semibold text-ink">Create a project</h2>
              <p className="text-[13.5px] text-ink-secondary">
                {hasProject && activeProject
                  ? `Active project: ${activeProject.name}`
                  : 'Create a project to isolate API keys, traces, errors, and alerts.'}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onNavigate('/projects')}>
            <span>Manage projects</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </section>

      {/* Step 3: API Key */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {hasKey ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-status-ok shrink-0" />
            ) : (
              <Circle className="mt-0.5 h-5 w-5 text-ink-muted shrink-0" />
            )}
            <div>
              <p className="font-mono text-[12px] text-ink-muted">Step 3</p>
              <h2 className="text-[16px] font-semibold text-ink">Generate an API key</h2>
              <p className="text-[13.5px] text-ink-secondary">
                {hasKey && activeKey
                  ? `Active key prefix: ${activeKey.prefix}...${activeKey.lastFour}`
                  : 'Generate a project-scoped ingestion key (shown once, hashed with Argon2id).'}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onNavigate('/api-keys')}>
            <span>Open API Keys</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </section>

      {/* Step 4: Install */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-3">
          {verifiedTelemetry ? (
            <CheckCircle2 className="h-5 w-5 text-status-ok shrink-0" />
          ) : (
            <Circle className="h-5 w-5 text-ink-muted shrink-0" />
          )}
          <div>
            <p className="font-mono text-[12px] text-ink-muted">Step 4</p>
            <h2 className="text-[16px] font-semibold text-ink">Install SDK or Collector</h2>
          </div>
        </div>
        <CodeBlock label="Terminal" language="bash" code={installSnippet} />
      </section>

      {/* Step 5: Env */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-3">
          {verifiedTelemetry ? (
            <CheckCircle2 className="h-5 w-5 text-status-ok shrink-0" />
          ) : (
            <Circle className="h-5 w-5 text-ink-muted shrink-0" />
          )}
          <div>
            <p className="font-mono text-[12px] text-ink-muted">Step 5</p>
            <h2 className="text-[16px] font-semibold text-ink">Configure environment variables</h2>
          </div>
        </div>
        <CodeBlock label=".env" language="bash" code={envSnippet} />
      </section>

      {/* Step 6: Init */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {verifiedTelemetry ? (
              <CheckCircle2 className="h-5 w-5 text-status-ok shrink-0" />
            ) : (
              <Circle className="h-5 w-5 text-ink-muted shrink-0" />
            )}
            <div>
              <p className="font-mono text-[12px] text-ink-muted">Step 6</p>
              <h2 className="text-[16px] font-semibold text-ink">Add SDK initialization code</h2>
            </div>
          </div>
          <div className="overflow-x-auto">
            <SegmentedTabs
              ariaLabel="SDK framework"
              size="sm"
              mono
              value={framework}
              onChange={setFramework}
              options={[
                { id: 'express', label: 'express' },
                { id: 'nestjs', label: 'nestjs' },
                { id: 'fastify', label: 'fastify' },
                { id: 'nextjs', label: 'nextjs' },
                { id: 'python', label: 'python' },
                { id: 'otel', label: 'otel/other' },
              ]}
            />
          </div>
        </div>
        <CodeBlock
          label={activeSnippet.label}
          language={activeSnippet.lang}
          code={activeSnippet.code}
        />
      </section>

      {/* Step 7: Test Request */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-3">
          {verifiedTelemetry ? (
            <CheckCircle2 className="h-5 w-5 text-status-ok shrink-0" />
          ) : (
            <Circle className="h-5 w-5 text-ink-muted shrink-0" />
          )}
          <div>
            <p className="font-mono text-[12px] text-ink-muted">Step 7</p>
            <h2 className="text-[16px] font-semibold text-ink">Send a test request</h2>
          </div>
        </div>
        <p className="text-[13.5px] text-ink-secondary">
          Hit a route in your instrumented Node.js app (default flush interval is 5s, or call{' '}
          <code className="font-mono text-ink">await ghost.flush()</code>).
        </p>
        <CodeBlock label="Terminal" language="bash" code={testRequestSnippet} />
      </section>

      {/* Step 8: Verify & Investigate */}
      <section className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            {verifiedTelemetry ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 text-status-ok shrink-0" />
            ) : (
              <Circle className="mt-0.5 h-5 w-5 text-ink-muted shrink-0" />
            )}
            <div>
              <p className="font-mono text-[12px] text-ink-muted">Step 8</p>
              <h2 className="text-[16px] font-semibold text-ink">
                Verify your first trace &amp; investigate
              </h2>
              <p className="text-[13.5px] text-ink-secondary mt-0.5">
                {!isAuthenticated
                  ? 'Sign in to check live telemetry status for your project.'
                  : verifiedTelemetry
                    ? `Connected — ${telemetryTraceCount} trace${telemetryTraceCount === 1 ? '' : 's'} received in MongoDB.`
                    : 'Waiting for first ingested trace in this project. Check your API key, endpoint URL, and flush interval.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isAuthenticated && activeProject && (
              <Button
                variant="secondary"
                size="sm"
                onClick={onCheckConnection}
                disabled={checkingConnection}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', checkingConnection && 'animate-spin')} />
                <span>{checkingConnection ? 'Checking…' : 'Check connection'}</span>
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={() => onNavigate('/traces')}>
              <span>Open Trace Explorer</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        {verifiedTelemetry && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/errors')}>
              Inspect Errors
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/analytics')}>
              View Analytics
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/docs')}>
              Read full docs
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
