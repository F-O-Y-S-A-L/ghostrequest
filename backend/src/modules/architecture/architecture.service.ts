import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { Types } from "mongoose";
import type { AppConfig } from "../../config/app.config.js";
import {
  ErrorGroup,
  type ErrorGroupDocument,
} from "../errors/schemas/error-group.schema.js";
import { Issue, type IssueDocument } from "../issues/schemas/issue.schema.js";
import { ProjectsService } from "../projects/projects.service.js";
import { Span, type SpanDocument } from "../telemetry/schemas/span.schema.js";
import {
  Trace,
  type TraceDocument,
} from "../telemetry/schemas/trace.schema.js";
import { ArchitectureDiscoveryService } from "./architecture-discovery.service.js";
import {
  buildTraceRequestFlow,
  classifyServiceFromSpan,
  classifyServiceHealth,
  computeImpactAnalysis,
  computePercentiles,
  type DependencyFailureAlert,
  detectDependencyFailures,
  discoverEdgesFromSpans,
  extractInfraResources,
  formatServiceDisplayName,
  type HealthDisplayLabel,
  healthToDisplayLabel,
  type ImpactAnalysisResult,
  makeLogicalServiceId,
  makeNodeId,
  normalizeNamespace,
  type ServiceHealthStatus,
} from "./architecture-intelligence.util.js";
import type {
  ArchitectureQueryDto,
  CreateManualDependencyDto,
} from "./dto/architecture.dto.js";
import {
  type DependencyEdgeKind,
  type DependencyNodeKind,
  type DependencyOrigin,
  ServiceDependency,
  type ServiceDependencyDocument,
} from "./schemas/service-dependency.schema.js";

export interface NodeInfrastructureInfo {
  name: string;
  technology: string;
  category: "kubernetes" | "docker" | "nginx" | "cloud" | "host";
  evidence: string;
}

export interface MapNode {
  id: string;
  name: string;
  displayName?: string;
  namespace?: string | null;
  kind: DependencyNodeKind;
  technology?: string | null;
  category?: string | null;
  health: ServiceHealthStatus;
  healthLabel?: HealthDisplayLabel;
  origin: DependencyOrigin;
  environments: string[];
  versions?: string[];
  instances?: string[];
  instanceCount?: number;
  sdkLanguage?: string | null;
  runtime?: string | null;
  frameworks?: string[];
  infrastructure?: NodeInfrastructureInfo[];
  dataQualityWarnings?: string[];
  requestCount: number;
  errorCount: number;
  errorRate: number;
  throughputRpm: number;
  avgLatencyMs: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  incomingCount: number;
  outgoingCount: number;
  openIssueCount: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
}

export interface MapEdge {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceKind: DependencyNodeKind;
  sourceNamespace?: string | null;
  sourceTechnology?: string | null;
  targetId: string;
  targetName: string;
  targetKind: DependencyNodeKind;
  targetNamespace?: string | null;
  targetTechnology?: string | null;
  targetCategory?: string | null;
  edgeKind?: DependencyEdgeKind;
  messagingSystem?: string | null;
  messagingDestination?: string | null;
  evidence?: string | null;
  environment: string;
  origin: DependencyOrigin;
  protocol: string | null;
  description: string | null;
  callCount: number;
  errorCount: number;
  errorRate: number;
  timeoutCount: number;
  connectionErrorCount: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  health: ServiceHealthStatus;
  healthLabel?: HealthDisplayLabel;
  firstSeenAt: string;
  lastSeenAt: string;
  sampleTraceIds: string[];
  lastErrorMessage: string | null;
  lastErrorAt: string | null;
}

export interface ServiceMapResponse {
  projectId: string;
  environment: string | null;
  from: string;
  to: string;
  windowMinutes: number;
  slowThresholdMs: number;
  hasTelemetry: boolean;
  cacheHit: boolean;
  generatedAt: string;
  truncated?: boolean;
  nodes: MapNode[];
  edges: MapEdge[];
  dependencyFailures: DependencyFailureAlert[];
  summary: {
    totalNodes: number;
    totalEdges: number;
    discoveredEdges: number;
    manualEdges: number;
    healthyNodes: number;
    degradedNodes: number;
    unhealthyNodes: number;
    unknownNodes: number;
    activeFailures: number;
    applicationServices?: number;
    frontendApps?: number;
    databases?: number;
    caches?: number;
    brokers?: number;
    externalServices?: number;
    infrastructureNodes?: number;
    dataQualityWarningCount?: number;
  };
  facets: {
    environments: string[];
    services: string[];
    kinds?: DependencyNodeKind[];
    technologies?: string[];
  };
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const CACHE_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 120;
const DEFAULT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class ArchitectureService {
  private readonly defaultSlowThresholdMs: number;
  private readonly mapCache = new Map<string, CacheEntry<ServiceMapResponse>>();

  constructor(
    @InjectModel(ServiceDependency.name)
    private readonly dependencyModel: Model<ServiceDependencyDocument>,
    @InjectModel(Trace.name)
    private readonly traceModel: Model<TraceDocument>,
    @InjectModel(Span.name)
    private readonly spanModel: Model<SpanDocument>,
    @InjectModel(ErrorGroup.name)
    private readonly errorGroupModel: Model<ErrorGroupDocument>,
    @InjectModel(Issue.name)
    private readonly issueModel: Model<IssueDocument>,
    private readonly projectsService: ProjectsService,
    private readonly discoveryService: ArchitectureDiscoveryService,
    configService: ConfigService,
  ) {
    const appConfig = configService.getOrThrow<AppConfig>("app");
    this.defaultSlowThresholdMs = appConfig.defaultSlowTraceThresholdMs ?? 500;
  }

  private invalidateProjectCache(projectId: string) {
    const prefix = `${projectId}|`;
    for (const key of this.mapCache.keys()) {
      if (key.startsWith(prefix)) {
        this.mapCache.delete(key);
      }
    }
  }

  private resolveTimeWindow(
    fromRaw?: string,
    toRaw?: string,
  ): {
    from: Date;
    to: Date;
    windowMinutes: number;
  } {
    const now = new Date();
    const to =
      toRaw && !Number.isNaN(new Date(toRaw).getTime()) ? new Date(toRaw) : now;
    const from =
      fromRaw && !Number.isNaN(new Date(fromRaw).getTime())
        ? new Date(fromRaw)
        : new Date(to.getTime() - DEFAULT_WINDOW_MS);
    const windowMinutes = Math.max(
      1,
      Math.round((to.getTime() - from.getTime()) / 60_000),
    );
    return { from, to, windowMinutes };
  }

  private async assertAccess(
    userId: string,
    projectId: string,
    minRole: "VIEWER" | "DEVELOPER" | "ADMIN" | "OWNER",
  ) {
    if (typeof this.projectsService.assertProjectAccess === "function") {
      const { project } = await this.projectsService.assertProjectAccess(
        userId,
        projectId,
        minRole,
      );
      return project;
    }
    return this.projectsService.assertOwnedProject(userId, projectId);
  }

  async getServiceMap(
    ownerId: string,
    projectId: string,
    query: Omit<ArchitectureQueryDto, "projectId">,
  ): Promise<ServiceMapResponse> {
    const project = await this.assertAccess(ownerId, projectId, "VIEWER");
    const projectObjId = project._id;
    const slowThresholdMs =
      project.slowTraceThresholdMs ?? this.defaultSlowThresholdMs;
    const env =
      query.environment && query.environment !== "all"
        ? query.environment.trim().toLowerCase()
        : undefined;
    const includeInfra = Boolean(query.includeInfrastructure);
    const { from, to, windowMinutes } = this.resolveTimeWindow(
      query.from,
      query.to,
    );

    const cacheKey = `${projectId}|${env ?? "all"}|${from.toISOString()}|${to.toISOString()}|infra:${includeInfra ? 1 : 0}`;
    const hasPostFilter = Boolean(
      (query.kind && query.kind !== "all") ||
      (query.health && query.health !== "all") ||
      query.search?.trim() ||
      query.maxNodes ||
      query.maxEdges,
    );
    const cached = this.mapCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() && !hasPostFilter) {
      return { ...cached.value, cacheHit: true };
    }

    const traceFilter: Record<string, unknown> = {
      projectId: projectObjId,
      startedAt: { $gte: from, $lte: to },
    };
    const depFilter: Record<string, unknown> = {
      projectId: projectObjId,
      enabled: { $ne: false },
    };
    const issueFilter: Record<string, unknown> = {
      projectId: projectObjId,
      status: { $in: ["open", "investigating"] },
    };
    if (env) {
      traceFilter.environment = env;
      depFilter.environment = env;
      issueFilter.environment = env;
    }

    const [storedDeps, traces, openIssues, envFacets, windowedSpans] =
      await Promise.all([
        this.dependencyModel.find(depFilter).lean().exec(),
        this.traceModel
          .find(traceFilter, {
            serviceName: 1,
            serviceNamespace: 1,
            environment: 1,
            duration: 1,
            status: 1,
            errorCount: 1,
            startedAt: 1,
          })
          .limit(5000)
          .lean()
          .exec(),
        this.issueModel
          .find(issueFilter, { serviceName: 1, affectedServices: 1 })
          .lean()
          .exec(),
        this.traceModel
          .distinct("environment", { projectId: projectObjId })
          .exec(),
        this.spanModel
          .find(
            {
              projectId: projectObjId,
              startedAt: { $gte: from, $lte: to },
              ...(env ? { environment: env } : {}),
            },
            {
              traceId: 1,
              spanId: 1,
              parentSpanId: 1,
              serviceName: 1,
              serviceNamespace: 1,
              serviceVersion: 1,
              serviceInstanceId: 1,
              spanKind: 1,
              environment: 1,
              eventType: 1,
              operationName: 1,
              duration: 1,
              status: 1,
              startedAt: 1,
              request: 1,
              response: 1,
              error: 1,
              otel: 1,
              metadata: 1,
            },
          )
          .sort({ startedAt: -1 })
          .limit(2500)
          .lean()
          .exec(),
      ]);

    const normalizedSpans = windowedSpans.map((s) => ({
      traceId: s.traceId,
      spanId: s.spanId,
      parentSpanId: s.parentSpanId,
      serviceName: s.serviceName,
      serviceNamespace: s.serviceNamespace ?? null,
      serviceVersion: s.serviceVersion ?? null,
      serviceInstanceId: s.serviceInstanceId ?? null,
      spanKind: s.spanKind ?? null,
      environment: s.environment,
      eventType: s.eventType,
      operationName: s.operationName,
      duration: s.duration,
      status: s.status,
      startedAt: s.startedAt,
      request: s.request,
      response: s.response,
      error: s.error,
      otel: s.otel ?? null,
      metadata: s.metadata,
    }));

    const windowedAgg = discoverEdgesFromSpans(normalizedSpans, undefined, {
      includeInfrastructure: includeInfra,
    });
    const windowedByKey = new Map(
      windowedAgg.map((e) => [
        `${e.sourceId}|${e.targetId}|${e.environment}`,
        e,
      ]),
    );

    // Collect verified per-service metadata from spans (instances, versions, tech, infra, quality warnings).
    interface ServiceSpanMeta {
      id: string;
      name: string;
      namespace: string | null;
      kind: "service" | "frontend";
      technology: string | null;
      sdkLanguages: Set<string>;
      runtimes: Set<string>;
      frameworks: Set<string>;
      versions: Set<string>;
      instances: Set<string>;
      infraMap: Map<string, NodeInfrastructureInfo>;
      missingServiceName: boolean;
      envs: Set<string>;
    }
    const spanMetaByService = new Map<string, ServiceSpanMeta>();
    const serviceIdByNsName = new Map<string, string>();
    const targetDurationsByEdgeTarget = new Map<string, number[]>();

    for (const s of normalizedSpans) {
      const cls = classifyServiceFromSpan(s);
      const ns = normalizeNamespace(s.serviceNamespace);
      const rawName = (s.serviceName || "unknown-service").trim();
      const displayName = formatServiceDisplayName(rawName, ns);
      const logicalId = makeLogicalServiceId(cls.kind, rawName, ns);
      serviceIdByNsName.set(`${ns ?? ""}|${rawName.toLowerCase()}`, logicalId);

      let meta = spanMetaByService.get(logicalId);
      if (!meta) {
        meta = {
          id: logicalId,
          name: displayName,
          namespace: ns,
          kind: cls.kind,
          technology: cls.technology,
          sdkLanguages: new Set(),
          runtimes: new Set(),
          frameworks: new Set(),
          versions: new Set(),
          instances: new Set(),
          infraMap: new Map(),
          missingServiceName: cls.missingServiceName,
          envs: new Set([s.environment]),
        };
        spanMetaByService.set(logicalId, meta);
      } else {
        meta.envs.add(s.environment);
        if (!meta.technology && cls.technology)
          meta.technology = cls.technology;
        if (cls.missingServiceName) meta.missingServiceName = true;
      }
      if (cls.sdkLanguage) meta.sdkLanguages.add(cls.sdkLanguage);
      if (cls.runtime) meta.runtimes.add(cls.runtime);
      for (const fw of cls.frameworks) meta.frameworks.add(fw);
      if (s.serviceVersion?.trim()) meta.versions.add(s.serviceVersion.trim());
      if (s.serviceInstanceId?.trim())
        meta.instances.add(s.serviceInstanceId.trim());
      if (includeInfra) {
        for (const inf of extractInfraResources(s)) {
          if (!meta.infraMap.has(inf.id)) {
            meta.infraMap.set(inf.id, {
              name: inf.name,
              technology: inf.technology,
              category: inf.category,
              evidence: inf.evidence,
            });
          }
        }
      }
    }

    // Collect real latency samples per discovered edge target so DB/cache/broker/external nodes get real P50/P95/P99.
    for (const s of normalizedSpans) {
      if (
        s.eventType === "db.query" ||
        s.eventType === "cache.op" ||
        s.eventType === "messaging" ||
        s.eventType === "http.client"
      ) {
        const dur =
          Number.isFinite(s.duration) && s.duration >= 0 ? s.duration : 0;
        const matching = windowedAgg.filter((e) =>
          e.sampleTraceIds.includes(s.traceId),
        );
        for (const m of matching) {
          if (
            m.edgeKind === "db" ||
            m.edgeKind === "cache" ||
            m.edgeKind === "async" ||
            m.edgeKind === "external"
          ) {
            if (
              (m.edgeKind === "db" && s.eventType === "db.query") ||
              (m.edgeKind === "cache" && s.eventType === "cache.op") ||
              (m.edgeKind === "async" &&
                (s.eventType === "messaging" ||
                  s.spanKind === 4 ||
                  s.spanKind === 5)) ||
              (m.edgeKind === "external" &&
                (s.eventType === "http.client" || s.spanKind === 3))
            ) {
              const arr = targetDurationsByEdgeTarget.get(m.targetId) ?? [];
              if (arr.length < 500) {
                arr.push(dur);
                targetDurationsByEdgeTarget.set(m.targetId, arr);
              }
            }
          }
        }
      }
    }

    // Count open issues per service name.
    const issueCountByService = new Map<string, number>();
    for (const iss of openIssues) {
      const names = new Set<string>(
        [iss.serviceName, ...(iss.affectedServices ?? [])].filter(
          (v): v is string => Boolean(v),
        ),
      );
      for (const name of names) {
        const key = name.trim().toLowerCase();
        issueCountByService.set(key, (issueCountByService.get(key) ?? 0) + 1);
      }
    }

    // Build per-service trace stats scoped by logical service identity (namespace + name).
    const serviceBuckets = new Map<
      string,
      {
        name: string;
        namespace: string | null;
        kind: "service" | "frontend";
        envs: Set<string>;
        durations: number[];
        errorCount: number;
        firstSeenAt: Date;
        lastSeenAt: Date;
      }
    >();

    for (const t of traces) {
      const rawName = t.serviceName.trim();
      const ns = normalizeNamespace(t.serviceNamespace);
      const idFromSpan = serviceIdByNsName.get(
        `${ns ?? ""}|${rawName.toLowerCase()}`,
      );
      const kind: "service" | "frontend" = idFromSpan?.startsWith("frontend:")
        ? "frontend"
        : "service";
      const id = idFromSpan ?? makeLogicalServiceId(kind, rawName, ns);
      const displayName = formatServiceDisplayName(rawName, ns);
      const bucket = serviceBuckets.get(id);
      const isErr = t.status === "error" || t.errorCount > 0;
      if (!bucket) {
        serviceBuckets.set(id, {
          name: displayName,
          namespace: ns,
          kind,
          envs: new Set([t.environment]),
          durations: [t.duration],
          errorCount: isErr ? 1 : 0,
          firstSeenAt: t.startedAt,
          lastSeenAt: t.startedAt,
        });
      } else {
        bucket.envs.add(t.environment);
        bucket.durations.push(t.duration);
        if (isErr) bucket.errorCount += 1;
        if (t.startedAt < bucket.firstSeenAt) bucket.firstSeenAt = t.startedAt;
        if (t.startedAt > bucket.lastSeenAt) bucket.lastSeenAt = t.startedAt;
      }
    }

    // Build edges combining persisted records (including manual links) + windowed metrics.
    const edgesMap = new Map<string, MapEdge>();
    for (const dep of storedDeps) {
      if (!includeInfra && dep.targetKind === "infrastructure") continue;
      const winKey = `${dep.sourceId}|${dep.targetId}|${dep.environment}`;
      const win = windowedByKey.get(winKey);
      const callCount = win ? win.callCount : dep.callCount;
      const errorCount = win ? win.errorCount : dep.errorCount;
      const timeoutCount = win ? win.timeoutCount : dep.timeoutCount;
      const connectionErrorCount = win
        ? win.connectionErrorCount
        : dep.connectionErrorCount;
      const totalLatencyMs = win ? win.totalLatencyMs : dep.totalLatencyMs;
      const maxLatencyMs = win ? win.maxLatencyMs : dep.maxLatencyMs;
      const avgLatencyMs =
        callCount > 0 ? Math.round(totalLatencyMs / callCount) : 0;
      const errorRate =
        callCount > 0 ? Number(((errorCount / callCount) * 100).toFixed(1)) : 0;
      const lastSeen = win ? win.lastSeenAt : dep.lastSeenAt;

      const health = classifyServiceHealth({
        requestCount: dep.origin === "manual" && !win ? 0 : callCount,
        errorRatePercent: errorRate,
        avgLatencyMs: callCount > 0 ? avgLatencyMs : null,
        p95LatencyMs: maxLatencyMs > 0 ? maxLatencyMs : null,
        slowThresholdMs,
        lastSeenAt: lastSeen,
        staleAfterMs: Math.max(windowMinutes * 60_000 * 2, 24 * 60 * 60_000),
      });

      edgesMap.set(winKey, {
        id: String(dep._id),
        sourceId: dep.sourceId,
        sourceName: dep.sourceName,
        sourceKind: dep.sourceKind,
        sourceNamespace: dep.sourceNamespace ?? win?.sourceNamespace ?? null,
        sourceTechnology: dep.sourceTechnology ?? win?.sourceTechnology ?? null,
        targetId: dep.targetId,
        targetName: dep.targetName,
        targetKind: dep.targetKind,
        targetNamespace: dep.targetNamespace ?? win?.targetNamespace ?? null,
        targetTechnology: dep.targetTechnology ?? win?.targetTechnology ?? null,
        targetCategory: dep.targetCategory ?? win?.targetCategory ?? null,
        edgeKind: dep.edgeKind ?? win?.edgeKind ?? "unknown",
        messagingSystem: dep.messagingSystem ?? win?.messagingSystem ?? null,
        messagingDestination:
          dep.messagingDestination ?? win?.messagingDestination ?? null,
        evidence: dep.evidence ?? win?.evidence ?? null,
        environment: dep.environment,
        origin: dep.origin,
        protocol: dep.protocol,
        description: dep.description,
        callCount,
        errorCount,
        errorRate,
        timeoutCount,
        connectionErrorCount,
        avgLatencyMs,
        maxLatencyMs,
        health,
        healthLabel: healthToDisplayLabel(health),
        firstSeenAt: dep.firstSeenAt.toISOString(),
        lastSeenAt: lastSeen.toISOString(),
        sampleTraceIds: (win ? win.sampleTraceIds : dep.sampleTraceIds).slice(
          0,
          10,
        ),
        lastErrorMessage: win?.lastErrorMessage ?? dep.lastErrorMessage,
        lastErrorAt:
          (win?.lastErrorAt ?? dep.lastErrorAt)?.toISOString() ?? null,
      });
    }

    // Include any freshly discovered windowed edges that weren't yet persisted.
    for (const [key, win] of windowedByKey.entries()) {
      if (edgesMap.has(key)) continue;
      if (!includeInfra && win.targetKind === "infrastructure") continue;
      const avgLatencyMs =
        win.callCount > 0 ? Math.round(win.totalLatencyMs / win.callCount) : 0;
      const errorRate =
        win.callCount > 0
          ? Number(((win.errorCount / win.callCount) * 100).toFixed(1))
          : 0;
      const health = classifyServiceHealth({
        requestCount: win.callCount,
        errorRatePercent: errorRate,
        avgLatencyMs,
        p95LatencyMs: win.maxLatencyMs,
        slowThresholdMs,
        lastSeenAt: win.lastSeenAt,
      });
      edgesMap.set(key, {
        id: `win:${encodeURIComponent(key)}`,
        sourceId: win.sourceId,
        sourceName: win.sourceName,
        sourceKind: win.sourceKind,
        sourceNamespace: win.sourceNamespace ?? null,
        sourceTechnology: win.sourceTechnology ?? null,
        targetId: win.targetId,
        targetName: win.targetName,
        targetKind: win.targetKind,
        targetNamespace: win.targetNamespace ?? null,
        targetTechnology: win.targetTechnology ?? null,
        targetCategory: win.targetCategory ?? null,
        edgeKind: win.edgeKind ?? "unknown",
        messagingSystem: win.messagingSystem ?? null,
        messagingDestination: win.messagingDestination ?? null,
        evidence: win.evidence ?? null,
        environment: win.environment,
        origin: "discovered",
        protocol: win.protocol,
        description: null,
        callCount: win.callCount,
        errorCount: win.errorCount,
        errorRate,
        timeoutCount: win.timeoutCount,
        connectionErrorCount: win.connectionErrorCount,
        avgLatencyMs,
        maxLatencyMs: win.maxLatencyMs,
        health,
        healthLabel: healthToDisplayLabel(health),
        firstSeenAt: win.firstSeenAt.toISOString(),
        lastSeenAt: win.lastSeenAt.toISOString(),
        sampleTraceIds: win.sampleTraceIds.slice(0, 10),
        lastErrorMessage: win.lastErrorMessage,
        lastErrorAt: win.lastErrorAt?.toISOString() ?? null,
      });
    }

    const allEdges = Array.from(edgesMap.values());

    // Build unified node map.
    const nodesMap = new Map<string, MapNode>();
    const ensureNode = (
      id: string,
      name: string,
      kind: DependencyNodeKind,
      origin: DependencyOrigin,
      nodeEnv?: string,
      extra?: {
        namespace?: string | null;
        technology?: string | null;
        category?: string | null;
      },
    ): MapNode => {
      let existing = nodesMap.get(id);
      if (!existing) {
        existing = {
          id,
          name,
          displayName: name,
          namespace: extra?.namespace ?? null,
          kind,
          technology: extra?.technology ?? null,
          category: extra?.category ?? kind,
          health: "unknown",
          healthLabel: "No Data",
          origin,
          environments: nodeEnv ? [nodeEnv] : [],
          versions: [],
          instances: [],
          instanceCount: 0,
          sdkLanguage: null,
          runtime: null,
          frameworks: [],
          infrastructure: [],
          dataQualityWarnings: [],
          requestCount: 0,
          errorCount: 0,
          errorRate: 0,
          throughputRpm: 0,
          avgLatencyMs: null,
          p50LatencyMs: null,
          p95LatencyMs: null,
          p99LatencyMs: null,
          incomingCount: 0,
          outgoingCount: 0,
          openIssueCount:
            issueCountByService.get(name.trim().toLowerCase()) ??
            issueCountByService.get(
              name.split("/").pop()?.trim().toLowerCase() ?? "",
            ) ??
            0,
          firstSeenAt: null,
          lastSeenAt: null,
        };
        nodesMap.set(id, existing);
      } else {
        if (origin === "discovered") existing.origin = "discovered";
        if (nodeEnv && !existing.environments.includes(nodeEnv)) {
          existing.environments.push(nodeEnv);
        }
        if (!existing.technology && extra?.technology)
          existing.technology = extra.technology;
        if (
          (!existing.category || existing.category === existing.kind) &&
          extra?.category
        ) {
          existing.category = extra.category;
        }
      }
      return existing;
    };

    for (const [id, bucket] of serviceBuckets.entries()) {
      const spanMeta = spanMetaByService.get(id);
      const node = ensureNode(
        id,
        bucket.name,
        bucket.kind,
        "discovered",
        undefined,
        {
          namespace: bucket.namespace,
          technology: spanMeta?.technology ?? null,
          category: bucket.kind,
        },
      );
      const pct = computePercentiles(bucket.durations);
      const reqCount = bucket.durations.length;
      const errRate =
        reqCount > 0
          ? Number(((bucket.errorCount / reqCount) * 100).toFixed(1))
          : 0;

      node.environments = Array.from(bucket.envs);
      node.requestCount = reqCount;
      node.errorCount = bucket.errorCount;
      node.errorRate = errRate;
      node.throughputRpm = Number((reqCount / windowMinutes).toFixed(2));
      node.avgLatencyMs = pct.avg;
      node.p50LatencyMs = pct.p50;
      node.p95LatencyMs = pct.p95;
      node.p99LatencyMs = pct.p99;
      node.firstSeenAt = bucket.firstSeenAt.toISOString();
      node.lastSeenAt = bucket.lastSeenAt.toISOString();
      node.health = classifyServiceHealth({
        requestCount: reqCount,
        errorRatePercent: errRate,
        avgLatencyMs: pct.avg,
        p95LatencyMs: pct.p95,
        slowThresholdMs,
        lastSeenAt: bucket.lastSeenAt,
        staleAfterMs: Math.max(windowMinutes * 60_000 * 2, 24 * 60 * 60_000),
      });
      node.healthLabel = healthToDisplayLabel(node.health);

      if (spanMeta) {
        const warnings: string[] = [];
        node.versions = Array.from(spanMeta.versions).slice(0, 10);
        node.instances = Array.from(spanMeta.instances).slice(0, 20);
        node.instanceCount = spanMeta.instances.size;
        node.sdkLanguage =
          spanMeta.sdkLanguages.size > 0
            ? Array.from(spanMeta.sdkLanguages).join(", ")
            : null;
        node.runtime =
          spanMeta.runtimes.size > 0 ? Array.from(spanMeta.runtimes)[0] : null;
        node.frameworks = Array.from(spanMeta.frameworks);
        node.infrastructure = Array.from(spanMeta.infraMap.values());
        if (spanMeta.missingServiceName) {
          warnings.push(
            "Missing service.name resource attribute; grouped as unknown-service.",
          );
        }
        if (spanMeta.sdkLanguages.size > 1) {
          warnings.push(
            `Conflicting telemetry.sdk.language values observed: ${Array.from(spanMeta.sdkLanguages).join(", ")}.`,
          );
        }
        if (spanMeta.versions.size > 2) {
          warnings.push(
            `Multiple service.version values active simultaneously (${spanMeta.versions.size}).`,
          );
        }
        node.dataQualityWarnings = warnings;
      }
    }

    const depTargetStats = new Map<
      string,
      {
        calls: number;
        errors: number;
        latencyWeighted: number;
        maxLatency: number;
        first: Date;
        last: Date;
      }
    >();

    for (const edge of allEdges) {
      const src = ensureNode(
        edge.sourceId,
        edge.sourceName,
        edge.sourceKind,
        edge.origin,
        edge.environment,
        {
          namespace: edge.sourceNamespace ?? null,
          technology: edge.sourceTechnology ?? null,
        },
      );
      const dst = ensureNode(
        edge.targetId,
        edge.targetName,
        edge.targetKind,
        edge.origin,
        edge.environment,
        {
          namespace: edge.targetNamespace ?? null,
          technology: edge.targetTechnology ?? null,
          category: edge.targetCategory ?? edge.targetKind,
        },
      );
      src.outgoingCount += 1;
      dst.incomingCount += 1;

      if (!serviceBuckets.has(edge.targetId)) {
        const cur = depTargetStats.get(edge.targetId);
        const f = new Date(edge.firstSeenAt);
        const l = new Date(edge.lastSeenAt);
        if (!cur) {
          depTargetStats.set(edge.targetId, {
            calls: edge.callCount,
            errors: edge.errorCount,
            latencyWeighted: edge.avgLatencyMs * edge.callCount,
            maxLatency: edge.maxLatencyMs,
            first: f,
            last: l,
          });
        } else {
          cur.calls += edge.callCount;
          cur.errors += edge.errorCount;
          cur.latencyWeighted += edge.avgLatencyMs * edge.callCount;
          if (edge.maxLatencyMs > cur.maxLatency)
            cur.maxLatency = edge.maxLatencyMs;
          if (f < cur.first) cur.first = f;
          if (l > cur.last) cur.last = l;
        }
      }
    }

    for (const [nodeId, stat] of depTargetStats.entries()) {
      const node = nodesMap.get(nodeId);
      if (!node) continue;
      const sampleDurs = targetDurationsByEdgeTarget.get(nodeId) ?? [];
      const pct = sampleDurs.length > 0 ? computePercentiles(sampleDurs) : null;
      const errRate =
        stat.calls > 0
          ? Number(((stat.errors / stat.calls) * 100).toFixed(1))
          : 0;
      const avg =
        pct?.avg ??
        (stat.calls > 0 ? Math.round(stat.latencyWeighted / stat.calls) : null);
      node.requestCount = stat.calls;
      node.errorCount = stat.errors;
      node.errorRate = errRate;
      node.throughputRpm = Number((stat.calls / windowMinutes).toFixed(2));
      node.avgLatencyMs = avg;
      node.p50LatencyMs = pct?.p50 ?? null;
      node.p95LatencyMs =
        pct?.p95 ?? (stat.maxLatency > 0 ? stat.maxLatency : null);
      node.p99LatencyMs = pct?.p99 ?? null;
      node.firstSeenAt = stat.first.toISOString();
      node.lastSeenAt = stat.last.toISOString();
      node.health = classifyServiceHealth({
        requestCount: stat.calls,
        errorRatePercent: errRate,
        avgLatencyMs: avg,
        p95LatencyMs: node.p95LatencyMs,
        slowThresholdMs,
        lastSeenAt: stat.last,
        staleAfterMs: Math.max(windowMinutes * 60_000 * 2, 24 * 60 * 60_000),
      });
      node.healthLabel = healthToDisplayLabel(node.health);
      if (node.kind === "unknown") {
        node.dataQualityWarnings = [
          "Missing semantic attribute (e.g. db.system, messaging.system, or server.address) to classify vendor.",
        ];
      }
    }

    const kindRank: Record<DependencyNodeKind, number> = {
      frontend: 0,
      service: 1,
      api: 2,
      broker: 3,
      database: 4,
      cache: 5,
      external: 6,
      infrastructure: 7,
      unknown: 8,
    };
    const sortedAllNodes = Array.from(nodesMap.values()).sort(
      (a, b) =>
        kindRank[a.kind] - kindRank[b.kind] || b.requestCount - a.requestCount,
    );

    // Apply optional server-side filters & safe caps to keep large graphs responsive.
    const maxNodes = Math.min(query.maxNodes ?? 200, 500);
    const maxEdges = Math.min(query.maxEdges ?? 400, 1000);
    const qSearch = query.search?.trim().toLowerCase() ?? "";

    let nodes = sortedAllNodes.filter((n) => {
      if (query.kind && query.kind !== "all" && n.kind !== query.kind)
        return false;
      if (query.health && query.health !== "all" && n.health !== query.health)
        return false;
      if (
        qSearch &&
        !n.name.toLowerCase().includes(qSearch) &&
        !n.technology?.toLowerCase().includes(qSearch) &&
        !n.category?.toLowerCase().includes(qSearch) &&
        !n.namespace?.toLowerCase().includes(qSearch)
      ) {
        return false;
      }
      return true;
    });

    let truncated = false;
    if (nodes.length > maxNodes) {
      nodes = nodes.slice(0, maxNodes);
      truncated = true;
    }
    const allowedNodeIds = new Set(nodes.map((n) => n.id));
    let edges = allEdges.filter(
      (e) => allowedNodeIds.has(e.sourceId) && allowedNodeIds.has(e.targetId),
    );
    if (edges.length > maxEdges) {
      edges = edges.slice(0, maxEdges);
      truncated = true;
    }

    const dependencyFailures = detectDependencyFailures(edges, slowThresholdMs);

    const response: ServiceMapResponse = {
      projectId,
      environment: env ?? null,
      from: from.toISOString(),
      to: to.toISOString(),
      windowMinutes,
      slowThresholdMs,
      hasTelemetry: sortedAllNodes.length > 0,
      cacheHit: false,
      generatedAt: new Date().toISOString(),
      truncated,
      nodes,
      edges,
      dependencyFailures,
      summary: {
        totalNodes: nodes.length,
        totalEdges: edges.length,
        discoveredEdges: edges.filter((e) => e.origin === "discovered").length,
        manualEdges: edges.filter((e) => e.origin === "manual").length,
        healthyNodes: nodes.filter((n) => n.health === "healthy").length,
        degradedNodes: nodes.filter((n) => n.health === "degraded").length,
        unhealthyNodes: nodes.filter((n) => n.health === "unhealthy").length,
        unknownNodes: nodes.filter((n) => n.health === "unknown").length,
        activeFailures: dependencyFailures.length,
        applicationServices: nodes.filter(
          (n) => n.kind === "service" || n.kind === "api",
        ).length,
        frontendApps: nodes.filter((n) => n.kind === "frontend").length,
        databases: nodes.filter((n) => n.kind === "database").length,
        caches: nodes.filter((n) => n.kind === "cache").length,
        brokers: nodes.filter((n) => n.kind === "broker").length,
        externalServices: nodes.filter((n) => n.kind === "external").length,
        infrastructureNodes: nodes.filter((n) => n.kind === "infrastructure")
          .length,
        dataQualityWarningCount: nodes.reduce(
          (acc, n) => acc + (n.dataQualityWarnings?.length ?? 0),
          0,
        ),
      },
      facets: {
        environments: Array.from(
          new Set(
            [...envFacets, ...storedDeps.map((d) => d.environment)].filter(
              Boolean,
            ),
          ),
        ).sort(),
        services: sortedAllNodes
          .filter((n) => n.kind === "service" || n.kind === "frontend")
          .map((n) => n.name)
          .sort(),
        kinds: Array.from(new Set(sortedAllNodes.map((n) => n.kind))).sort(),
        technologies: Array.from(
          new Set(
            sortedAllNodes
              .map((n) => n.technology)
              .filter((t): t is string => Boolean(t)),
          ),
        ).sort(),
      },
    };

    if (!hasPostFilter) {
      if (this.mapCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = this.mapCache.keys().next().value;
        if (oldestKey) this.mapCache.delete(oldestKey);
      }
      this.mapCache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        value: response,
      });
    }

    return response;
  }

  async getImpactAnalysis(
    ownerId: string,
    projectId: string,
    nodeId: string,
    query: { environment?: string; from?: string; to?: string },
  ): Promise<ImpactAnalysisResult> {
    const map = await this.getServiceMap(ownerId, projectId, query);
    return computeImpactAnalysis(
      decodeURIComponent(nodeId),
      map.nodes.map((n) => ({
        id: n.id,
        name: n.name,
        kind: n.kind,
        health: n.health,
        errorRate: n.errorRate,
        requestCount: n.requestCount,
      })),
      map.edges.map((e) => ({
        id: e.id,
        sourceId: e.sourceId,
        targetId: e.targetId,
        origin: e.origin,
        callCount: e.callCount,
        errorCount: e.errorCount,
        errorRate: e.errorRate,
        avgLatencyMs: e.avgLatencyMs,
        timeoutCount: e.timeoutCount,
        connectionErrorCount: e.connectionErrorCount,
      })),
    );
  }

  async getServiceDetail(
    ownerId: string,
    projectId: string,
    rawNodeId: string,
    query: Omit<ArchitectureQueryDto, "projectId">,
  ) {
    const nodeId = decodeURIComponent(rawNodeId);
    const project = await this.assertAccess(ownerId, projectId, "VIEWER");
    const map = await this.getServiceMap(ownerId, projectId, {
      ...query,
      includeInfrastructure: query.includeInfrastructure ?? true,
    });
    const node = map.nodes.find((n) => n.id === nodeId);
    if (!node) {
      throw new NotFoundException("Service or dependency node not found.");
    }

    const incomingDependencies = map.edges.filter(
      (e) => e.targetId === node.id,
    );
    const outgoingDependencies = map.edges.filter(
      (e) => e.sourceId === node.id,
    );
    const impact = computeImpactAnalysis(
      node.id,
      map.nodes.map((n) => ({
        id: n.id,
        name: n.name,
        kind: n.kind,
        health: n.health,
        errorRate: n.errorRate,
        requestCount: n.requestCount,
      })),
      map.edges.map((e) => ({
        id: e.id,
        sourceId: e.sourceId,
        targetId: e.targetId,
        origin: e.origin,
        callCount: e.callCount,
        errorCount: e.errorCount,
        errorRate: e.errorRate,
        avgLatencyMs: e.avgLatencyMs,
        timeoutCount: e.timeoutCount,
        connectionErrorCount: e.connectionErrorCount,
      })),
    );

    const sampleTraceIds = Array.from(
      new Set([
        ...incomingDependencies.flatMap((e) => e.sampleTraceIds),
        ...outgoingDependencies.flatMap((e) => e.sampleTraceIds),
      ]),
    ).slice(0, 15);

    const bareServiceName = node.name.includes("/")
      ? node.name.split("/").slice(1).join("/")
      : node.name;
    const isLogicalService =
      node.kind === "service" || node.kind === "frontend";

    const traceQuery: Record<string, unknown> = { projectId: project._id };
    if (query.environment && query.environment !== "all") {
      traceQuery.environment = query.environment.trim().toLowerCase();
    }
    if (isLogicalService) {
      traceQuery.serviceName = bareServiceName;
      if (node.namespace) {
        traceQuery.serviceNamespace = node.namespace;
      }
    } else if (sampleTraceIds.length > 0) {
      traceQuery.traceId = { $in: sampleTraceIds };
    }

    const [relatedTraces, relatedErrors, relatedIssues] = await Promise.all([
      isLogicalService || sampleTraceIds.length > 0
        ? this.traceModel
            .find(traceQuery)
            .sort({ startedAt: -1 })
            .limit(12)
            .lean()
            .exec()
        : Promise.resolve([]),
      this.errorGroupModel
        .find({
          projectId: project._id,
          $or: [
            ...(isLogicalService
              ? [{ affectedServices: bareServiceName }]
              : []),
            ...(sampleTraceIds.length > 0
              ? [{ latestTraceId: { $in: sampleTraceIds } }]
              : []),
          ],
        })
        .sort({ lastSeenAt: -1 })
        .limit(10)
        .lean()
        .exec(),
      this.issueModel
        .find({
          projectId: project._id,
          $or: [
            { serviceName: bareServiceName },
            { serviceName: node.name },
            { affectedServices: bareServiceName },
            ...(sampleTraceIds.length > 0
              ? [{ sampleTraceIds: { $in: sampleTraceIds } }]
              : []),
          ],
        })
        .sort({ priorityScore: -1, lastSeenAt: -1 })
        .limit(10)
        .lean()
        .exec(),
    ]);

    return {
      node,
      incomingDependencies,
      outgoingDependencies,
      impact,
      recentErrors: relatedErrors.map((e) => ({
        id: String(e._id),
        name: e.name,
        title: e.title,
        message: e.message,
        status: e.status,
        occurrenceCount: e.occurrenceCount,
        latestTraceId: e.latestTraceId,
        lastSeenAt: e.lastSeenAt.toISOString(),
      })),
      relatedTraces: relatedTraces.map((t) => ({
        id: String(t._id),
        traceId: t.traceId,
        serviceName: t.serviceName,
        environment: t.environment,
        operationName: t.operationName,
        httpMethod: t.httpMethod,
        statusCode: t.statusCode,
        duration: t.duration,
        status: t.status,
        errorCount: t.errorCount,
        startedAt: t.startedAt.toISOString(),
      })),
      relatedIssues: relatedIssues.map((i) => ({
        id: String(i._id),
        title: i.title,
        category: i.category,
        severity: i.severity,
        status: i.status,
        priorityScore: i.priorityScore,
        occurrenceCount: i.occurrenceCount,
        lastSeenAt: i.lastSeenAt.toISOString(),
      })),
    };
  }

  async getDependencyDetail(
    ownerId: string,
    projectId: string,
    dependencyId: string,
    query: { environment?: string; from?: string; to?: string },
  ) {
    const project = await this.assertAccess(ownerId, projectId, "VIEWER");
    const map = await this.getServiceMap(ownerId, projectId, {
      ...query,
      includeInfrastructure: true,
    });
    const edge = map.edges.find((e) => e.id === dependencyId);
    if (!edge) {
      throw new NotFoundException("Dependency relationship not found.");
    }

    const traces =
      edge.sampleTraceIds.length > 0
        ? await this.traceModel
            .find({
              projectId: project._id,
              traceId: { $in: edge.sampleTraceIds },
            })
            .sort({ startedAt: -1 })
            .limit(12)
            .lean()
            .exec()
        : [];

    const relatedErrors = await this.errorGroupModel
      .find({
        projectId: project._id,
        $or: [
          ...(edge.sampleTraceIds.length > 0
            ? [{ latestTraceId: { $in: edge.sampleTraceIds } }]
            : []),
          { affectedServices: edge.sourceName },
        ],
      })
      .sort({ lastSeenAt: -1 })
      .limit(10)
      .lean()
      .exec();

    const relatedIssues = await this.issueModel
      .find({
        projectId: project._id,
        $or: [
          ...(edge.sampleTraceIds.length > 0
            ? [{ sampleTraceIds: { $in: edge.sampleTraceIds } }]
            : []),
          { serviceName: edge.sourceName },
          { affectedServices: edge.sourceName },
        ],
      })
      .sort({ priorityScore: -1, lastSeenAt: -1 })
      .limit(8)
      .lean()
      .exec();

    const failureAlert =
      map.dependencyFailures.find((f) => f.dependencyId === edge.id) ?? null;

    const evidenceExplanation = failureAlert
      ? failureAlert.evidence
      : edge.errorCount > 0
        ? `${edge.sourceName} → ${edge.targetName} recorded ${edge.errorCount} isolated error(s) out of ${edge.callCount} calls (${edge.errorRate}%). Not currently flagged as a systemic dependency outage.`
        : edge.callCount === 0
          ? `Manually configured relationship with no matching telemetry in the selected time window.`
          : `${edge.sourceName} → ${edge.targetName} is operating cleanly with ${edge.callCount} calls, ${edge.avgLatencyMs}ms avg latency, and 0 errors in the selected window.`;

    return {
      edge,
      failureAlert,
      evidenceExplanation,
      relatedTraces: traces.map((t) => ({
        id: String(t._id),
        traceId: t.traceId,
        serviceName: t.serviceName,
        operationName: t.operationName,
        httpMethod: t.httpMethod,
        statusCode: t.statusCode,
        duration: t.duration,
        status: t.status,
        startedAt: t.startedAt.toISOString(),
      })),
      relatedErrors: relatedErrors.map((e) => ({
        id: String(e._id),
        name: e.name,
        title: e.title,
        message: e.message,
        status: e.status,
        occurrenceCount: e.occurrenceCount,
        latestTraceId: e.latestTraceId,
        lastSeenAt: e.lastSeenAt.toISOString(),
      })),
      relatedIssues: relatedIssues.map((i) => ({
        id: String(i._id),
        title: i.title,
        category: i.category,
        severity: i.severity,
        status: i.status,
        priorityScore: i.priorityScore,
        lastSeenAt: i.lastSeenAt.toISOString(),
      })),
    };
  }

  async compareServices(
    ownerId: string,
    projectId: string,
    query: {
      environment?: string;
      from?: string;
      to?: string;
      services?: string;
    },
  ) {
    const map = await this.getServiceMap(ownerId, projectId, query);
    const requested = query.services
      ? query.services
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      : [];

    const serviceNodes = map.nodes.filter((n) => {
      if (n.kind !== "service") return false;
      if (requested.length === 0) return true;
      return requested.includes(n.name.toLowerCase());
    });

    const sortedByP95 = serviceNodes
      .filter((s) => s.p95LatencyMs !== null)
      .sort((a, b) => (a.p95LatencyMs ?? 0) - (b.p95LatencyMs ?? 0));
    const fastestP95 = sortedByP95[0]?.p95LatencyMs ?? null;
    const lowestErr =
      serviceNodes.length > 0
        ? Math.min(...serviceNodes.map((s) => s.errorRate))
        : 0;

    const highlights: string[] = [];
    if (sortedByP95.length >= 2) {
      const slowest = sortedByP95[sortedByP95.length - 1];
      const fastest = sortedByP95[0];
      if (
        fastest.p95LatencyMs &&
        slowest.p95LatencyMs &&
        slowest.p95LatencyMs >= fastest.p95LatencyMs * 1.5
      ) {
        const ratio = (slowest.p95LatencyMs / fastest.p95LatencyMs).toFixed(1);
        highlights.push(
          `${slowest.name} P95 latency (${slowest.p95LatencyMs}ms) is ${ratio}x slower than ${fastest.name} (${fastest.p95LatencyMs}ms).`,
        );
      }
    }
    const highestErrNode = [...serviceNodes].sort(
      (a, b) => b.errorRate - a.errorRate,
    )[0];
    if (
      highestErrNode &&
      highestErrNode.errorRate >= 3 &&
      highestErrNode.errorRate >= lowestErr + 2
    ) {
      highlights.push(
        `${highestErrNode.name} shows elevated error rate (${highestErrNode.errorRate}% vs ${lowestErr}% lowest peer).`,
      );
    }

    return {
      environment: map.environment,
      from: map.from,
      to: map.to,
      services: serviceNodes.map((s) => ({
        id: s.id,
        name: s.name,
        health: s.health,
        requestCount: s.requestCount,
        throughputRpm: s.throughputRpm,
        errorCount: s.errorCount,
        errorRate: s.errorRate,
        avgLatencyMs: s.avgLatencyMs,
        p50LatencyMs: s.p50LatencyMs,
        p95LatencyMs: s.p95LatencyMs,
        p99LatencyMs: s.p99LatencyMs,
        p95DeltaVsFastestMs:
          fastestP95 !== null && s.p95LatencyMs !== null
            ? s.p95LatencyMs - fastestP95
            : null,
        openIssueCount: s.openIssueCount,
      })),
      highlights,
    };
  }

  async getRequestFlow(ownerId: string, projectId: string, traceId: string) {
    const project = await this.assertAccess(ownerId, projectId, "VIEWER");
    const slowThresholdMs =
      project.slowTraceThresholdMs ?? this.defaultSlowThresholdMs;

    const [trace, spans] = await Promise.all([
      this.traceModel
        .findOne({ projectId: project._id, traceId })
        .lean()
        .exec(),
      this.spanModel
        .find({ projectId: project._id, traceId })
        .sort({ startedAt: 1 })
        .lean()
        .exec(),
    ]);

    if (!trace && spans.length === 0) {
      throw new NotFoundException("Trace not found.");
    }

    const flow = buildTraceRequestFlow(
      spans.map((s) => ({
        traceId: s.traceId,
        spanId: s.spanId,
        parentSpanId: s.parentSpanId,
        serviceName: s.serviceName,
        serviceNamespace: s.serviceNamespace ?? null,
        serviceVersion: s.serviceVersion ?? null,
        serviceInstanceId: s.serviceInstanceId ?? null,
        spanKind: s.spanKind ?? null,
        environment: s.environment,
        eventType: s.eventType,
        operationName: s.operationName,
        duration: s.duration,
        status: s.status,
        startedAt: s.startedAt,
        request: s.request,
        response: s.response,
        error: s.error,
        otel: s.otel ?? null,
        metadata: s.metadata,
      })),
      slowThresholdMs,
    );

    const servicesVisited = Array.from(new Set(flow.map((f) => f.serviceName)));

    return {
      traceId,
      environment: trace?.environment ?? spans[0]?.environment ?? "unknown",
      totalDurationMs:
        trace?.duration ??
        flow.reduce((m, s) => Math.max(m, s.startOffsetMs + s.durationMs), 0),
      status:
        trace?.status ??
        (flow.some((f) => f.status === "error") ? "error" : "ok"),
      slowThresholdMs,
      servicesVisited,
      slowSpanCount: flow.filter((f) => f.isSlow).length,
      failingDependencyCount: flow.filter((f) => f.isFailingDependency).length,
      spans: flow,
    };
  }

  async createManualDependency(
    ownerId: string,
    dto: CreateManualDependencyDto,
  ) {
    const project = await this.assertAccess(
      ownerId,
      dto.projectId,
      "DEVELOPER",
    );
    const env = dto.environment.trim().toLowerCase();
    const sourceNs = normalizeNamespace(dto.sourceNamespace);
    const targetNs = normalizeNamespace(dto.targetNamespace);
    const sourceId = sourceNs
      ? makeLogicalServiceId(dto.sourceKind, dto.sourceName, sourceNs)
      : makeNodeId(dto.sourceKind, dto.sourceName);
    const targetId = targetNs
      ? makeLogicalServiceId(dto.targetKind, dto.targetName, targetNs)
      : makeNodeId(dto.targetKind, dto.targetName);

    if (sourceId === targetId) {
      throw new ConflictException("A service cannot depend on itself.");
    }

    const existing = await this.dependencyModel
      .findOne({ projectId: project._id, environment: env, sourceId, targetId })
      .exec();
    if (existing) {
      throw new ConflictException(
        `Dependency ${dto.sourceName} → ${dto.targetName} already exists in ${env} (${existing.origin}).`,
      );
    }

    const now = new Date();
    const created = await this.dependencyModel.create({
      projectId: project._id,
      environment: env,
      sourceId,
      sourceName: formatServiceDisplayName(dto.sourceName, sourceNs),
      sourceKind: dto.sourceKind,
      sourceNamespace: sourceNs,
      targetId,
      targetName: formatServiceDisplayName(dto.targetName, targetNs),
      targetKind: dto.targetKind,
      targetNamespace: targetNs,
      origin: "manual",
      edgeKind:
        dto.targetKind === "database"
          ? "db"
          : dto.targetKind === "cache"
            ? "cache"
            : dto.targetKind === "broker"
              ? "async"
              : dto.targetKind === "infrastructure"
                ? "infra"
                : dto.targetKind === "external"
                  ? "external"
                  : "sync",
      protocol: dto.protocol?.trim() || null,
      description: dto.description?.trim() || null,
      evidence: "manually configured dependency",
      firstSeenAt: now,
      lastSeenAt: now,
      callCount: 0,
      errorCount: 0,
      timeoutCount: 0,
      connectionErrorCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      sampleTraceIds: [],
      enabled: true,
    });

    this.invalidateProjectCache(dto.projectId);
    return created.toJSON();
  }

  async deleteDependency(
    ownerId: string,
    projectId: string,
    dependencyId: string,
  ) {
    const project = await this.assertAccess(ownerId, projectId, "DEVELOPER");
    if (!Types.ObjectId.isValid(dependencyId)) {
      throw new NotFoundException("Dependency not found.");
    }
    const deleted = await this.dependencyModel
      .findOneAndDelete({
        _id: new Types.ObjectId(dependencyId),
        projectId: project._id,
      })
      .exec();
    if (!deleted) {
      throw new NotFoundException("Dependency not found.");
    }
    this.invalidateProjectCache(projectId);
    return { deleted: true as const };
  }

  async runRediscovery(
    ownerId: string,
    projectId: string,
    environment?: string,
  ) {
    const project = await this.assertAccess(ownerId, projectId, "DEVELOPER");
    const result = await this.discoveryService.rediscoverProject(
      project._id,
      environment,
    );
    this.invalidateProjectCache(projectId);
    return result;
  }
}
