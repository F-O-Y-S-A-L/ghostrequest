import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  EVENT_TYPE_LABEL,
  SpanTimeline,
} from "../components/trace/SpanTimeline";
import { Button } from "../components/ui/Button";
import { CodeBlock } from "../components/ui/CodeBlock";
import { EmptyState } from "../components/ui/EmptyState";
import { ErrorBanner } from "../components/ui/ErrorBanner";
import { MethodText, StatusText } from "../components/ui/HttpText";
import { RelativeTime } from "../components/ui/RelativeTime";
import { SegmentedTabs } from "../components/ui/SegmentedTabs";
import { SkeletonRows } from "../components/ui/Skeleton";
import { useClipboard } from "../hooks/useClipboard";
import {
  ApiClientError,
  tracesApi,
  type BackendSpan,
  type BackendTrace,
  type TraceDetailResponse,
} from "../services/apiClient";
import type {
  HttpMethod,
  Project,
  StatusFilter,
  TableDensity,
  Trace,
  TraceTimeRange,
} from "../types";
import {
  TRACE_TIME_RANGE_WINDOW_MS,
  cn,
  formatDuration,
  formatTimestamp,
} from "../utils/format";

interface TraceExplorerPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment: string;
  availableServices: string[];
  availableEnvironments: string[];
  initialServiceName?: string;
  previewTraces: Trace[];
  density: TableDensity;
  timezone: "UTC" | "local";
  showPreviewData: boolean;
  onEnablePreviewData: () => void;
  onNavigate: (path: string) => void;
}

type RangeOption = Exclude<TraceTimeRange, "custom"> | "all";
type SortBy = "startedAt" | "duration" | "eventCount" | "errorCount";
type DurationPreset = "all" | "fast" | "medium" | "slow" | "very-slow";
type InspectorTab = "summary" | "request" | "response" | "error" | "metadata";
type RefreshMode = "live" | "10s" | "30s" | "1m" | "manual";

const DURATION_RANGES: Record<
  DurationPreset,
  { minDuration?: number; maxDuration?: number }
> = {
  all: {},
  fast: { maxDuration: 100 },
  medium: { minDuration: 100, maxDuration: 500 },
  slow: { minDuration: 500, maxDuration: 1000 },
  "very-slow": { minDuration: 1000 },
};

const PAGE_LIMIT = 20;

function mapPreviewKindToEventType(
  kind: Trace["spans"][number]["kind"],
): BackendSpan["eventType"] {
  if (kind === "http") return "http.request";
  if (kind === "external") return "http.client";
  if (kind === "db") return "db.query";
  if (kind === "cache") return "cache.op";
  if (kind === "middleware") return "middleware";
  return "custom";
}

function previewTraceToDetail(trace: Trace): TraceDetailResponse {
  const baseMs = new Date(trace.timestamp).getTime();
  const spans: BackendSpan[] = trace.spans.map((sp) => {
    const startIso = new Date(baseMs + sp.startOffsetMs).toISOString();
    const endIso = new Date(
      baseMs + sp.startOffsetMs + sp.durationMs,
    ).toISOString();
    const isRoot = !sp.parentId;
    return {
      id: sp.id,
      schemaVersion: "1.0",
      eventId: sp.id,
      projectId: trace.projectId,
      traceId: trace.id,
      spanId: sp.id,
      parentSpanId: sp.parentId,
      serviceName: trace.projectId.replace("proj_", "") + "-service",
      environment: trace.environment,
      eventType: mapPreviewKindToEventType(sp.kind),
      operationName: sp.name,
      status: sp.status,
      startedAt: startIso,
      completedAt: endIso,
      duration: sp.durationMs,
      request: isRoot
        ? { method: trace.method, route: trace.routePattern, url: trace.path }
        : null,
      response: isRoot
        ? {
            statusCode: trace.statusCode,
            outcome:
              trace.statusCode >= 500
                ? "server_error"
                : trace.statusCode >= 400
                  ? "client_error"
                  : "success",
            duration: trace.durationMs,
          }
        : null,
      error:
        sp.status === "error" && trace.error
          ? {
              name: trace.error.name,
              message: trace.error.message,
              stackTrace: trace.error.stack.join("\n"),
            }
          : null,
      metadata: sp.attributes,
    };
  });

  const backendTrace: BackendTrace = {
    id: trace.id,
    projectId: trace.projectId,
    traceId: trace.id,
    serviceName: trace.projectId.replace("proj_", "") + "-service",
    environment: trace.environment,
    operationName: trace.path,
    httpMethod: trace.method,
    statusCode: trace.statusCode,
    status: trace.statusCode >= 500 || Boolean(trace.error) ? "error" : "ok",
    startedAt: trace.timestamp,
    completedAt: new Date(baseMs + trace.durationMs).toISOString(),
    duration: trace.durationMs,
    eventCount: trace.spans.length,
    errorCount: trace.spans.filter((s) => s.status === "error").length,
    createdAt: trace.timestamp,
  };

  return { trace: backendTrace, spans };
}

export function TraceExplorerPage({
  isAuthenticated,
  activeProject,
  activeEnvironment,
  availableServices,
  availableEnvironments,
  initialServiceName,
  previewTraces,
  density,
  timezone,
  showPreviewData,
  onEnablePreviewData,
  onNavigate,
}: TraceExplorerPageProps) {
  const { copy, copiedId } = useClipboard();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [method, setMethod] = useState<HttpMethod | "ALL">("ALL");
  const [backendStatus, setBackendStatus] = useState<"all" | "ok" | "error">(
    "all",
  );
  const [previewStatus, setPreviewStatus] = useState<StatusFilter>("all");
  const [serviceName, setServiceName] = useState<string>(
    initialServiceName || "all",
  );
  const [localEnv, setLocalEnv] = useState<string>("all");
  const [timeRange, setTimeRange] = useState<RangeOption>("7d");
  const [durationPreset, setDurationPreset] = useState<DurationPreset>("all");
  const [sortBy, setSortBy] = useState<SortBy>("startedAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);

  const [backendItems, setBackendItems] = useState<BackendTrace[]>([]);
  const [meta, setMeta] = useState({
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 1,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [refreshMode, setRefreshMode] = useState<RefreshMode>("live");
  const [error, setError] = useState<string | null>(null);

  // Split-pane selection & detail state
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [detail, setDetail] = useState<TraceDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [spanTypeFilter, setSpanTypeFilter] = useState<string>("all");
  const [spanErrorsOnly, setSpanErrorsOnly] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("summary");

  const effectiveEnv = localEnv !== "all" ? localEnv : activeEnvironment;
  const slowThreshold = activeProject?.slowTraceThresholdMs ?? 500;

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
    setSelectedTraceId(null);
    setDetail(null);
    setSelectedSpanId(null);
    setMobileShowDetail(false);
  }, [activeProject?.id, activeEnvironment]);

  const fetchTraces = useCallback(async () => {
    if (!isAuthenticated || !activeProject?.id) {
      setBackendItems([]);
      setMeta({ page: 1, limit: PAGE_LIMIT, total: 0, totalPages: 1 });
      setError(null);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const from =
        timeRange === "all"
          ? undefined
          : new Date(
              Date.now() - TRACE_TIME_RANGE_WINDOW_MS[timeRange],
            ).toISOString();
      const durationRange = DURATION_RANGES[durationPreset];
      const res = await tracesApi.list({
        projectId: activeProject.id,
        page,
        limit: PAGE_LIMIT,
        search: debouncedSearch || undefined,
        status: backendStatus === "all" ? undefined : backendStatus,
        httpMethod: method === "ALL" ? undefined : method,
        environment: effectiveEnv === "all" ? undefined : effectiveEnv,
        serviceName: serviceName === "all" ? undefined : serviceName,
        from,
        minDuration: durationRange.minDuration,
        maxDuration: durationRange.maxDuration,
        sortBy,
        sortOrder,
      });
      setBackendItems(res.items);
      setMeta(res.meta);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to load traces.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [
    isAuthenticated,
    activeProject?.id,
    page,
    debouncedSearch,
    backendStatus,
    method,
    effectiveEnv,
    serviceName,
    timeRange,
    durationPreset,
    sortBy,
    sortOrder,
  ]);

  // Automatic polling modes: 10s, 30s, 1m
  useEffect(() => {
    if (!isAuthenticated || !activeProject?.id) return;
    if (refreshMode === "live" || refreshMode === "manual") return;

    const intervals: Record<"10s" | "30s" | "1m", number> = {
      "10s": 10_000,
      "30s": 30_000,
      "1m": 60_000,
    };

    const interval = window.setInterval(() => {
      void fetchTraces();
    }, intervals[refreshMode]);

    return () => window.clearInterval(interval);
  }, [refreshMode, isAuthenticated, activeProject?.id, fetchTraces]);

  // Live mode: Server-Sent Events
  useEffect(() => {
    if (!isAuthenticated || !activeProject?.id || refreshMode !== "live") {
      return;
    }

    const controller = new AbortController();
    let disposed = false;
    let refreshTimer: number | undefined;

    const connect = async () => {
      while (!disposed && !controller.signal.aborted) {
        try {
          await tracesApi.streamActivity(
            {
              projectId: activeProject.id,
              environment: effectiveEnv === "all" ? undefined : effectiveEnv,
            },
            {
              signal: controller.signal,
              onEvent: (event) => {
                if (event.kind !== "trace" && event.kind !== "error") {
                  return;
                }

                if (refreshTimer !== undefined) {
                  window.clearTimeout(refreshTimer);
                }

                refreshTimer = window.setTimeout(() => {
                  if (!disposed) {
                    void fetchTraces();
                  }
                }, 300);
              },
            },
          );

          if (!disposed && !controller.signal.aborted) {
            await new Promise((resolve) => window.setTimeout(resolve, 1500));
          }
        } catch {
          if (!disposed && !controller.signal.aborted) {
            await new Promise((resolve) => window.setTimeout(resolve, 3000));
          }
        }
      }
    };

    void connect();

    return () => {
      disposed = true;
      controller.abort();

      if (refreshTimer !== undefined) {
        window.clearTimeout(refreshTimer);
      }
    };
  }, [
    refreshMode,
    isAuthenticated,
    activeProject?.id,
    effectiveEnv,
    fetchTraces,
  ]);

  useEffect(() => {
    void fetchTraces();
  }, [fetchTraces]);

  const filteredPreview = useMemo(() => {
    if (isAuthenticated) return [];
    const q = debouncedSearch.toLowerCase();
    return previewTraces.filter((trace) => {
      if (method !== "ALL" && trace.method !== method) return false;
      if (
        previewStatus === "2xx" &&
        (trace.statusCode < 200 || trace.statusCode >= 300)
      )
        return false;
      if (
        previewStatus === "4xx" &&
        (trace.statusCode < 400 || trace.statusCode >= 500)
      )
        return false;
      if (previewStatus === "5xx" && trace.statusCode < 500) return false;
      if (!q) return true;
      return (
        trace.path.toLowerCase().includes(q) ||
        trace.id.toLowerCase().includes(q) ||
        trace.error?.name.toLowerCase().includes(q)
      );
    });
  }, [isAuthenticated, previewTraces, debouncedSearch, method, previewStatus]);

  const streamIds = useMemo(
    () =>
      isAuthenticated
        ? backendItems.map((t) => t.traceId)
        : filteredPreview.map((t) => t.id),
    [isAuthenticated, backendItems, filteredPreview],
  );

  // Auto-select first trace in list
  useEffect(() => {
    if (streamIds.length === 0) {
      setSelectedTraceId(null);
      setDetail(null);
      setSelectedSpanId(null);
      return;
    }
    if (!selectedTraceId || !streamIds.includes(selectedTraceId)) {
      setSelectedTraceId(streamIds[0]);
    }
  }, [streamIds, selectedTraceId]);

  // Load selected trace detail
  useEffect(() => {
    if (!selectedTraceId) {
      setDetail(null);
      setSelectedSpanId(null);
      return;
    }

    if (!isAuthenticated) {
      const found = filteredPreview.find((t) => t.id === selectedTraceId);
      if (found) {
        const adapted = previewTraceToDetail(found);
        setDetail(adapted);
        const firstErr = adapted.spans.find((s) => s.status === "error");
        setSelectedSpanId(firstErr?.spanId ?? adapted.spans[0]?.spanId ?? null);
        setInspectorTab(firstErr ? "error" : "summary");
      }
      return;
    }

    if (!activeProject?.id) return;
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    tracesApi
      .detail(activeProject.id, selectedTraceId)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        const firstErr = res.spans.find(
          (s) => s.status === "error" || Boolean(s.error),
        );
        setSelectedSpanId(firstErr?.spanId ?? res.spans[0]?.spanId ?? null);
        setInspectorTab(firstErr ? "error" : "summary");
      })
      .catch((err) => {
        if (cancelled) return;
        setDetail(null);
        setDetailError(
          err instanceof ApiClientError
            ? err.message
            : "Unable to load trace details.",
        );
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTraceId, isAuthenticated, activeProject?.id, filteredPreview]);

  // Keyboard arrow navigation through trace list
  const handleStreamKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowDown" && idx < streamIds.length - 1) {
      e.preventDefault();
      setSelectedTraceId(streamIds[idx + 1]);
    } else if (e.key === "ArrowUp" && idx > 0) {
      e.preventDefault();
      setSelectedTraceId(streamIds[idx - 1]);
    }
  };

  const maxStreamDuration = useMemo(() => {
    if (isAuthenticated) {
      return Math.max(1, ...backendItems.map((t) => t.duration));
    }
    return Math.max(1, ...filteredPreview.map((t) => t.durationMs));
  }, [isAuthenticated, backendItems, filteredPreview]);

  const filteredSpans = useMemo(() => {
    const all = detail?.spans ?? [];
    return all.filter((sp) => {
      if (spanErrorsOnly && sp.status !== "error" && !sp.error) return false;
      if (spanTypeFilter !== "all" && sp.eventType !== spanTypeFilter)
        return false;
      return true;
    });
  }, [detail, spanErrorsOnly, spanTypeFilter]);

  const selectedSpan = useMemo(
    () => detail?.spans.find((s) => s.spanId === selectedSpanId) ?? null,
    [detail, selectedSpanId],
  );

  const hasActiveFilters =
    debouncedSearch !== "" ||
    method !== "ALL" ||
    backendStatus !== "all" ||
    previewStatus !== "all" ||
    serviceName !== "all" ||
    localEnv !== "all" ||
    durationPreset !== "all" ||
    timeRange !== "7d";

  const resetFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setMethod("ALL");
    setBackendStatus("all");
    setPreviewStatus("all");
    setServiceName("all");
    setLocalEnv("all");
    setDurationPreset("all");
    setTimeRange("7d");
    setSortBy("startedAt");
    setSortOrder("desc");
    setPage(1);
  };

  if (!isAuthenticated && !showPreviewData) {
    return (
      <div className="p-6 sm:p-8 max-w-3xl mx-auto w-full">
        <EmptyState
          icon={<Activity className="h-5 w-5" />}
          title="Explore API traces"
          description="Sign in to search live MongoDB traces, or load isolated sample traces to explore the execution timeline."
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
            <Button variant="secondary" size="sm" onClick={onEnablePreviewData}>
              Load preview data
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 lg:h-[calc(100dvh-52px)]">
      {/* Clean single-row query toolbar */}
      <div className="border-b border-line bg-canvas px-4 py-2.5 sm:px-6 flex flex-wrap items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search path, trace ID, or error..."
            aria-label="Search traces"
            className="h-8 w-full rounded-md border border-line bg-surface pl-8 pr-3 text-[13px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
        </div>

        {isAuthenticated ? (
          <SegmentedTabs
            ariaLabel="Filter trace status"
            size="sm"
            value={backendStatus}
            onChange={(v) => {
              setBackendStatus(v);
              setPage(1);
            }}
            options={[
              { id: "all", label: "All" },
              { id: "ok", label: "OK" },
              { id: "error", label: "Errors" },
            ]}
          />
        ) : (
          <SegmentedTabs
            ariaLabel="Filter preview status"
            size="sm"
            value={previewStatus}
            onChange={setPreviewStatus}
            options={[
              { id: "all", label: "All" },
              { id: "2xx", label: "2xx" },
              { id: "4xx", label: "4xx" },
              { id: "5xx", label: "5xx" },
            ]}
          />
        )}

        <select
          aria-label="HTTP method"
          value={method}
          onChange={(e) => {
            setMethod(e.target.value as HttpMethod | "ALL");
            setPage(1);
          }}
          className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] font-mono text-ink focus:border-accent focus:outline-none cursor-pointer"
        >
          <option value="ALL">Method: All</option>
          {(["GET", "POST", "PUT", "PATCH", "DELETE"] as HttpMethod[]).map(
            (m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ),
          )}
        </select>

        {isAuthenticated && availableServices.length > 0 && (
          <select
            aria-label="Service"
            value={serviceName}
            onChange={(e) => {
              setServiceName(e.target.value);
              setPage(1);
            }}
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="all">Service: All</option>
            {availableServices.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}

        {isAuthenticated && availableEnvironments.length > 0 && (
          <select
            aria-label="Environment"
            value={localEnv}
            onChange={(e) => {
              setLocalEnv(e.target.value);
              setPage(1);
            }}
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
          >
            <option value="all">Env: Default</option>
            {availableEnvironments.map((env) => (
              <option key={env} value={env}>
                {env}
              </option>
            ))}
          </select>
        )}

        {isAuthenticated && (
          <>
            <select
              aria-label="Duration range"
              value={durationPreset}
              onChange={(e) => {
                setDurationPreset(e.target.value as DurationPreset);
                setPage(1);
              }}
              className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
            >
              <option value="all">Latency: Any</option>
              <option value="fast">&lt; 100ms</option>
              <option value="medium">100–500ms</option>
              <option value="slow">500ms–1s</option>
              <option value="very-slow">&gt; 1s</option>
            </select>

            <select
              aria-label="Time range"
              value={timeRange}
              onChange={(e) => {
                setTimeRange(e.target.value as RangeOption);
                setPage(1);
              }}
              className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
            >
              <option value="5m">Last 5m</option>
              <option value="15m">Last 15m</option>
              <option value="1h">Last 1h</option>
              <option value="24h">Last 24h</option>
              <option value="7d">Last 7d</option>
              <option value="30d">Last 30d</option>
              <option value="all">All time</option>
            </select>

            <select
              aria-label="Sort traces"
              value={`${sortBy}:${sortOrder}`}
              onChange={(e) => {
                const [field, ord] = e.target.value.split(":") as [
                  SortBy,
                  "asc" | "desc",
                ];
                setSortBy(field);
                setSortOrder(ord);
                setPage(1);
              }}
              className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none cursor-pointer"
            >
              <option value="startedAt:desc">Newest first</option>
              <option value="duration:desc">Slowest first</option>
              <option value="errorCount:desc">Most errors</option>
              <option value="eventCount:desc">Most spans</option>
            </select>
          </>
        )}

        <div className="flex items-center gap-1.5 ml-auto">
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <X className="h-3.5 w-3.5" />
              <span>Reset</span>
            </Button>
          )}
          {isAuthenticated && (
            <>
              <select
                aria-label="Refresh mode"
                value={refreshMode}
                onChange={(e) => setRefreshMode(e.target.value as RefreshMode)}
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12px] text-ink focus:border-accent focus:outline-none cursor-pointer"
              >
                <option value="live">Live</option>
                <option value="10s">Every 10s</option>
                <option value="30s">Every 30s</option>
                <option value="1m">Every 1m</option>
                <option value="manual">Manual</option>
              </select>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => void fetchTraces()}
                disabled={isLoading || !activeProject}
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", isLoading && "animate-spin")}
                />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="px-4 sm:px-6 pt-3 shrink-0">
          <ErrorBanner message={error} onRetry={() => void fetchTraces()} />
        </div>
      )}

      {/* Split-pane workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left: trace stream */}
        <section
          aria-label="Trace list"
          className={cn(
            "flex flex-col w-full lg:w-[360px] xl:w-[400px] lg:shrink-0 border-r border-line bg-canvas min-h-0",
            mobileShowDetail && "hidden lg:flex",
          )}
        >
          <div className="flex items-center justify-between px-4 py-2 border-b border-line text-[12px] text-ink-muted shrink-0">
            <span className="tabular-nums">
              {isAuthenticated
                ? `${meta.total.toLocaleString()} ${meta.total === 1 ? "trace" : "traces"}`
                : `${filteredPreview.length} preview traces`}
            </span>
            <span className="hidden lg:inline">Use arrow keys to navigate</span>
          </div>

          <div className="flex-1 overflow-y-auto min-h-0 divide-y divide-line">
            {isAuthenticated && isLoading && backendItems.length === 0 ? (
              <div className="p-2">
                <SkeletonRows rows={6} columns={2} />
              </div>
            ) : streamIds.length === 0 ? (
              <div className="px-5 py-12 text-center space-y-2">
                <p className="text-[13.5px] font-medium text-ink">
                  No matching traces
                </p>
                <p className="text-[12.5px] text-ink-muted">
                  Adjust your filters or expand the time range.
                </p>
                {hasActiveFilters && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={resetFilters}
                    className="mt-2"
                  >
                    Reset filters
                  </Button>
                )}
              </div>
            ) : isAuthenticated ? (
              backendItems.map((trace, idx) => {
                const isSelected = trace.traceId === selectedTraceId;
                const isErr = trace.status === "error" || trace.errorCount > 0;
                const barPct = Math.max(
                  4,
                  Math.round((trace.duration / maxStreamDuration) * 100),
                );
                return (
                  <div
                    key={trace.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedTraceId(trace.traceId);
                      setMobileShowDetail(true);
                    }}
                    onKeyDown={(e) => {
                      handleStreamKeyDown(e, idx);
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedTraceId(trace.traceId);
                        setMobileShowDetail(true);
                      }
                    }}
                    aria-selected={isSelected}
                    className={cn(
                      "px-4 transition-colors cursor-pointer focus-visible:outline-accent focus-visible:outline-offset-[-2px]",
                      density === "compact" ? "py-2.5" : "py-3",
                      isSelected ? "bg-surface-elevated" : "hover:bg-surface",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {trace.httpMethod ? (
                          <MethodText
                            method={trace.httpMethod as HttpMethod}
                            className="text-[12px] shrink-0"
                          />
                        ) : (
                          <span className="font-mono text-[12px] text-ink-muted shrink-0">
                            Trace
                          </span>
                        )}
                        <span className="font-mono text-[13px] font-medium text-ink truncate">
                          {trace.operationName}
                        </span>
                      </div>
                      {trace.statusCode ? (
                        <StatusText
                          code={trace.statusCode}
                          className="shrink-0"
                        />
                      ) : (
                        <span
                          className={cn(
                            "font-mono text-[12px] font-medium shrink-0",
                            isErr ? "text-status-err" : "text-status-ok",
                          )}
                        >
                          {isErr ? "Error" : "OK"}
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-3 text-[12px] text-ink-muted">
                      <span className="truncate">
                        {trace.serviceName} · {trace.eventCount} spans
                        {trace.errorCount > 0 && (
                          <span className="text-status-err">
                            {" "}
                            · {trace.errorCount} err
                          </span>
                        )}
                      </span>
                      <RelativeTime
                        iso={trace.startedAt}
                        timezone={timezone}
                        className="font-mono tabular-nums shrink-0"
                      />
                    </div>

                    <div className="mt-2 flex items-center gap-2.5">
                      <div className="flex-1 h-1 rounded-[2px] bg-surface-elevated overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-[2px]",
                            isErr
                              ? "bg-status-err"
                              : trace.duration >= slowThreshold
                                ? "bg-status-warn"
                                : "bg-accent/80",
                          )}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                      <span
                        className={cn(
                          "font-mono text-[12px] tabular-nums shrink-0",
                          isErr
                            ? "text-status-err"
                            : trace.duration >= slowThreshold
                              ? "text-status-warn"
                              : "text-ink-secondary",
                        )}
                      >
                        {formatDuration(trace.duration)}
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              filteredPreview.map((trace, idx) => {
                const isSelected = trace.id === selectedTraceId;
                const isErr = trace.statusCode >= 500 || Boolean(trace.error);
                const barPct = Math.max(
                  4,
                  Math.round((trace.durationMs / maxStreamDuration) * 100),
                );
                return (
                  <div
                    key={trace.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedTraceId(trace.id);
                      setMobileShowDetail(true);
                    }}
                    onKeyDown={(e) => {
                      handleStreamKeyDown(e, idx);
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedTraceId(trace.id);
                        setMobileShowDetail(true);
                      }
                    }}
                    aria-selected={isSelected}
                    className={cn(
                      "px-4 transition-colors cursor-pointer focus-visible:outline-accent focus-visible:outline-offset-[-2px]",
                      density === "compact" ? "py-2.5" : "py-3",
                      isSelected ? "bg-surface-elevated" : "hover:bg-surface",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <MethodText
                          method={trace.method}
                          className="text-[12px] shrink-0"
                        />
                        <span className="font-mono text-[13px] font-medium text-ink truncate">
                          {trace.path}
                        </span>
                      </div>
                      <StatusText
                        code={trace.statusCode}
                        className="shrink-0"
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-3 text-[12px] text-ink-muted">
                      <span>
                        {trace.spans.length} spans · {trace.environment}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatDuration(trace.durationMs)}
                      </span>
                    </div>
                    <div className="mt-2 h-1 rounded-[2px] bg-surface-elevated overflow-hidden">
                      <div
                        className={cn(
                          "h-full rounded-[2px]",
                          isErr
                            ? "bg-status-err"
                            : trace.durationMs >= slowThreshold
                              ? "bg-status-warn"
                              : "bg-accent/80",
                        )}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {isAuthenticated && meta.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[12px] text-ink-muted shrink-0">
              <span className="tabular-nums">
                Page {meta.page} of {meta.totalPages}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page >= meta.totalPages}
                  onClick={() =>
                    setPage((p) => Math.min(meta.totalPages, p + 1))
                  }
                  aria-label="Next page"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </section>

        {/* Right: persistent timeline + docked span inspector */}
        <section
          aria-label="Trace inspection workspace"
          className={cn(
            "flex-1 flex flex-col bg-surface min-w-0 min-h-0",
            !mobileShowDetail && "hidden lg:flex",
          )}
        >
          {detailLoading ? (
            <div className="p-6">
              <SkeletonRows rows={6} columns={3} />
            </div>
          ) : detailError ? (
            <div className="p-6">
              <ErrorBanner message={detailError} />
            </div>
          ) : !detail ? (
            <div className="flex-1 flex items-center justify-center p-8 text-[13.5px] text-ink-muted">
              Select a trace from the list to inspect its execution timeline.
            </div>
          ) : (
            <>
              {/* Trace summary header */}
              <div className="border-b border-line px-5 py-4 space-y-3 shrink-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <button
                      type="button"
                      onClick={() => setMobileShowDetail(false)}
                      className="lg:hidden inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-secondary hover:text-ink mb-1 cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back to list
                    </button>
                    <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                      {detail.trace.httpMethod && (
                        <MethodText
                          method={detail.trace.httpMethod as HttpMethod}
                        />
                      )}
                      <h2 className="font-mono text-[15px] font-semibold text-ink truncate">
                        {detail.trace.operationName}
                      </h2>
                      {detail.trace.statusCode ? (
                        <StatusText code={detail.trace.statusCode} />
                      ) : (
                        <span
                          className={cn(
                            "font-mono text-[12.5px] font-medium",
                            detail.trace.status === "error"
                              ? "text-status-err"
                              : "text-status-ok",
                          )}
                        >
                          {detail.trace.status === "error" ? "Error" : "OK"}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-muted">
                      <span>{detail.trace.serviceName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{detail.trace.environment}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatTimestamp(detail.trace.startedAt, timezone)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => copy(detail.trace.traceId, "trace-id")}
                        className="inline-flex items-center gap-1 font-mono text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        <span className="truncate max-w-[140px]">
                          {detail.trace.traceId}
                        </span>
                        {copiedId === "trace-id" ? (
                          <Check className="h-3 w-3 text-status-ok" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {detail.trace.errorCount > 0 && isAuthenticated && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onNavigate("/errors")}
                      >
                        Errors ({detail.trace.errorCount})
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onNavigate(
                          `/traces/${encodeURIComponent(detail.trace.traceId)}`,
                        )
                      }
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Full view</span>
                    </Button>
                  </div>
                </div>

                {/* Inline numeric summary + span filter controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] tabular-nums">
                    <span>
                      <span className="text-ink-muted mr-1.5">Duration</span>
                      <span className="font-mono font-medium text-ink">
                        {formatDuration(detail.trace.duration)}
                      </span>
                    </span>
                    <span>
                      <span className="text-ink-muted mr-1.5">Spans</span>
                      <span className="font-mono font-medium text-ink">
                        {detail.spans.length}
                      </span>
                    </span>
                    <span>
                      <span className="text-ink-muted mr-1.5">Errors</span>
                      <span
                        className={cn(
                          "font-mono font-medium",
                          detail.trace.errorCount > 0
                            ? "text-status-err"
                            : "text-ink",
                        )}
                      >
                        {detail.trace.errorCount}
                      </span>
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Filter spans by type"
                      value={spanTypeFilter}
                      onChange={(e) => setSpanTypeFilter(e.target.value)}
                      className="h-7.5 rounded-md border border-line bg-canvas px-2 text-[12px] text-ink focus:border-accent focus:outline-none cursor-pointer"
                    >
                      <option value="all">All span types</option>
                      {Array.from(
                        new Set(detail.spans.map((s) => s.eventType)),
                      ).map((t) => (
                        <option key={t} value={t}>
                          {EVENT_TYPE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setSpanErrorsOnly((v) => !v)}
                      className={cn(
                        "h-7.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap",
                        spanErrorsOnly
                          ? "border-status-err/40 bg-status-err-bg text-status-err"
                          : "border-line bg-canvas text-ink-secondary hover:text-ink",
                      )}
                    >
                      Errors only
                    </button>
                  </div>
                </div>
              </div>

              {/* Scrollable execution timeline */}
              <div className="flex-1 overflow-y-auto min-h-[200px]">
                <SpanTimeline
                  spans={filteredSpans}
                  traceStartedAt={detail.trace.startedAt}
                  traceDurationMs={detail.trace.duration}
                  selectedSpanId={selectedSpanId}
                  onSelectSpan={(id) => {
                    setSelectedSpanId(id);
                    const sp = detail.spans.find((s) => s.spanId === id);
                    if (sp?.status === "error" || sp?.error)
                      setInspectorTab("error");
                  }}
                  slowThresholdMs={slowThreshold}
                  compact
                />
              </div>

              {/* Docked bottom Span Inspector */}
              {selectedSpan && (
                <div className="border-t border-line bg-canvas flex flex-col max-h-[280px] shrink-0">
                  <div className="flex items-center justify-between gap-4 border-b border-line px-5 pt-2.5 shrink-0">
                    <SegmentedTabs
                      ariaLabel="Span inspector tabs"
                      variant="underline"
                      size="sm"
                      value={inspectorTab}
                      onChange={setInspectorTab}
                      options={[
                        { id: "summary", label: "Summary" },
                        { id: "request", label: "Request" },
                        { id: "response", label: "Response" },
                        {
                          id: "error",
                          label: "Error",
                          count: selectedSpan.error ? 1 : undefined,
                        },
                        { id: "metadata", label: "Metadata" },
                      ]}
                    />
                    <span className="hidden sm:inline font-mono text-[12px] text-ink-muted truncate max-w-[200px] pb-2.5">
                      {selectedSpan.operationName}
                    </span>
                  </div>

                  <div className="flex-1 overflow-y-auto px-5 py-4 text-[13px]">
                    {inspectorTab === "summary" && (
                      <dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-3">
                        {[
                          ["Operation", selectedSpan.operationName],
                          ["Type", EVENT_TYPE_LABEL[selectedSpan.eventType]],
                          [
                            "Status",
                            selectedSpan.status === "error" ? "Error" : "OK",
                          ],
                          ["Duration", formatDuration(selectedSpan.duration)],
                          [
                            "Started",
                            formatTimestamp(selectedSpan.startedAt, timezone),
                          ],
                          ["Span ID", selectedSpan.spanId],
                          [
                            "Parent Span ID",
                            selectedSpan.parentSpanId ?? "Root span",
                          ],
                          ["Service", selectedSpan.serviceName],
                          ["Environment", selectedSpan.environment],
                        ].map(([label, val]) => (
                          <div key={label} className="min-w-0">
                            <dt className="text-[12px] text-ink-muted">
                              {label}
                            </dt>
                            <dd className="mt-0.5 font-mono text-[12.5px] text-ink break-all">
                              {val}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    {inspectorTab === "request" &&
                      (selectedSpan.request ? (
                        <CodeBlock
                          language="json"
                          label="Request context"
                          code={JSON.stringify(selectedSpan.request, null, 2)}
                        />
                      ) : (
                        <p className="text-ink-muted">
                          No HTTP request details captured on this span.
                        </p>
                      ))}

                    {inspectorTab === "response" &&
                      (selectedSpan.response ? (
                        <CodeBlock
                          language="json"
                          label="Response context"
                          code={JSON.stringify(selectedSpan.response, null, 2)}
                        />
                      ) : (
                        <p className="text-ink-muted">
                          No response details captured on this span.
                        </p>
                      ))}

                    {inspectorTab === "error" &&
                      (selectedSpan.error ? (
                        <div className="space-y-3">
                          <div>
                            <p className="font-mono text-[13px] font-semibold text-status-err">
                              {selectedSpan.error.name}
                            </p>
                            <p className="mt-1 text-[13px] text-ink leading-relaxed">
                              {selectedSpan.error.message}
                            </p>
                          </div>
                          {selectedSpan.error.stackTrace && (
                            <CodeBlock
                              label="Stack trace"
                              code={selectedSpan.error.stackTrace}
                            />
                          )}
                        </div>
                      ) : (
                        <p className="text-ink-muted">
                          No error recorded on this span.
                        </p>
                      ))}

                    {inspectorTab === "metadata" &&
                      (selectedSpan.metadata &&
                      Object.keys(selectedSpan.metadata).length > 0 ? (
                        <CodeBlock
                          language="json"
                          label="Attributes"
                          code={JSON.stringify(selectedSpan.metadata, null, 2)}
                        />
                      ) : (
                        <p className="text-ink-muted">
                          No metadata attributes attached to this span.
                        </p>
                      ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
