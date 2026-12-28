import { useState } from "react";
import { ArrowRight, CheckCircle2, Circle, RefreshCw } from "lucide-react";
import { Button } from "../components/ui/Button";
import { CodeBlock } from "../components/ui/CodeBlock";
import { SegmentedTabs } from "../components/ui/SegmentedTabs";
import type { ApiKey, Project } from "../types";
import { cn } from "../utils/format";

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

type FrameworkTab = "express" | "nestjs";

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
  const [framework, setFramework] = useState<FrameworkTab>("express");

  const projectSlug = activeProject?.slug ?? "my-api";
  const activeKey = projectApiKeys.find((k) => k.status === "active");
  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "http://localhost:4000";

  const hasAccount = isAuthenticated;
  const hasProject = isAuthenticated && Boolean(activeProject);
  const hasKey = isAuthenticated && Boolean(activeKey);
  const verifiedTelemetry = isAuthenticated && hasReceivedTelemetry;

  const installSnippet = `# During beta (before npm publication):
npm --prefix packages/sdk-node run build
npm pack ./packages/sdk-node
npm install ./ghost-request-node-0.1.0.tgz

# After @ghost-request/node is published to npm:
# npm install @ghost-request/node`;

  const envSnippet = `GHOST_REQUEST_API_KEY="${activeKey ? `${activeKey.prefix}...${activeKey.lastFour} (paste full key shown once at creation)` : "gr_xxxxxxxx_your_secret_key"}"
GHOST_REQUEST_ENDPOINT="${origin}"
NODE_ENV="development"`;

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
  environment: process.env.NODE_ENV ?? 'development',
});

const app = express();
app.use(ghostExpressMiddleware(ghost));

app.get('/health', async (_req, res) => {
  await ghost.trace('db.ping', async () => ({ ok: true }), { eventType: 'db.query' });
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

  const API_BASE_URL = process.env.API_BASE_URL ?? "http://localhost:3001";

  const testRequestSnippet = `curl -i ${API_BASE_URL}/health`;

  // Never mark install/env/init/request/verify complete until real telemetry is verified in MongoDB.
  const steps = [
    { id: "account", title: "Create an account", done: hasAccount },
    { id: "project", title: "Create a project", done: hasProject },
    { id: "api-key", title: "Generate an API key", done: hasKey },
    {
      id: "install",
      title: "Install the Node.js SDK",
      done: verifiedTelemetry,
    },
    {
      id: "env",
      title: "Configure environment variables",
      done: verifiedTelemetry,
    },
    {
      id: "init",
      title: "Add SDK initialization code",
      done: verifiedTelemetry,
    },
    { id: "request", title: "Send a test request", done: verifiedTelemetry },
    {
      id: "verify",
      title: "Verify your first trace appears",
      done: verifiedTelemetry,
    },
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
          Connect a real Node.js service using{" "}
          <code className="font-mono text-ink">@ghost-request/node</code>. Steps
          remain unchecked until real data exists in your account and MongoDB.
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
              <h2 className="text-[16px] font-semibold text-ink">
                Create an account
              </h2>
              <p className="text-[13.5px] text-ink-secondary">
                {hasAccount
                  ? "Signed in to an authenticated Ghost Request account."
                  : "Register or sign in so projects, keys, and traces persist in MongoDB."}
              </p>
            </div>
          </div>
          {!hasAccount && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate("/auth/register")}
            >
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
              <h2 className="text-[16px] font-semibold text-ink">
                Create a project
              </h2>
              <p className="text-[13.5px] text-ink-secondary">
                {hasProject && activeProject
                  ? `Active project: ${activeProject.name}`
                  : "Create a project to isolate API keys, traces, errors, and alerts."}
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onNavigate("/projects")}
          >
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
              <h2 className="text-[16px] font-semibold text-ink">
                Generate an API key
              </h2>
              <p className="text-[13.5px] text-ink-secondary">
                {hasKey && activeKey
                  ? `Active key prefix: ${activeKey.prefix}...${activeKey.lastFour}`
                  : "Generate a project-scoped ingestion key (shown once, hashed with Argon2id)."}
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onNavigate("/api-keys")}
          >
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
            <h2 className="text-[16px] font-semibold text-ink">
              Install the Node.js SDK
            </h2>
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
            <h2 className="text-[16px] font-semibold text-ink">
              Configure environment variables
            </h2>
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
              <h2 className="text-[16px] font-semibold text-ink">
                Add SDK initialization code
              </h2>
            </div>
          </div>
          <SegmentedTabs<"express" | "nestjs">
            ariaLabel="SDK framework"
            size="sm"
            mono
            value={framework}
            onChange={setFramework}
            options={[
              { id: "express", label: "express" },
              { id: "nestjs", label: "nestjs" },
            ]}
          />
        </div>
        <CodeBlock
          label={
            framework === "express" ? "src/server.ts" : "src/app.module.ts"
          }
          language="typescript"
          code={framework === "express" ? expressSnippet : nestSnippet}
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
            <h2 className="text-[16px] font-semibold text-ink">
              Send a test request
            </h2>
          </div>
        </div>
        <p className="text-[13.5px] text-ink-secondary">
          Hit a route in your instrumented Node.js app (default flush interval
          is 5s, or call{" "}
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
                  ? "Sign in to check live telemetry status for your project."
                  : verifiedTelemetry
                    ? `Connected — ${telemetryTraceCount} trace${telemetryTraceCount === 1 ? "" : "s"} received in MongoDB.`
                    : "Waiting for first ingested trace in this project. Check your API key, endpoint URL, and flush interval."}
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
                <RefreshCw
                  className={cn(
                    "h-3.5 w-3.5",
                    checkingConnection && "animate-spin",
                  )}
                />
                <span>
                  {checkingConnection ? "Checking…" : "Check connection"}
                </span>
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate("/traces")}
            >
              <span>Open Trace Explorer</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        {verifiedTelemetry && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate("/errors")}
            >
              Inspect Errors
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate("/analytics")}
            >
              View Analytics
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onNavigate("/docs")}
            >
              Read full docs
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
