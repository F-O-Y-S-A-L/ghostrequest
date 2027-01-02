import { useState, type FormEvent } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Plus } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { CodeBlock } from '../components/ui/CodeBlock';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { SkeletonRows } from '../components/ui/Skeleton';
import { useClipboard } from '../hooks/useClipboard';
import {
  ApiClientError,
  getApiOrigin,
  type ApiKeyEnvironment,
  type BackendApiKey,
  type BackendProject,
  type CreatedApiKeyResponse,
} from '../services/apiClient';
import { cn, formatDateShort, formatRelativeTime } from '../utils/format';

interface ApiKeysPageProps {
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  activeProject: BackendProject | null;
  keys: BackendApiKey[];
  onGenerateKey: (
    projectId: string,
    name?: string,
    environment?: ApiKeyEnvironment,
  ) => Promise<CreatedApiKeyResponse>;
  onRotateKey?: (projectId: string, keyId: string) => Promise<{ revokedKey: BackendApiKey; newKey: CreatedApiKeyResponse }>;
  onRevokeKey: (projectId: string, keyId: string) => Promise<void>;
  onRetry: () => void;
  onNavigate: (path: string) => void;
}

export function ApiKeysPage({
  isAuthenticated,
  isLoading,
  error,
  activeProject,
  keys,
  onGenerateKey,
  onRotateKey,
  onRevokeKey,
  onRetry,
  onNavigate,
}: ApiKeysPageProps) {
  const { copy, copiedId } = useClipboard();
  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyEnvironment, setKeyEnvironment] = useState<ApiKeyEnvironment>('development');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sdkFramework, setSdkFramework] = useState<'express' | 'nestjs' | 'python' | 'otel'>('express');

  const [revealedSecret, setRevealedSecret] = useState<{
    name: string;
    secret: string;
  } | null>(null);
  const [secretVisible, setSecretVisible] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<BackendApiKey | null>(null);

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="API Keys & SDK"
          description="Sign in to generate scoped project API keys and copy your SDK configuration."
        />
        <EmptyState
          icon={<KeyRound className="h-5 w-5" />}
          title="Authentication required"
          description="API keys are cryptographically generated and stored as Argon2id hashes on the backend."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  if (!activeProject) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="API Keys & SDK"
          description="Select a project to manage ingestion keys and copy integration snippets."
        />
        <EmptyState
          icon={<KeyRound className="h-5 w-5" />}
          title="Select or create a project"
          description="API keys are scoped to a specific project and owner."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/projects')}>
              Go to Projects
            </Button>
          }
        />
      </div>
    );
  }

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const created = await onGenerateKey(
        activeProject.id,
        keyName.trim() || undefined,
        keyEnvironment,
      );
      setCreateOpen(false);
      setKeyName('');
      setKeyEnvironment('development');
      setSecretVisible(false);
      setRevealedSecret({
        name: created.apiKey.name,
        secret: created.secretKey,
      });
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Unable to generate API key.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!confirmRevoke) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onRevokeKey(activeProject.id, confirmRevoke.id);
      setConfirmRevoke(null);
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Unable to revoke API key.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const maskedSecret = (secret: string) => {
    const head = secret.slice(0, 12);
    const tail = secret.slice(-4);
    return `${head}${'•'.repeat(Math.max(12, secret.length - 16))}${tail}`;
  };

  const activeKeyCount = keys.filter((k) => k.status === 'active').length;
  let origin = '<GHOST_REQUEST_ENDPOINT>';
  try {
    origin = getApiOrigin();
  } catch {
    // Keep placeholder when VITE_API_BASE_URL is not configured in preview.
  }

  const expressSnippet = `import express from 'express';
import {
  GhostRequest,
  ghostExpressMiddleware,
  ghostExpressErrorMiddleware,
} from '@ghost-request/node';

export const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: '${origin}',
  serviceName: '${activeProject.slug}',
  environment: process.env.NODE_ENV ?? 'development',
});

const app = express();
app.use(ghostExpressMiddleware(ghost));
// ...routes
app.use(ghostExpressErrorMiddleware(ghost));`;

  const nestSnippet = `import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import {
  GhostRequest,
  GhostRequestLifecycle,
  createGhostNestMiddleware,
} from '@ghost-request/node/nestjs';

const ghost = new GhostRequest({
  apiKey: process.env.GHOST_REQUEST_API_KEY!,
  endpoint: '${origin}',
  serviceName: '${activeProject.slug}',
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

  const pythonSnippet = `import os
from ghost_request import (
    GhostRequestClient,
    GhostRequestConfig,
    GhostRequestWSGIMiddleware,
)

client = GhostRequestClient(
    GhostRequestConfig(
        api_key=os.environ["GHOST_REQUEST_API_KEY"],
        endpoint="${origin}",
        service_name="${activeProject.slug}",
        environment=os.getenv("APP_ENV", "production"),
    )
)

with client.start_span("orders.create"):
    client.capture_log("info", "Order created")

# Flask / Django / Gunicorn: app = GhostRequestWSGIMiddleware(app, client)
client.shutdown()`;

  const otelSnippet = `# OTLP/HTTP JSON only (binary protobuf and gRPC are not enabled yet)
export OTEL_EXPORTER_OTLP_ENDPOINT="${origin}/api/v1/otel"
export OTEL_EXPORTER_OTLP_HEADERS="x-api-key=\${GHOST_REQUEST_API_KEY}"
export OTEL_EXPORTER_OTLP_PROTOCOL="http/json"

# Supported endpoints:
# POST ${origin}/api/v1/otel/v1/traces
# POST ${origin}/api/v1/otel/v1/metrics
# POST ${origin}/api/v1/otel/v1/logs`;

  return (
    <div className="space-y-8">
      <PageHeader
        title="API Keys & SDK"
        meta={`${activeProject.name} · ${activeKeyCount} active`}
        description="Project-scoped ingestion keys hashed with Argon2id, paired with quick SDK configuration."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/onboarding')}>
              Onboarding guide
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={activeProject.status === 'archived'}
              onClick={() => {
                setSubmitError(null);
                setCreateOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Generate key</span>
            </Button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-ink">Project keys</h2>
          <span className="text-[12.5px] font-mono tabular-nums text-ink-muted">
            {activeKeyCount} active / {keys.length} total
          </span>
        </div>

        {isLoading ? (
          <div className="border-t border-b border-line">
            <SkeletonRows rows={4} columns={5} />
          </div>
        ) : keys.length === 0 ? (
          <EmptyState
            icon={<KeyRound className="h-5 w-5" />}
            title="No API keys for this project"
            description="Generate a scoped API key to authenticate @ghost-request/node ingestion requests."
            action={
              <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                Generate first key
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto border-t border-b border-line">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                  <th className="py-2.5 pr-4 font-medium">Name</th>
                  <th className="py-2.5 px-4 font-medium">Environment</th>
                  <th className="py-2.5 px-4 font-medium">Masked key</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium hidden lg:table-cell">Last used</th>
                  <th className="py-2.5 pl-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {keys.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-hover/50 transition-colors">
                    <td className="py-3.5 pr-4 min-w-45">
                      <p className="text-[13.5px] font-medium text-ink">{item.name}</p>
                      <p className="mt-0.5 text-[12px] text-ink-muted">
                        Created {formatDateShort(item.createdAt)}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[12px] whitespace-nowrap">
                      {item.environment ? (
                        <span className="text-ink-secondary">{item.environment}</span>
                      ) : (
                        <span className="text-ink-muted">unscoped (legacy)</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[12.5px] text-ink-secondary whitespace-nowrap">
                      {item.maskedKey}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 text-[12.5px] font-medium',
                          item.status === 'active' ? 'text-status-ok' : 'text-ink-muted',
                        )}
                      >
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            item.status === 'active' ? 'bg-status-ok' : 'bg-line-strong',
                          )}
                          aria-hidden="true"
                        />
                        {item.status === 'active' ? 'Active' : 'Revoked'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-[12.5px] font-mono text-ink-muted tabular-nums hidden lg:table-cell whitespace-nowrap">
                      {formatRelativeTime(item.lastUsedAt)}
                    </td>
                    <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                      {item.status === 'active' ? (
                        <div className="inline-flex items-center gap-1.5">
                          {onRotateKey && (
                            <button
                              type="button"
                              onClick={async () => {
                                setSubmitError(null);
                                try {
                                  const res = await onRotateKey(activeProject.id, item.id);
                                  setSecretVisible(false);
                                  setRevealedSecret({
                                    name: `${res.newKey.apiKey.name} (rotated)`,
                                    secret: res.newKey.secretKey,
                                  });
                                } catch (err) {
                                  setSubmitError(
                                    err instanceof ApiClientError
                                      ? err.message
                                      : 'Unable to rotate API key.',
                                  );
                                }
                              }}
                              className="rounded-md px-2 py-1 text-[12.5px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer"
                            >
                              Rotate
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSubmitError(null);
                              setConfirmRevoke(item);
                            }}
                            className="rounded-md px-2 py-1 text-[12.5px] font-medium text-status-err hover:bg-status-err-bg transition-colors cursor-pointer"
                          >
                            Revoke
                          </button>
                        </div>
                      ) : (
                        <span className="text-[12px] text-ink-muted">
                          {item.revokedAt ? `Revoked ${formatDateShort(item.revokedAt)}` : 'Inactive'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-4 pt-2">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-0">
          <div className="pb-3 space-y-0.5">
            <h2 className="text-[14px] font-semibold text-ink">SDK quick integration</h2>
            <p className="text-[13px] text-ink-secondary">
              Pre-configured for <span className="font-mono text-ink">{activeProject.slug}</span>{' '}
              reading <code className="font-mono text-[12.5px] text-ink">GHOST_REQUEST_API_KEY</code>.
            </p>
          </div>
          <SegmentedTabs
            ariaLabel="SDK framework"
            variant="underline"
            size="sm"
            value={sdkFramework}
            onChange={setSdkFramework}
            options={[
              { id: 'express', label: 'Express' },
              { id: 'nestjs', label: 'NestJS' },
              { id: 'python', label: 'Python SDK' },
              { id: 'otel', label: 'OpenTelemetry' },
            ]}
          />
        </div>

        <CodeBlock
          label={
            sdkFramework === 'express'
              ? 'src/server.ts'
              : sdkFramework === 'nestjs'
                ? 'src/app.module.ts'
                : sdkFramework === 'python'
                  ? 'app.py'
                  : 'otlp-http-json.sh'
          }
          language={
            sdkFramework === 'python'
              ? 'python'
              : sdkFramework === 'otel'
                ? 'bash'
                : 'typescript'
          }
          code={
            sdkFramework === 'express'
              ? expressSnippet
              : sdkFramework === 'nestjs'
                ? nestSnippet
                : sdkFramework === 'python'
                  ? pythonSnippet
                  : otelSnippet
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-ink-muted">
          <span>
            Ingest endpoint:{' '}
            <code className="font-mono text-ink-secondary">{origin}/api/v1/ingest/events</code>
          </span>
          <button
            type="button"
            onClick={() => onNavigate('/docs?section=sdk')}
            className="text-accent font-medium hover:underline cursor-pointer"
          >
            Read full SDK guide
          </button>
        </div>
      </section>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Generate API key"
        description={`Create a new key scoped to ${activeProject.name}.`}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Key name (optional)"
            placeholder="Staging API server"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            disabled={isSubmitting}
            autoFocus
          />

          <div className="space-y-1.5">
            <label htmlFor="api-key-environment" className="text-[13px] font-medium text-ink">
              Environment
            </label>
            <Select
              id="api-key-environment"
              value={keyEnvironment}
              onChange={(e) => setKeyEnvironment(e.target.value as ApiKeyEnvironment)}
              disabled={isSubmitting}
            >
              <option value="development">development</option>
              <option value="staging">staging</option>
              <option value="production">production</option>
            </Select>
            <p className="text-[12px] text-ink-muted">
              Telemetry ingested with this key is attributed to this environment.
            </p>
          </div>

          {submitError && (
            <div
              role="alert"
              className="rounded-md border border-status-err/30 bg-status-err-bg px-3 py-2 text-[12.5px] text-status-err"
            >
              {submitError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Generating…' : 'Generate key'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(revealedSecret)}
        onClose={() => {
          setRevealedSecret(null);
          setSecretVisible(false);
        }}
        title="Store your new API key"
        description="This full secret key is shown only once. After closing this dialog, only its masked prefix and last four characters remain visible."
      >
        {revealedSecret && (
          <div className="space-y-4">
            <p className="text-[13px] font-medium text-ink">{revealedSecret.name}</p>

            <div className="flex items-center gap-2 rounded-md border border-line bg-canvas px-3 py-2.5">
              <code className="flex-1 min-w-0 truncate font-mono text-[12.5px] text-ink select-all">
                {secretVisible ? revealedSecret.secret : maskedSecret(revealedSecret.secret)}
              </code>
              <button
                type="button"
                onClick={() => setSecretVisible((prev) => !prev)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink shrink-0 cursor-pointer"
                aria-label={secretVisible ? 'Hide secret key' : 'Reveal secret key'}
              >
                {secretVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => copy(revealedSecret.secret, 'reveal-key')}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink shrink-0 cursor-pointer"
              >
                {copiedId === 'reveal-key' ? (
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

            <div className="flex justify-end pt-1">
              <Button
                variant="primary"
                onClick={() => {
                  setRevealedSecret(null);
                  setSecretVisible(false);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(confirmRevoke)}
        onClose={() => setConfirmRevoke(null)}
        title="Revoke API key?"
        description={`"${confirmRevoke?.name ?? ''}" will immediately become invalid and cannot be reactivated.`}
      >
        {submitError && (
          <div className="mb-3 rounded-md border border-status-err/30 bg-status-err-bg px-3 py-2 text-[12.5px] text-status-err">
            {submitError}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => setConfirmRevoke(null)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={isSubmitting} onClick={handleConfirmRevoke}>
            {isSubmitting ? 'Revoking…' : 'Revoke key'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
