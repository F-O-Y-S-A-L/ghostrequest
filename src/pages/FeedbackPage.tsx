import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MessageSquare, Shield } from "lucide-react";
import { Button } from "../components/ui/Button";
import { EmptyState } from "../components/ui/EmptyState";
import { Input, Select, Textarea } from "../components/ui/Input";
import { PageHeader } from "../components/ui/PageHeader";
import { SegmentedTabs } from "../components/ui/SegmentedTabs";
import { SkeletonRows } from "../components/ui/Skeleton";
import {
  ApiClientError,
  feedbackApi,
  type BackendFeedback,
  type FeedbackCategory,
  type FeedbackStatus,
} from "../services/apiClient";
import type { Project } from "../types";
import { cn, formatDateShort } from "../utils/format";

interface FeedbackPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  projects: Project[];
  onNotify: (
    title: string,
    description?: string,
    tone?: "neutral" | "success" | "error",
  ) => void;
  onNavigate: (path: string) => void;
}

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  bug: "Bug report",
  feature: "Feature request",
  general: "General feedback",
};

const STATUS_STYLES: Record<FeedbackStatus, string> = {
  open: "text-accent",
  reviewing: "text-amber-400",
  closed: "text-status-ok",
};

export function FeedbackPage({
  isAuthenticated,
  activeProject,
  projects,
  onNotify,
  onNavigate,
}: FeedbackPageProps) {
  const [category, setCategory] = useState<FeedbackCategory>("bug");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    activeProject?.id ?? "",
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [myItems, setMyItems] = useState<BackendFeedback[]>([]);
  const [loadingMine, setLoadingMine] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [isAdmin, setIsAdmin] = useState(false);
  const [adminItems, setAdminItems] = useState<BackendFeedback[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(false);
  const [activeTab, setActiveTab] = useState<"submit" | "history" | "admin">(
    "submit",
  );

  useEffect(() => {
    setSelectedProjectId((prev) => prev || activeProject?.id || "");
  }, [activeProject]);

  const loadMine = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingMine(true);
    setListError(null);
    try {
      const res = await feedbackApi.listMine({ limit: 50 });
      setMyItems(res.items);
    } catch (err) {
      setListError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to load feedback history.",
      );
    } finally {
      setLoadingMine(false);
    }
  }, [isAuthenticated]);

  const loadCapabilitiesAndAdmin = useCallback(async () => {
    if (!isAuthenticated) {
      setIsAdmin(false);
      setAdminItems([]);
      return;
    }
    try {
      const caps = await feedbackApi.capabilities();
      setIsAdmin(caps.isAdmin);
      if (caps.isAdmin) {
        setLoadingAdmin(true);
        const res = await feedbackApi.listAdmin({ limit: 50 });
        setAdminItems(res.items);
      }
    } catch {
      setIsAdmin(false);
    } finally {
      setLoadingAdmin(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadMine();
    void loadCapabilitiesAndAdmin();
  }, [loadMine, loadCapabilitiesAndAdmin]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      setFormError("Enter a short title (at least 3 characters).");
      return;
    }
    if (description.trim().length < 10) {
      setFormError("Describe the issue or request in at least 10 characters.");
      return;
    }

    setFormError(null);
    setSubmitting(true);
    try {
      const created = await feedbackApi.submit({
        category,
        title: title.trim(),
        description: description.trim(),
        projectId: selectedProjectId || undefined,
      });
      setMyItems((prev) => [created, ...prev]);
      if (isAdmin) {
        setAdminItems((prev) => [created, ...prev]);
      }
      setTitle("");
      setDescription("");
      setActiveTab("history");
      onNotify(
        "Feedback submitted",
        "Thank you for helping improve the Ghost Request beta.",
        "success",
      );
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to submit feedback.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusUpdate = async (id: string, status: FeedbackStatus) => {
    try {
      const updated = await feedbackApi.updateAdminStatus(id, status);
      setAdminItems((prev) =>
        prev.map((item) => (item.id === id ? updated : item)),
      );
      setMyItems((prev) =>
        prev.map((item) => (item.id === id ? updated : item)),
      );
      onNotify("Status updated", `Marked feedback as ${status}.`, "success");
    } catch (err) {
      onNotify(
        "Update failed",
        err instanceof ApiClientError
          ? err.message
          : "Unable to update status.",
        "error",
      );
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6 max-w-3xl">
        <header className="space-y-1 border-b border-line pb-5">
          <h1 className="text-[24px] font-semibold tracking-tight text-ink">
            Beta feedback
          </h1>
          <p className="text-[13.5px] text-ink-secondary">
            Report bugs, request features, or share notes about the Ghost
            Request beta.
          </p>
        </header>
        <EmptyState
          icon={<MessageSquare className="h-5 w-5" />}
          title="Sign in to send feedback"
          description="Feedback submissions are authenticated and scoped strictly to your account so only you (and authorized beta admins) can view them."
          action={
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate("/auth/login")}
            >
              Sign in
            </Button>
          }
          secondaryAction={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate("/docs")}
            >
              Read documentation
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Beta feedback"
        description="Send bug reports, feature requests, or general feedback directly to the Ghost Request beta queue."
      />

      <SegmentedTabs<"submit" | "history" | "admin">
        ariaLabel="Feedback views"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { id: "submit", label: "Submit" },
          { id: "history", label: "My submissions", count: myItems.length },
          ...(isAdmin
            ? [
                {
                  id: "admin" as const,
                  label: "Admin queue",
                  count: adminItems.length,
                },
              ]
            : []),
        ]}
      />

      {activeTab === "submit" && (
        <form
          onSubmit={handleSubmit}
          className="rounded-lg border border-line bg-surface p-5 sm:p-6 space-y-5"
        >
          <div className="rounded-md border border-line bg-canvas px-4 py-3 text-[12.5px] text-ink-secondary leading-relaxed">
            Do not paste passwords, API keys, authorization tokens, or sensitive
            customer payloads. Ghost Request automatically redacts{" "}
            <code className="font-mono text-ink">gr_...</code> keys and Bearer
            tokens before storing feedback.
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
            >
              <option value="bug">Bug report</option>
              <option value="feature">Feature request</option>
              <option value="general">General feedback</option>
            </Select>

            <Select
              label="Related project (optional)"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
            >
              <option value="">None / General workspace</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>

          <Input
            label="Title"
            placeholder="Brief summary of the bug or request"
            maxLength={140}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={submitting}
          />

          <Textarea
            label="Description"
            placeholder="Include steps to reproduce, expected behavior, and observed behavior."
            rows={5}
            maxLength={4000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={submitting}
          />

          {formError && (
            <div
              role="alert"
              className="rounded-md border border-status-err/40 bg-status-err-bg px-3.5 py-2.5 text-[12.5px] text-status-err"
            >
              {formError}
            </div>
          )}

          <div className="flex justify-end border-t border-line pt-4">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={submitting}
            >
              {submitting ? "Submitting…" : "Submit feedback"}
            </Button>
          </div>
        </form>
      )}

      {activeTab === "history" && (
        <div className="space-y-4">
          {listError && (
            <div
              role="alert"
              className="rounded-md border border-status-err/40 bg-status-err-bg px-4 py-3 text-[13px] text-status-err"
            >
              {listError}
            </div>
          )}
          {loadingMine ? (
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              <SkeletonRows rows={3} columns={4} />
            </div>
          ) : myItems.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-5 w-5" />}
              title="No feedback submitted yet"
              description="Any bug reports or feature requests you send will appear here with their current review status."
              action={
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setActiveTab("submit")}
                >
                  Submit feedback
                </Button>
              }
            />
          ) : (
            <div className="overflow-hidden rounded-lg border border-line bg-surface divide-y divide-line">
              {myItems.map((item) => (
                <article key={item.id} className="p-4 sm:p-5 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-[14.5px] font-semibold text-ink">
                      {item.title}
                    </h2>
                    <span
                      className={cn(
                        "text-[12px] font-mono capitalize",
                        STATUS_STYLES[item.status],
                      )}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="text-[13px] text-ink-secondary whitespace-pre-wrap break-words">
                    {item.description}
                  </p>
                  <p className="text-[12px] font-mono text-ink-muted">
                    {CATEGORY_LABELS[item.category]} · {item.appVersion} ·{" "}
                    {formatDateShort(item.createdAt)}
                  </p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "admin" && isAdmin && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-[12.5px] text-ink-secondary">
            <Shield className="h-4 w-4 text-accent" />
            <span>
              Visible only to accounts listed in{" "}
              <code className="font-mono text-ink">BETA_ADMIN_EMAILS</code>.
            </span>
          </div>
          {loadingAdmin ? (
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              <SkeletonRows rows={3} columns={4} />
            </div>
          ) : adminItems.length === 0 ? (
            <EmptyState
              icon={<Shield className="h-5 w-5" />}
              title="Beta queue is empty"
              description="Submitted feedback entries from beta testers will appear here."
            />
          ) : (
            <div className="overflow-hidden rounded-lg border border-line bg-surface divide-y divide-line">
              {adminItems.map((item) => (
                <article key={item.id} className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <h2 className="text-[14.5px] font-semibold text-ink">
                        {item.title}
                      </h2>
                      <p className="text-[12px] font-mono text-ink-muted">
                        {CATEGORY_LABELS[item.category]} · User{" "}
                        {item.userId.slice(-6)} · {item.appVersion} ·{" "}
                        {formatDateShort(item.createdAt)}
                      </p>
                    </div>
                    <select
                      aria-label={`Status for ${item.title}`}
                      value={item.status}
                      onChange={(e) =>
                        void handleStatusUpdate(
                          item.id,
                          e.target.value as FeedbackStatus,
                        )
                      }
                      className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
                    >
                      <option value="open">open</option>
                      <option value="reviewing">reviewing</option>
                      <option value="closed">closed</option>
                    </select>
                  </div>
                  <p className="text-[13px] text-ink-secondary whitespace-pre-wrap break-words">
                    {item.description}
                  </p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
