import { useState, type FormEvent } from "react";
import { Check, Copy, Eye, EyeOff, KeyRound, Plus } from "lucide-react";
import { Button } from "../components/ui/Button";
import { CodeBlock } from "../components/ui/CodeBlock";
import { EmptyState } from "../components/ui/EmptyState";
import { ErrorBanner } from "../components/ui/ErrorBanner";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { PageHeader } from "../components/ui/PageHeader";
import { SegmentedTabs } from "../components/ui/SegmentedTabs";
import { SkeletonRows } from "../components/ui/Skeleton";
import { useClipboard } from "../hooks/useClipboard";
import {
  ApiClientError,
  type BackendApiKey,
  type BackendProject,
  type CreatedApiKeyResponse,
} from "../services/apiClient";
import { cn, formatDateShort, formatRelativeTime } from "../utils/format";

interface ApiKeysPageProps {
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  activeProject: BackendProject | null;
  keys: BackendApiKey[];
  onGenerateKey: (
    projectId: string,
    name?: string,
  ) => Promise<CreatedApiKeyResponse>;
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
  onRevokeKey,
  onRetry,
  onNavigate,
}: ApiKeysPageProps) {
  const { copy, copiedId } = useClipboard();
  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sdkFramework, setSdkFramework] = useState<"express" | "nestjs">(
    "express",
  );

  const [revealedSecret, setRevealedSecret] = useState<{
    name: string;
    secret: string;
  } | null>(null);
  const [secretVisible, setSecretVisible] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<BackendApiKey | null>(
    null,
  );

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
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate("/auth/login")}
            >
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
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate("/projects")}
            >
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
      );
      setCreateOpen(false);
      setKeyName("");
      setSecretVisible(false);
      setRevealedSecret({
        name: created.apiKey.name,
        secret: created.secretKey,
      });
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to generate API key.",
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
        err instanceof ApiClientError
          ? err.message
          : "Unable to revoke API key.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const maskedSecret = (secret: string) => {
    const head = secret.slice(0, 12);
    const tail = secret.slice(-4);
    return `${head}${"•".repeat(Math.max(12, secret.length - 16))}${tail}`;
  };

  const activeKeyCount = keys.filter((k) => k.status === "active").length;

  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : (process.env.APP_URL ?? "http://localhost:4000");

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

  return (
    <div className="space-y-8">
      <PageHeader
        title="API Keys & SDK"
        meta={`${activeProject.name} · ${activeKeyCount} active`}
        description="Project-scoped ingestion keys hashed with Argon2id, paired with quick SDK configuration."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate("/onboarding")}
            >
              Onboarding guide
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={activeProject.status === "archived"}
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
              <Button
                variant="primary"
                size="sm"
                onClick={() => setCreateOpen(true)}
              >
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
                  <th className="py-2.5 px-4 font-medium">Masked key</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium hidden lg:table-cell">
                    Last used
                  </th>
                  <th className="py-2.5 pl-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {keys.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-surface-hover/50 transition-colors"
                  >
                    <td className="py-3.5 pr-4 min-w-[180px]">
                      <p className="text-[13.5px] font-medium text-ink">
                        {item.name}
                      </p>
                      <p className="mt-0.5 text-[12px] text-ink-muted">
                        Created {formatDateShort(item.createdAt)}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-[12.5px] text-ink-secondary whitespace-nowrap">
                      {item.maskedKey}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 text-[12.5px] font-medium",
                          item.status === "active"
                            ? "text-status-ok"
                            : "text-ink-muted",
                        )}
                      >
                        <span
                          className={cn(
                            "h-1.5 w-1.5 rounded-full",
                            item.status === "active"
                              ? "bg-status-ok"
                              : "bg-line-strong",
                          )}
                          aria-hidden="true"
                        />
                        {item.status === "active" ? "Active" : "Revoked"}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-[12.5px] font-mono text-ink-muted tabular-nums hidden lg:table-cell whitespace-nowrap">
                      {formatRelativeTime(item.lastUsedAt)}
                    </td>
                    <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                      {item.status === "active" ? (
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
                      ) : (
                        <span className="text-[12px] text-ink-muted">
                          {item.revokedAt
                            ? `Revoked ${formatDateShort(item.revokedAt)}`
                            : "Inactive"}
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
            <h2 className="text-[14px] font-semibold text-ink">
              SDK quick integration
            </h2>
            <p className="text-[13px] text-ink-secondary">
              Pre-configured for{" "}
              <span className="font-mono text-ink">{activeProject.slug}</span>{" "}
              reading{" "}
              <code className="font-mono text-[12.5px] text-ink">
                GHOST_REQUEST_API_KEY
              </code>
              .
            </p>
          </div>
          <SegmentedTabs<"express" | "nestjs">
            ariaLabel="SDK framework"
            variant="underline"
            size="sm"
            value={sdkFramework}
            onChange={setSdkFramework}
            options={[
              { id: "express", label: "Express" },
              { id: "nestjs", label: "NestJS" },
            ]}
          />
        </div>

        <CodeBlock
          label={
            sdkFramework === "express" ? "src/server.ts" : "src/app.module.ts"
          }
          language="typescript"
          code={sdkFramework === "express" ? expressSnippet : nestSnippet}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-ink-muted">
          <span>
            Ingest endpoint:{" "}
            <code className="font-mono text-ink-secondary">
              {origin}/api/v1/ingest/events
            </code>
          </span>
          <button
            type="button"
            onClick={() => onNavigate("/docs?section=sdk")}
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
            placeholder="Production API server"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            disabled={isSubmitting}
            autoFocus
          />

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
              {isSubmitting ? "Generating…" : "Generate key"}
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
            <p className="text-[13px] font-medium text-ink">
              {revealedSecret.name}
            </p>

            <div className="flex items-center gap-2 rounded-md border border-line bg-canvas px-3 py-2.5">
              <code className="flex-1 min-w-0 truncate font-mono text-[12.5px] text-ink select-all">
                {secretVisible
                  ? revealedSecret.secret
                  : maskedSecret(revealedSecret.secret)}
              </code>
              <button
                type="button"
                onClick={() => setSecretVisible((prev) => !prev)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-surface-hover hover:text-ink shrink-0 cursor-pointer"
                aria-label={
                  secretVisible ? "Hide secret key" : "Reveal secret key"
                }
              >
                {secretVisible ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => copy(revealedSecret.secret, "reveal-key")}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink shrink-0 cursor-pointer"
              >
                {copiedId === "reveal-key" ? (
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
        description={`"${confirmRevoke?.name ?? ""}" will immediately become invalid and cannot be reactivated.`}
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
          <Button
            variant="danger"
            disabled={isSubmitting}
            onClick={handleConfirmRevoke}
          >
            {isSubmitting ? "Revoking…" : "Revoke key"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
