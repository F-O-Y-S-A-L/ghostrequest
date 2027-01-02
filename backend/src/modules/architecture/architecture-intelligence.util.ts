import {
  extractDestinationHost,
  redactStringSecrets,
} from '../telemetry/telemetry-sanitizer.util.js';
import type { SpanOtelContext } from '../telemetry/schemas/span.schema.js';
import type {
  DependencyEdgeKind,
  DependencyNodeKind,
  DependencyOrigin,
} from './schemas/service-dependency.schema.js';

export type ServiceHealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
export type HealthDisplayLabel = 'Healthy' | 'Degraded' | 'Critical' | 'No Data';

export function healthToDisplayLabel(status: ServiceHealthStatus): HealthDisplayLabel {
  switch (status) {
    case 'healthy':
      return 'Healthy';
    case 'degraded':
      return 'Degraded';
    case 'unhealthy':
      return 'Critical';
    default:
      return 'No Data';
  }
}

export interface SpanForDiscovery {
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
  serviceName: string;
  serviceNamespace?: string | null;
  serviceVersion?: string | null;
  serviceInstanceId?: string | null;
  spanKind?: number | null;
  environment: string;
  eventType: string;
  operationName: string;
  duration: number;
  status: string;
  startedAt: Date;
  request?: { method?: string; route?: string; url?: string } | null;
  response?: { statusCode?: number; duration?: number; outcome?: string } | null;
  error?: { name?: string; message?: string } | null;
  otel?: SpanOtelContext | null;
  metadata?: Record<string, unknown> | null;
}

export interface DiscoveredEdgeAggregate {
  environment: string;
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
  protocol: string | null;
  callCount: number;
  errorCount: number;
  timeoutCount: number;
  connectionErrorCount: number;
  totalLatencyMs: number;
  maxLatencyMs: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  sampleTraceIds: string[];
  lastErrorMessage: string | null;
  lastErrorAt: Date | null;
}

export interface LatencyPercentiles {
  avg: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  min: number | null;
  max: number | null;
}

export interface GraphNodeRef {
  id: string;
  name: string;
  kind: DependencyNodeKind;
  health: ServiceHealthStatus;
  errorRate: number;
  requestCount: number;
}

export interface GraphEdgeRef {
  id: string;
  sourceId: string;
  targetId: string;
  origin: DependencyOrigin;
  callCount: number;
  errorCount: number;
  errorRate: number;
  avgLatencyMs: number;
  timeoutCount: number;
  connectionErrorCount: number;
}

export interface ImpactDependent {
  nodeId: string;
  nodeName: string;
  nodeKind: DependencyNodeKind;
  health: ServiceHealthStatus;
  depth: number;
  impactScore: number;
  relation: 'direct' | 'transitive';
  evidence: string;
}

export interface CriticalPath {
  nodeIds: string[];
  nodeNames: string[];
  callCount: number;
  errorRate: number;
}

export interface ImpactAnalysisResult {
  targetNodeId: string;
  targetNodeName: string;
  targetNodeKind: DependencyNodeKind;
  targetHealth: ServiceHealthStatus;
  directDependentsCount: number;
  transitiveDependentsCount: number;
  totalAffectedCount: number;
  blastRadiusScore: number;
  affectedDependents: ImpactDependent[];
  criticalPaths: CriticalPath[];
  evidenceSummary: string;
}

export interface DependencyFailureAlert {
  dependencyId: string;
  sourceId: string;
  sourceName: string;
  targetId: string;
  targetName: string;
  targetKind: DependencyNodeKind;
  environment: string;
  failureType:
    | 'database_failure'
    | 'external_api_failure'
    | 'service_communication_failure'
    | 'repeated_timeouts'
    | 'connection_failures';
  severity: 'critical' | 'high' | 'medium';
  callCount: number;
  errorCount: number;
  errorRate: number;
  timeoutCount: number;
  connectionErrorCount: number;
  avgLatencyMs: number;
  evidence: string;
  sampleTraceIds: string[];
  lastErrorMessage: string | null;
  lastSeenAt: string;
}

export interface FlowSpanNode {
  spanId: string;
  parentSpanId: string | null;
  serviceName: string;
  eventType: string;
  operationName: string;
  startedAt: string;
  startOffsetMs: number;
  durationMs: number;
  status: 'ok' | 'error';
  statusCode: number | null;
  depth: number;
  isSlow: boolean;
  isFailingDependency: boolean;
  dependencyTarget: string | null;
  dependencyKind: DependencyNodeKind | null;
  errorName: string | null;
  errorMessage: string | null;
}

const TIMEOUT_RE = /\b(timeout|timed?\s*out|etimedout|deadline\s*exceeded|abort(?:ed|error))\b/i;
const CONN_RE =
  /\b(econnrefused|econnreset|enotfound|ehostunreach|epipe|connection\s*(?:refused|reset|closed|failed|error)|socket\s*hang\s*up|pool\s*exhausted|network\s*error)\b/i;

export function makeNodeId(kind: DependencyNodeKind, name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.:/_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 160);
  return `${kind}:${clean || 'unknown'}`;
}

export function normalizeNamespace(ns?: string | null): string | null {
  if (!ns || typeof ns !== 'string') return null;
  const clean = ns
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return clean || null;
}

/**
 * Canonical logical service identity scoped to (namespace, name).
 * When namespace is omitted, matches `makeNodeId(kind, name)` for full backward compatibility.
 */
export function makeLogicalServiceId(
  kind: DependencyNodeKind,
  name: string,
  namespace?: string | null,
): string {
  const ns = normalizeNamespace(namespace);
  const cleanName = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.:/_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  if (ns) {
    return `${kind}:${ns}/${cleanName || 'unknown'}`;
  }
  return `${kind}:${cleanName || 'unknown'}`;
}

export function formatServiceDisplayName(
  name: string,
  namespace?: string | null,
): string {
  const ns = namespace?.trim();
  const clean = name.trim() || 'unknown-service';
  return ns ? `${ns}/${clean}` : clean;
}

function getOtelField(span: SpanForDiscovery, key: keyof SpanOtelContext): string | null {
  const fromOtel = span.otel?.[key];
  if (typeof fromOtel === 'string' && fromOtel.trim()) {
    return fromOtel.trim();
  }
  const nested =
    span.metadata?.otelContext &&
    typeof span.metadata.otelContext === 'object' &&
    !Array.isArray(span.metadata.otelContext)
      ? (span.metadata.otelContext as Record<string, unknown>)
      : null;
  const fromNested = nested?.[key];
  if (typeof fromNested === 'string' && fromNested.trim()) {
    return fromNested.trim();
  }
  const fromMeta = span.metadata?.[key];
  if (typeof fromMeta === 'string' && fromMeta.trim()) {
    return fromMeta.trim();
  }
  return null;
}

const FRONTEND_FRAMEWORKS = new Set([
  'react',
  'vue',
  'angular',
  'svelte',
  'solid',
  'next.js-client',
  'nextjs-client',
  'nuxt-client',
  'browser',
  'rum',
]);

const KNOWN_TECHNOLOGIES: Array<{ pattern: RegExp; label: string; isFrontend?: boolean }> = [
  { pattern: /\bnestjs\b|\b@nestjs\b/i, label: 'nestjs' },
  { pattern: /\bexpress\b/i, label: 'express' },
  { pattern: /\bfastify\b/i, label: 'fastify' },
  { pattern: /\bnext\.?js\b/i, label: 'nextjs' },
  { pattern: /\breact\b/i, label: 'react', isFrontend: true },
  { pattern: /\bvue\b/i, label: 'vue', isFrontend: true },
  { pattern: /\bangular\b/i, label: 'angular', isFrontend: true },
  { pattern: /\bdjango\b/i, label: 'django' },
  { pattern: /\bfastapi\b/i, label: 'fastapi' },
  { pattern: /\bflask\b/i, label: 'flask' },
  { pattern: /\blaravel\b/i, label: 'laravel' },
  { pattern: /\bspring[\s-]?boot\b|\bspring\b/i, label: 'spring-boot' },
  { pattern: /\b\.?net\b|\baspnet\b|\bcsharp\b|\bdotnet\b/i, label: 'dotnet' },
  { pattern: /\bgolang\b|\b^go$\b|\bgin\b|\bfiber\b|\becho\b/i, label: 'go' },
  { pattern: /\bnodejs\b|\bnode\.js\b/i, label: 'nodejs' },
  { pattern: /\bpython\b/i, label: 'python' },
  { pattern: /\bjava\b/i, label: 'java' },
  { pattern: /\bphp\b/i, label: 'php' },
  { pattern: /\bwebjs\b|\bbrowser\b/i, label: 'browser-js', isFrontend: true },
];

export interface ServiceClassification {
  kind: 'service' | 'frontend';
  technology: string | null;
  sdkLanguage: string | null;
  runtime: string | null;
  frameworks: string[];
  missingServiceName: boolean;
}

/**
 * Classifies a logical service from verified OTel/SDK attributes only.
 * Never infers technology or frontend status from the service name alone.
 */
export function classifyServiceFromSpan(span: SpanForDiscovery): ServiceClassification {
  const sdkLang = getOtelField(span, 'sdkLanguage')?.toLowerCase() ?? null;
  const runtime = getOtelField(span, 'runtimeName')?.toLowerCase() ?? null;
  const framework = getOtelField(span, 'framework')?.toLowerCase() ?? null;
  const sdkName = getOtelField(span, 'sdkName')?.toLowerCase() ?? null;
  const sourceType = getOtelField(span, 'sourceType')?.toLowerCase() ?? null;
  const missingServiceName =
    span.otel?.missingServiceName === true ||
    span.metadata?.missingServiceName === true ||
    !span.serviceName?.trim() ||
    span.serviceName.trim().toLowerCase() === 'unknown-service';

  const frameworks = new Set<string>();
  let technology: string | null = null;
  let isFrontend = sourceType === 'browser' || sdkLang === 'webjs';

  if (framework) {
    frameworks.add(framework);
    if (FRONTEND_FRAMEWORKS.has(framework)) {
      isFrontend = true;
    }
  }

  const evidenceTokens = [framework, runtime, sdkLang, sdkName].filter(
    (v): v is string => Boolean(v),
  );
  for (const token of evidenceTokens) {
    for (const entry of KNOWN_TECHNOLOGIES) {
      if (entry.pattern.test(token)) {
        if (!technology) technology = entry.label;
        if (entry.isFrontend && sourceType !== 'server') {
          isFrontend = true;
        }
        break;
      }
    }
    if (technology) break;
  }

  // Prefer explicit framework over generic language if both exist.
  if (framework) {
    for (const entry of KNOWN_TECHNOLOGIES) {
      if (entry.pattern.test(framework)) {
        technology = entry.label;
        break;
      }
    }
  }

  return {
    kind: isFrontend ? 'frontend' : 'service',
    technology,
    sdkLanguage: sdkLang,
    runtime,
    frameworks: Array.from(frameworks),
    missingServiceName,
  };
}

export interface TargetClassification {
  kind: DependencyNodeKind;
  name: string;
  protocol: string;
  technology: string | null;
  category: string | null;
  edgeKind: DependencyEdgeKind;
  messagingSystem?: string | null;
  messagingDestination?: string | null;
  evidence: string;
}

export function classifyExternalHost(
  host: string,
  url?: string | null,
  graphqlOperationType?: string | null,
): { category: string; technology: string | null; protocol: string } {
  const h = host.toLowerCase();
  const u = (url ?? '').toLowerCase();

  // AI APIs
  if (h.includes('api.openai.com') || h.endsWith('.openai.azure.com')) {
    return { category: 'ai', technology: 'openai', protocol: 'https' };
  }
  if (
    h.includes('generativelanguage.googleapis.com') ||
    h.includes('aiplatform.googleapis.com')
  ) {
    return { category: 'ai', technology: 'gemini', protocol: 'https' };
  }
  if (h.includes('api.anthropic.com')) {
    return { category: 'ai', technology: 'anthropic', protocol: 'https' };
  }

  // Payment gateways
  if (h.includes('stripe.com')) {
    return { category: 'payment', technology: 'stripe', protocol: 'https' };
  }
  if (h.includes('paypal.com')) {
    return { category: 'payment', technology: 'paypal', protocol: 'https' };
  }
  if (h.includes('razorpay.com')) {
    return { category: 'payment', technology: 'razorpay', protocol: 'https' };
  }
  if (h.includes('adyen.com')) {
    return { category: 'payment', technology: 'adyen', protocol: 'https' };
  }

  // Email providers
  if (h.includes('api.resend.com')) {
    return { category: 'email', technology: 'resend', protocol: 'https' };
  }
  if (h.includes('sendgrid.com') || h.includes('sendgrid.net')) {
    return { category: 'email', technology: 'sendgrid', protocol: 'https' };
  }
  if (h.includes('mailgun.net')) {
    return { category: 'email', technology: 'mailgun', protocol: 'https' };
  }
  if (h.includes('postmarkapp.com')) {
    return { category: 'email', technology: 'postmark', protocol: 'https' };
  }
  if (/^email\.[a-z0-9-]+\.amazonaws\.com$/i.test(h)) {
    return { category: 'email', technology: 'aws-ses', protocol: 'https' };
  }

  // Authentication providers
  if (h.endsWith('.auth0.com')) {
    return { category: 'auth', technology: 'auth0', protocol: 'https' };
  }
  if (h.endsWith('.okta.com') || h.endsWith('.oktapreview.com')) {
    return { category: 'auth', technology: 'okta', protocol: 'https' };
  }
  if (h.includes('clerk.com') || h.includes('clerk.dev')) {
    return { category: 'auth', technology: 'clerk', protocol: 'https' };
  }
  if (h.includes('identitytoolkit.googleapis.com') || h.includes('securetoken.googleapis.com')) {
    return { category: 'auth', technology: 'firebase-auth', protocol: 'https' };
  }
  if (/^cognito-idp\.[a-z0-9-]+\.amazonaws\.com$/i.test(h)) {
    return { category: 'auth', technology: 'aws-cognito', protocol: 'https' };
  }
  if (h.includes('oauth2.googleapis.com') || h.includes('accounts.google.com')) {
    return { category: 'auth', technology: 'google-oauth', protocol: 'https' };
  }

  // GraphQL
  if (graphqlOperationType || u.includes('/graphql')) {
    return { category: 'graphql', technology: 'graphql', protocol: 'http' };
  }

  return { category: 'rest', technology: null, protocol: 'http' };
}

export function isTimeoutError(span: Pick<SpanForDiscovery, 'error' | 'response'>): boolean {
  if (span.response?.statusCode === 504 || span.response?.statusCode === 408) return true;
  const hay = `${span.error?.name ?? ''} ${span.error?.message ?? ''}`;
  return TIMEOUT_RE.test(hay);
}

export function isConnectionError(span: Pick<SpanForDiscovery, 'error'>): boolean {
  const hay = `${span.error?.name ?? ''} ${span.error?.message ?? ''}`;
  return CONN_RE.test(hay);
}

export function inferDbTarget(span: SpanForDiscovery): TargetClassification {
  const meta = span.metadata ?? {};
  const rawSystem =
    getOtelField(span, 'dbSystem') ||
    (typeof meta.dbSystem === 'string' && meta.dbSystem) ||
    (typeof meta.database === 'string' && meta.database) ||
    (typeof meta.db === 'string' && meta.db) ||
    (typeof meta.system === 'string' && meta.system) ||
    '';

  const normalizedSys = rawSystem.trim().toLowerCase();
  const evidenceSource = getOtelField(span, 'dbSystem')
    ? `db.system=${normalizedSys}`
    : rawSystem
      ? `metadata.dbSystem=${normalizedSys}`
      : 'operationName';

  if (normalizedSys) {
    if (normalizedSys.includes('mongo')) {
      return { kind: 'database', name: 'mongodb', protocol: 'db', technology: 'mongodb', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('postgres') || normalizedSys === 'pg' || normalizedSys === 'cockroachdb') {
      return { kind: 'database', name: normalizedSys === 'cockroachdb' ? 'cockroachdb' : 'postgresql', protocol: 'db', technology: normalizedSys === 'cockroachdb' ? 'cockroachdb' : 'postgresql', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('mariadb')) {
      return { kind: 'database', name: 'mariadb', protocol: 'db', technology: 'mariadb', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('mysql')) {
      return { kind: 'database', name: 'mysql', protocol: 'db', technology: 'mysql', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('mssql') || normalizedSys.includes('sqlserver') || normalizedSys === 'sql server') {
      return { kind: 'database', name: 'mssql', protocol: 'db', technology: 'mssql', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('cassandra') || normalizedSys.includes('scylla')) {
      return { kind: 'database', name: 'cassandra', protocol: 'db', technology: 'cassandra', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('elasticsearch') || normalizedSys.includes('opensearch')) {
      return { kind: 'database', name: 'elasticsearch', protocol: 'db', technology: normalizedSys.includes('opensearch') ? 'opensearch' : 'elasticsearch', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('dynamodb')) {
      return { kind: 'database', name: 'dynamodb', protocol: 'db', technology: 'dynamodb', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('oracle')) {
      return { kind: 'database', name: 'oracle', protocol: 'db', technology: 'oracle', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    if (normalizedSys.includes('redis') || normalizedSys.includes('valkey') || normalizedSys.includes('keydb')) {
      return { kind: 'cache', name: 'redis', protocol: 'cache', technology: 'redis', category: 'cache', edgeKind: 'cache', evidence: evidenceSource };
    }
    if (normalizedSys.includes('memcache')) {
      return { kind: 'cache', name: 'memcached', protocol: 'cache', technology: 'memcached', category: 'cache', edgeKind: 'cache', evidence: evidenceSource };
    }
    if (normalizedSys.includes('sqlite')) {
      return { kind: 'database', name: 'sqlite', protocol: 'db', technology: 'sqlite', category: 'database', edgeKind: 'db', evidence: evidenceSource };
    }
    return {
      kind: 'database',
      name: normalizedSys.slice(0, 80),
      protocol: 'db',
      technology: normalizedSys.slice(0, 64),
      category: 'database',
      edgeKind: 'db',
      evidence: evidenceSource,
    };
  }

  const op = span.operationName.toLowerCase();
  if (op.includes('mongo') || op.includes('mongoose')) {
    return { kind: 'database', name: 'mongodb', protocol: 'db', technology: 'mongodb', category: 'database', edgeKind: 'db', evidence: 'operationName heuristic (mongo)' };
  }
  if (op.includes('postgres') || op.includes('prisma') || op.includes('pg.')) {
    return { kind: 'database', name: 'postgresql', protocol: 'db', technology: 'postgresql', category: 'database', edgeKind: 'db', evidence: 'operationName heuristic (postgres)' };
  }
  if (op.includes('mariadb')) {
    return { kind: 'database', name: 'mariadb', protocol: 'db', technology: 'mariadb', category: 'database', edgeKind: 'db', evidence: 'operationName heuristic (mariadb)' };
  }
  if (op.includes('mysql')) {
    return { kind: 'database', name: 'mysql', protocol: 'db', technology: 'mysql', category: 'database', edgeKind: 'db', evidence: 'operationName heuristic (mysql)' };
  }
  if (op.includes('mssql') || op.includes('sqlserver')) {
    return { kind: 'database', name: 'mssql', protocol: 'db', technology: 'mssql', category: 'database', edgeKind: 'db', evidence: 'operationName heuristic (mssql)' };
  }
  if (op.includes('cassandra')) {
    return { kind: 'database', name: 'cassandra', protocol: 'db', technology: 'cassandra', category: 'database', edgeKind: 'db', evidence: 'operationName heuristic (cassandra)' };
  }
  if (op.includes('elasticsearch')) {
    return { kind: 'database', name: 'elasticsearch', protocol: 'db', technology: 'elasticsearch', category: 'database', edgeKind: 'db', evidence: 'operationName heuristic (elasticsearch)' };
  }
  if (op.includes('redis')) {
    return { kind: 'cache', name: 'redis', protocol: 'cache', technology: 'redis', category: 'cache', edgeKind: 'cache', evidence: 'operationName heuristic (redis)' };
  }
  if (op.includes('memcache')) {
    return { kind: 'cache', name: 'memcached', protocol: 'cache', technology: 'memcached', category: 'cache', edgeKind: 'cache', evidence: 'operationName heuristic (memcached)' };
  }
  // Never guess a specific DB vendor when telemetry omits it.
  return {
    kind: 'unknown',
    name: 'unknown-database',
    protocol: 'db',
    technology: null,
    category: 'database',
    edgeKind: 'db',
    evidence: 'eventType=db.query without db.system attribute',
  };
}

export function inferCacheTarget(span: SpanForDiscovery): TargetClassification {
  const meta = span.metadata ?? {};
  const rawSystem =
    getOtelField(span, 'cacheSystem') ||
    getOtelField(span, 'dbSystem') ||
    (typeof meta.cacheSystem === 'string' && meta.cacheSystem) ||
    (typeof meta.dbSystem === 'string' && meta.dbSystem) ||
    '';
  const low = `${rawSystem} ${span.operationName}`.toLowerCase();
  if (low.includes('redis') || low.includes('valkey') || low.includes('keydb')) {
    return {
      kind: 'cache',
      name: 'redis',
      protocol: 'cache',
      technology: 'redis',
      category: 'cache',
      edgeKind: 'cache',
      evidence: rawSystem ? `db.system=${rawSystem}` : 'operationName heuristic (redis)',
    };
  }
  if (low.includes('memcache')) {
    return {
      kind: 'cache',
      name: 'memcached',
      protocol: 'cache',
      technology: 'memcached',
      category: 'cache',
      edgeKind: 'cache',
      evidence: rawSystem ? `db.system=${rawSystem}` : 'operationName heuristic (memcached)',
    };
  }
  return {
    kind: 'unknown',
    name: 'unknown-cache',
    protocol: 'cache',
    technology: null,
    category: 'cache',
    edgeKind: 'cache',
    evidence: 'eventType=cache.op without cache/db.system attribute',
  };
}

export function inferBrokerTarget(span: SpanForDiscovery): TargetClassification | null {
  const meta = span.metadata ?? {};
  const rawSystem =
    getOtelField(span, 'messagingSystem') ||
    (typeof meta.messagingSystem === 'string' && meta.messagingSystem) ||
    (typeof meta.broker === 'string' && meta.broker) ||
    '';
  const destination =
    getOtelField(span, 'messagingDestination') ||
    (typeof meta.messagingDestination === 'string' && meta.messagingDestination) ||
    null;

  const low = rawSystem.trim().toLowerCase();
  if (!low && span.eventType !== 'messaging') {
    return null;
  }

  let canonical = 'unknown-broker';
  let technology: string | null = null;
  if (low.includes('kafka')) {
    canonical = 'kafka';
    technology = 'kafka';
  } else if (low.includes('rabbitmq') || low === 'amqp') {
    canonical = 'rabbitmq';
    technology = 'rabbitmq';
  } else if (low.includes('sqs')) {
    canonical = 'aws-sqs';
    technology = 'aws-sqs';
  } else if (low.includes('pubsub') || low.includes('pub/sub') || low.includes('gcp_pubsub')) {
    canonical = 'google-pubsub';
    technology = 'google-pubsub';
  } else if (low.includes('nats')) {
    canonical = 'nats';
    technology = 'nats';
  } else if (low.includes('activemq')) {
    canonical = 'activemq';
    technology = 'activemq';
  } else if (low) {
    canonical = low.slice(0, 64);
    technology = canonical;
  }

  return {
    kind: canonical === 'unknown-broker' ? 'unknown' : 'broker',
    name: canonical,
    protocol: technology ?? 'messaging',
    technology,
    category: 'broker',
    edgeKind: 'async',
    messagingSystem: technology,
    messagingDestination: destination,
    evidence: rawSystem
      ? `messaging.system=${rawSystem}${destination ? ` (${destination})` : ''}`
      : 'eventType=messaging without messaging.system',
  };
}

export interface InfraResourceRef {
  id: string;
  name: string;
  technology: string;
  category: 'kubernetes' | 'docker' | 'nginx' | 'cloud' | 'host';
  evidence: string;
}

/**
 * Extracts verified infrastructure resources from OTel resource attributes.
 * Never fabricates containers, clusters, or cloud nodes when attributes are absent.
 */
export function extractInfraResources(span: SpanForDiscovery): InfraResourceRef[] {
  const out: InfraResourceRef[] = [];
  const k8sCluster = getOtelField(span, 'k8sCluster');
  const k8sNs = getOtelField(span, 'k8sNamespace');
  const k8sDeployment = getOtelField(span, 'k8sDeployment');
  const containerName = getOtelField(span, 'containerName');
  const containerRuntime = getOtelField(span, 'containerRuntime');
  const hostName = getOtelField(span, 'hostName');
  const cloudProvider = getOtelField(span, 'cloudProvider');
  const cloudRegion = getOtelField(span, 'cloudRegion');
  const webServer = getOtelField(span, 'webServer');

  if (k8sCluster || k8sDeployment) {
    const label = k8sCluster
      ? `k8s:${k8sCluster}${k8sNs ? `/${k8sNs}` : ''}`
      : `k8s:${k8sNs ? `${k8sNs}/` : ''}${k8sDeployment}`;
    out.push({
      id: makeNodeId('infrastructure', label),
      name: label,
      technology: 'kubernetes',
      category: 'kubernetes',
      evidence: k8sCluster ? `k8s.cluster.name=${k8sCluster}` : `k8s.deployment.name=${k8sDeployment}`,
    });
  } else if (containerName || containerRuntime?.toLowerCase() === 'docker') {
    const label = containerName ? `docker:${containerName}` : 'docker-runtime';
    out.push({
      id: makeNodeId('infrastructure', label),
      name: label,
      technology: 'docker',
      category: 'docker',
      evidence: containerName ? `container.name=${containerName}` : `container.runtime=${containerRuntime}`,
    });
  } else if (hostName) {
    out.push({
      id: makeNodeId('infrastructure', `host:${hostName}`),
      name: hostName,
      technology: 'host',
      category: 'host',
      evidence: `host.name=${hostName}`,
    });
  }

  if (webServer && /nginx/i.test(webServer)) {
    out.push({
      id: makeNodeId('infrastructure', 'nginx'),
      name: 'nginx',
      technology: 'nginx',
      category: 'nginx',
      evidence: `webServer=${webServer}`,
    });
  }

  if (cloudProvider) {
    const label = cloudRegion ? `${cloudProvider}/${cloudRegion}` : cloudProvider;
    out.push({
      id: makeNodeId('infrastructure', `cloud:${label}`),
      name: label,
      technology: cloudProvider.toLowerCase(),
      category: 'cloud',
      evidence: `cloud.provider=${cloudProvider}${cloudRegion ? ` region=${cloudRegion}` : ''}`,
    });
  }

  return out;
}

export function inferExternalTarget(
  span: SpanForDiscovery,
  knownServiceNames: Set<string>,
  knownServiceIdByName?: Map<string, { id: string; name: string; kind: DependencyNodeKind; namespace: string | null }>,
): TargetClassification {
  const meta = span.metadata ?? {};
  const peerService = getOtelField(span, 'peerService');
  const rpcSystem = getOtelField(span, 'rpcSystem');
  const graphqlOp = getOtelField(span, 'graphqlOperationType');

  // Direct OTel peer.service match takes priority over URL heuristics.
  if (peerService) {
    const lowPeer = peerService.toLowerCase();
    const matched = knownServiceIdByName?.get(lowPeer);
    if (matched) {
      return {
        kind: matched.kind,
        name: matched.name,
        protocol: rpcSystem || 'http',
        technology: rpcSystem || null,
        category: matched.kind,
        edgeKind: 'sync',
        evidence: `peer.service=${peerService}`,
      };
    }
    return {
      kind: knownServiceNames.has(lowPeer) ? 'service' : 'external',
      name: peerService,
      protocol: rpcSystem || 'http',
      technology: rpcSystem || null,
      category: rpcSystem ? 'rpc' : 'rest',
      edgeKind: knownServiceNames.has(lowPeer) ? 'sync' : 'external',
      evidence: `peer.service=${peerService}`,
    };
  }

  const otelUrl = getOtelField(span, 'httpUrl');
  const candidateUrls: Array<unknown> = [
    span.request?.url,
    otelUrl,
    getOtelField(span, 'serverAddress'),
    getOtelField(span, 'netPeerName'),
    meta.url,
    meta.targetUrl,
    meta.endpoint,
    meta.host,
    meta.destination,
  ];

  let host: string | null = null;
  let matchedUrl: string | null = null;
  for (const val of candidateUrls) {
    if (typeof val !== 'string' || !val.trim()) continue;
    host = extractDestinationHost(val);
    if (host) {
      matchedUrl = val;
      break;
    }
    if (/^[a-z0-9.-]+(:\d+)?$/i.test(val.trim()) && val.trim().includes('.')) {
      host = val.trim().toLowerCase().slice(0, 180);
      break;
    }
    if (/^[a-z0-9-]+(:\d+)?$/i.test(val.trim()) && knownServiceNames.has(val.trim().toLowerCase().split(':')[0])) {
      host = val.trim().toLowerCase().slice(0, 180);
      break;
    }
  }

  if (!host) {
    const urlMatch = span.operationName.match(/https?:\/\/[^\s/]+[^\s]*/i);
    if (urlMatch) {
      host = extractDestinationHost(urlMatch[0]);
      matchedUrl = urlMatch[0];
    }
  }

  if (!host) {
    return {
      kind: 'unknown',
      name: 'unknown-external-api',
      protocol: rpcSystem || 'http',
      technology: rpcSystem || null,
      category: rpcSystem ? 'rpc' : 'rest',
      edgeKind: 'external',
      evidence: 'http.client span without URL or server.address attribute',
    };
  }

  const hostWithoutPort = host.split(':')[0];
  const matchedService =
    knownServiceIdByName?.get(host) ?? knownServiceIdByName?.get(hostWithoutPort);
  if (matchedService) {
    return {
      kind: matchedService.kind,
      name: matchedService.name,
      protocol: rpcSystem || 'http',
      technology: rpcSystem || null,
      category: matchedService.kind,
      edgeKind: 'sync',
      evidence: `outbound destination matched logical service ${hostWithoutPort}`,
    };
  }

  if (knownServiceNames.has(host) || knownServiceNames.has(hostWithoutPort)) {
    return {
      kind: 'service',
      name: hostWithoutPort,
      protocol: rpcSystem || 'http',
      technology: rpcSystem || null,
      category: 'service',
      edgeKind: 'sync',
      evidence: `outbound destination matched service ${hostWithoutPort}`,
    };
  }

  if (rpcSystem) {
    return {
      kind: 'external',
      name: host,
      protocol: rpcSystem.toLowerCase(),
      technology: rpcSystem.toLowerCase(),
      category: 'rpc',
      edgeKind: 'external',
      evidence: `rpc.system=${rpcSystem} server.address=${host}`,
    };
  }

  const ext = classifyExternalHost(host, matchedUrl ?? span.request?.url, graphqlOp);
  return {
    kind: 'external',
    name: host,
    protocol: ext.protocol,
    technology: ext.technology,
    category: ext.category,
    edgeKind: 'external',
    evidence: `outbound ${ext.category.toUpperCase()} host ${host}`,
  };
}

function mergeEdge(
  map: Map<string, DiscoveredEdgeAggregate>,
  candidate: {
    environment: string;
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
    protocol: string | null;
    span: SpanForDiscovery;
  },
) {
  const { span } = candidate;
  const key = `${candidate.environment}|${candidate.sourceId}|${candidate.targetId}`;
  const isErr = span.status === 'error' || Boolean(span.error) || (span.response?.statusCode ?? 0) >= 500;
  const isTimeout = isErr && isTimeoutError(span);
  const isConn = isErr && isConnectionError(span);
  const duration = Number.isFinite(span.duration) && span.duration >= 0 ? span.duration : 0;
  const errMsg =
    isErr && (span.error?.message || span.error?.name)
      ? redactStringSecrets(
          `${span.error?.name ? `${span.error.name}: ` : ''}${span.error?.message ?? ''}`,
          300,
        )
      : null;

  const existing = map.get(key);
  if (!existing) {
    map.set(key, {
      environment: candidate.environment,
      sourceId: candidate.sourceId,
      sourceName: candidate.sourceName,
      sourceKind: candidate.sourceKind,
      sourceNamespace: candidate.sourceNamespace ?? null,
      sourceTechnology: candidate.sourceTechnology ?? null,
      targetId: candidate.targetId,
      targetName: candidate.targetName,
      targetKind: candidate.targetKind,
      targetNamespace: candidate.targetNamespace ?? null,
      targetTechnology: candidate.targetTechnology ?? null,
      targetCategory: candidate.targetCategory ?? null,
      edgeKind: candidate.edgeKind ?? 'unknown',
      messagingSystem: candidate.messagingSystem ?? null,
      messagingDestination: candidate.messagingDestination ?? null,
      evidence: candidate.evidence ?? null,
      protocol: candidate.protocol,
      callCount: 1,
      errorCount: isErr ? 1 : 0,
      timeoutCount: isTimeout ? 1 : 0,
      connectionErrorCount: isConn ? 1 : 0,
      totalLatencyMs: duration,
      maxLatencyMs: duration,
      firstSeenAt: span.startedAt,
      lastSeenAt: span.startedAt,
      sampleTraceIds: [span.traceId],
      lastErrorMessage: errMsg,
      lastErrorAt: isErr ? span.startedAt : null,
    });
    return;
  }

  existing.callCount += 1;
  if (isErr) existing.errorCount += 1;
  if (isTimeout) existing.timeoutCount += 1;
  if (isConn) existing.connectionErrorCount += 1;
  existing.totalLatencyMs += duration;
  if (duration > existing.maxLatencyMs) existing.maxLatencyMs = duration;
  if (span.startedAt < existing.firstSeenAt) existing.firstSeenAt = span.startedAt;
  if (span.startedAt > existing.lastSeenAt) existing.lastSeenAt = span.startedAt;
  if (!existing.sourceTechnology && candidate.sourceTechnology) {
    existing.sourceTechnology = candidate.sourceTechnology;
  }
  if (!existing.targetTechnology && candidate.targetTechnology) {
    existing.targetTechnology = candidate.targetTechnology;
  }
  if (!existing.targetCategory && candidate.targetCategory) {
    existing.targetCategory = candidate.targetCategory;
  }
  if (!existing.evidence && candidate.evidence) {
    existing.evidence = candidate.evidence;
  }
  if (existing.sampleTraceIds.length < 10 && !existing.sampleTraceIds.includes(span.traceId)) {
    existing.sampleTraceIds.push(span.traceId);
  }
  if (errMsg && (!existing.lastErrorAt || span.startedAt >= existing.lastErrorAt)) {
    existing.lastErrorMessage = errMsg;
    existing.lastErrorAt = span.startedAt;
  }
}

/**
 * Discovers directed dependency relationships from a batch of spans using
 * OpenTelemetry span kinds and semantic conventions:
 * 1. Cross-service parent-child span correlation (preserves frontend -> backend and async flows)
 * 2. Database calls (`db.system` / `db.query`)
 * 3. Cache operations (`redis`, `memcached`, `cache.op`)
 * 4. Message broker edges (`PRODUCER` -> broker, broker -> `CONSUMER`)
 * 5. Outgoing HTTP / RPC / external API calls (`CLIENT`, `http.client`, `rpc.system`)
 * INTERNAL (`spanKind === 1`) spans never emit false outbound dependencies.
 */
export function discoverEdgesFromSpans(
  spans: SpanForDiscovery[],
  knownServiceNamesInput?: Iterable<string>,
  options?: { includeInfrastructure?: boolean },
): DiscoveredEdgeAggregate[] {
  const knownServices = new Set<string>();
  const serviceInfoByKey = new Map<
    string,
    { id: string; name: string; kind: 'service' | 'frontend'; namespace: string | null; technology: string | null }
  >();
  const serviceInfoByBareName = new Map<
    string,
    { id: string; name: string; kind: 'service' | 'frontend'; namespace: string | null }
  >();

  for (const s of spans) {
    const rawName = (s.serviceName || 'unknown-service').trim();
    const ns = normalizeNamespace(s.serviceNamespace);
    const cls = classifyServiceFromSpan(s);
    const logicalId = makeLogicalServiceId(cls.kind, rawName, ns);
    const displayName = formatServiceDisplayName(rawName, ns);
    const lowName = rawName.toLowerCase();
    knownServices.add(lowName);

    const existing = serviceInfoByKey.get(`${ns ?? ''}|${lowName}`);
    if (!existing) {
      serviceInfoByKey.set(`${ns ?? ''}|${lowName}`, {
        id: logicalId,
        name: displayName,
        kind: cls.kind,
        namespace: ns,
        technology: cls.technology,
      });
    } else if (!existing.technology && cls.technology) {
      existing.technology = cls.technology;
    }

    if (!serviceInfoByBareName.has(lowName)) {
      serviceInfoByBareName.set(lowName, {
        id: logicalId,
        name: displayName,
        kind: cls.kind,
        namespace: ns,
      });
    }
  }
  if (knownServiceNamesInput) {
    for (const name of knownServiceNamesInput) {
      if (name) knownServices.add(name.trim().toLowerCase());
    }
  }

  const spanByTraceAndId = new Map<string, SpanForDiscovery>();
  for (const s of spans) {
    spanByTraceAndId.set(`${s.traceId}:${s.spanId}`, s);
  }

  const edgeMap = new Map<string, DiscoveredEdgeAggregate>();

  for (const span of spans) {
    const env = (span.environment || 'production').trim().toLowerCase();
    const rawServiceName = (span.serviceName || 'unknown-service').trim();
    const ns = normalizeNamespace(span.serviceNamespace);
    const svcInfo = serviceInfoByKey.get(`${ns ?? ''}|${rawServiceName.toLowerCase()}`);
    const sourceKind: DependencyNodeKind = svcInfo?.kind ?? 'service';
    const sourceName = svcInfo?.name ?? formatServiceDisplayName(rawServiceName, ns);
    const sourceId = svcInfo?.id ?? makeLogicalServiceId(sourceKind, rawServiceName, ns);
    const sourceTech = svcInfo?.technology ?? null;

    // 1. Cross-service parent -> child relationship inside the same trace.
    if (span.parentSpanId) {
      const parent = spanByTraceAndId.get(`${span.traceId}:${span.parentSpanId}`);
      if (parent && parent.serviceName) {
        const parentRawName = parent.serviceName.trim();
        const parentNs = normalizeNamespace(parent.serviceNamespace);
        const parentInfo = serviceInfoByKey.get(`${parentNs ?? ''}|${parentRawName.toLowerCase()}`);
        const parentKind: DependencyNodeKind = parentInfo?.kind ?? 'service';
        const parentName = parentInfo?.name ?? formatServiceDisplayName(parentRawName, parentNs);
        const parentId = parentInfo?.id ?? makeLogicalServiceId(parentKind, parentRawName, parentNs);

        // Distinguish same-name services across different namespaces; ignore self-edges.
        if (parentId !== sourceId) {
          // If this is a CONSUMER span whose parent is a PRODUCER span on the same broker,
          // let the broker sit between producer and consumer instead of bypassing it.
          const isBrokerBridged =
            span.spanKind === 5 &&
            parent.spanKind === 4 &&
            Boolean(getOtelField(span, 'messagingSystem') || getOtelField(parent, 'messagingSystem'));
          if (!isBrokerBridged) {
            mergeEdge(edgeMap, {
              environment: env,
              sourceId: parentId,
              sourceName: parentName,
              sourceKind: parentKind,
              sourceNamespace: parentNs,
              sourceTechnology: parentInfo?.technology ?? null,
              targetId: sourceId,
              targetName: sourceName,
              targetKind: sourceKind,
              targetNamespace: ns,
              targetTechnology: sourceTech,
              targetCategory: sourceKind,
              edgeKind: span.spanKind === 5 ? 'async' : 'sync',
              protocol: getOtelField(span, 'rpcSystem') || 'http',
              evidence:
                parentKind === 'frontend'
                  ? 'trace-context correlation (frontend -> backend)'
                  : 'trace-context parentSpanId correlation',
              span,
            });
          }
        }
      }
    }

    // Optional verified infrastructure resource edges (only when explicitly requested).
    if (options?.includeInfrastructure) {
      const infraRefs = extractInfraResources(span);
      for (const infra of infraRefs) {
        mergeEdge(edgeMap, {
          environment: env,
          sourceId,
          sourceName,
          sourceKind,
          sourceNamespace: ns,
          sourceTechnology: sourceTech,
          targetId: infra.id,
          targetName: infra.name,
          targetKind: 'infrastructure',
          targetTechnology: infra.technology,
          targetCategory: infra.category,
          edgeKind: 'infra',
          protocol: 'runs_on',
          evidence: infra.evidence,
          span,
        });
      }
    }

    // 2. Database dependency.
    if (span.eventType === 'db.query') {
      const target = inferDbTarget(span);
      mergeEdge(edgeMap, {
        environment: env,
        sourceId,
        sourceName,
        sourceKind,
        sourceNamespace: ns,
        sourceTechnology: sourceTech,
        targetId: makeNodeId(target.kind, target.name),
        targetName: target.name,
        targetKind: target.kind,
        targetTechnology: target.technology,
        targetCategory: target.category,
        edgeKind: target.edgeKind,
        evidence: target.evidence,
        protocol: target.protocol,
        span,
      });
      continue;
    }

    // 3. Cache dependency.
    if (span.eventType === 'cache.op') {
      const target = inferCacheTarget(span);
      mergeEdge(edgeMap, {
        environment: env,
        sourceId,
        sourceName,
        sourceKind,
        sourceNamespace: ns,
        sourceTechnology: sourceTech,
        targetId: makeNodeId(target.kind, target.name),
        targetName: target.name,
        targetKind: target.kind,
        targetTechnology: target.technology,
        targetCategory: target.category,
        edgeKind: target.edgeKind,
        evidence: target.evidence,
        protocol: target.protocol,
        span,
      });
      continue;
    }

    // 4. Message broker dependency (PRODUCER -> broker, broker -> CONSUMER).
    if (span.eventType === 'messaging' || span.spanKind === 4 || span.spanKind === 5 || getOtelField(span, 'messagingSystem')) {
      const broker = inferBrokerTarget(span);
      if (broker) {
        const brokerId = makeNodeId(broker.kind, broker.name);
        if (span.spanKind === 5) {
          // CONSUMER receives from broker: broker -> service
          mergeEdge(edgeMap, {
            environment: env,
            sourceId: brokerId,
            sourceName: broker.name,
            sourceKind: broker.kind,
            targetId: sourceId,
            targetName: sourceName,
            targetKind: sourceKind,
            targetNamespace: ns,
            targetTechnology: sourceTech,
            targetCategory: sourceKind,
            edgeKind: 'async',
            messagingSystem: broker.messagingSystem,
            messagingDestination: broker.messagingDestination,
            evidence: `spanKind=CONSUMER ${broker.evidence}`,
            protocol: broker.protocol,
            span,
          });
        } else {
          // PRODUCER (or unspecified messaging event) publishes to broker: service -> broker
          mergeEdge(edgeMap, {
            environment: env,
            sourceId,
            sourceName,
            sourceKind,
            sourceNamespace: ns,
            sourceTechnology: sourceTech,
            targetId: brokerId,
            targetName: broker.name,
            targetKind: broker.kind,
            targetTechnology: broker.technology,
            targetCategory: 'broker',
            edgeKind: 'async',
            messagingSystem: broker.messagingSystem,
            messagingDestination: broker.messagingDestination,
            evidence: `${span.spanKind === 4 ? 'spanKind=PRODUCER ' : ''}${broker.evidence}`,
            protocol: broker.protocol,
            span,
          });
        }
        continue;
      }
    }

    // Guard: INTERNAL (1) spans must NEVER invent outbound external/service dependencies.
    if (span.spanKind === 1) {
      continue;
    }

    // 5. Outgoing HTTP / RPC / external API dependency.
    const isClientSpan = span.eventType === 'http.client' || span.spanKind === 3;
    if (isClientSpan) {
      const target = inferExternalTarget(span, knownServices, serviceInfoByBareName);
      const targetId = makeLogicalServiceId(target.kind, target.name, null);
      if (targetId !== sourceId) {
        mergeEdge(edgeMap, {
          environment: env,
          sourceId,
          sourceName,
          sourceKind,
          sourceNamespace: ns,
          sourceTechnology: sourceTech,
          targetId,
          targetName: target.name,
          targetKind: target.kind,
          targetTechnology: target.technology,
          targetCategory: target.category,
          edgeKind: target.edgeKind,
          evidence: target.evidence,
          protocol: target.protocol,
          span,
        });
      }
    }
  }

  return Array.from(edgeMap.values());
}

export function computePercentiles(values: number[]): LatencyPercentiles {
  if (!values.length) {
    return { avg: null, p50: null, p95: null, p99: null, min: null, max: null };
  }
  const sorted = values
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  if (!sorted.length) {
    return { avg: null, p50: null, p95: null, p99: null, min: null, max: null };
  }
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const pick = (pct: number) =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * pct) - 1))];

  return {
    avg: Math.round(sum / sorted.length),
    p50: Math.round(pick(0.5)),
    p95: Math.round(pick(0.95)),
    p99: Math.round(pick(0.99)),
    min: Math.round(sorted[0]),
    max: Math.round(sorted[sorted.length - 1]),
  };
}

export function classifyServiceHealth(params: {
  requestCount: number;
  errorRatePercent: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  slowThresholdMs: number;
  lastSeenAt?: Date | null;
  staleAfterMs?: number;
  nowMs?: number;
}): ServiceHealthStatus {
  const {
    requestCount,
    errorRatePercent,
    avgLatencyMs,
    p95LatencyMs,
    slowThresholdMs,
    lastSeenAt,
    staleAfterMs = 24 * 60 * 60 * 1000,
    nowMs = Date.now(),
  } = params;

  if (requestCount <= 0) return 'unknown';
  if (lastSeenAt && nowMs - lastSeenAt.getTime() > staleAfterMs) {
    return 'unknown';
  }
  if (
    errorRatePercent >= 15 ||
    (errorRatePercent >= 10 && requestCount >= 10) ||
    (p95LatencyMs !== null && p95LatencyMs >= slowThresholdMs * 3 && requestCount >= 5)
  ) {
    return 'unhealthy';
  }
  if (
    errorRatePercent >= 3 ||
    (p95LatencyMs !== null && p95LatencyMs >= slowThresholdMs * 1.5 && requestCount >= 3) ||
    (avgLatencyMs !== null && avgLatencyMs >= slowThresholdMs && requestCount >= 3)
  ) {
    return 'degraded';
  }
  return 'healthy';
}

/**
 * Reverse BFS traversal from a failing or selected node over directed edges
 * (source -> target) to determine which upstream services and APIs depend on it.
 */
export function computeImpactAnalysis(
  targetNodeId: string,
  nodes: GraphNodeRef[],
  edges: GraphEdgeRef[],
  maxPaths = 6,
): ImpactAnalysisResult {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const target = nodeMap.get(targetNodeId) ?? {
    id: targetNodeId,
    name: targetNodeId.split(':').slice(1).join(':') || targetNodeId,
    kind: 'unknown' as DependencyNodeKind,
    health: 'unknown' as ServiceHealthStatus,
    errorRate: 0,
    requestCount: 0,
  };

  // Build reverse adjacency: target -> incoming edges from callers (sources).
  const incoming = new Map<string, GraphEdgeRef[]>();
  for (const edge of edges) {
    const list = incoming.get(edge.targetId) ?? [];
    list.push(edge);
    incoming.set(edge.targetId, list);
  }

  const visitedDepth = new Map<string, number>([[targetNodeId, 0]]);
  const queue: Array<{ id: string; depth: number; path: string[]; calls: number; maxErr: number }> = [
    { id: targetNodeId, depth: 0, path: [targetNodeId], calls: 0, maxErr: target.errorRate },
  ];

  const dependents: ImpactDependent[] = [];
  const criticalPaths: CriticalPath[] = [];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr.depth >= 5) continue;

    const callers = incoming.get(curr.id) ?? [];
    for (const edge of callers) {
      const callerId = edge.sourceId;
      if (callerId === targetNodeId) continue;

      const callerNode = nodeMap.get(callerId);
      const nextDepth = curr.depth + 1;
      const nextPath = [callerId, ...curr.path];
      const nextErr = Math.max(curr.maxErr, edge.errorRate);
      const nextCalls = curr.depth === 0 ? edge.callCount : Math.min(curr.calls, edge.callCount);

      if (!visitedDepth.has(callerId) || nextDepth < (visitedDepth.get(callerId) ?? Infinity)) {
        visitedDepth.set(callerId, nextDepth);
        const depthFactor = 1 / nextDepth;
        const trafficWeight = Math.min(1, Math.log10(Math.max(1, edge.callCount) + 1) / 2);
        const errorBoost = Math.min(1, edge.errorRate / 20);
        const impactScore = Math.min(
          100,
          Math.round((50 * depthFactor + 30 * trafficWeight + 20 * errorBoost)),
        );

        dependents.push({
          nodeId: callerId,
          nodeName: callerNode?.name ?? callerId,
          nodeKind: callerNode?.kind ?? 'service',
          health: callerNode?.health ?? 'unknown',
          depth: nextDepth,
          impactScore,
          relation: nextDepth === 1 ? 'direct' : 'transitive',
          evidence:
            nextDepth === 1
              ? `${callerNode?.name ?? callerId} directly called ${target.name} ${edge.callCount} time${edge.callCount === 1 ? '' : 's'} (${edge.errorRate}% error rate, ${edge.avgLatencyMs}ms avg).`
              : `${callerNode?.name ?? callerId} transitively depends on ${target.name} via ${nextPath.length - 2} intermediate service(s).`,
        });

        queue.push({
          id: callerId,
          depth: nextDepth,
          path: nextPath,
          calls: nextCalls,
          maxErr: nextErr,
        });
      }

      if (criticalPaths.length < maxPaths && !curr.path.includes(callerId)) {
        criticalPaths.push({
          nodeIds: nextPath,
          nodeNames: nextPath.map((id) => nodeMap.get(id)?.name ?? id),
          callCount: nextCalls,
          errorRate: Number(nextErr.toFixed(1)),
        });
      }
    }
  }

  dependents.sort((a, b) => b.impactScore - a.impactScore || a.depth - b.depth);
  criticalPaths.sort((a, b) => b.errorRate - a.errorRate || b.callCount - a.callCount);

  const directCount = dependents.filter((d) => d.relation === 'direct').length;
  const transitiveCount = dependents.filter((d) => d.relation === 'transitive').length;
  const blastRadiusScore =
    dependents.length === 0
      ? 0
      : Math.min(
          100,
          Math.round(
            directCount * 22 +
              transitiveCount * 10 +
              (target.health === 'unhealthy' ? 20 : target.health === 'degraded' ? 10 : 0),
          ),
        );

  const evidenceSummary =
    dependents.length === 0
      ? `No upstream services have recorded incoming calls to ${target.name} in the active environment and time range.`
      : `${dependents.length} service${dependents.length === 1 ? '' : 's'} (${directCount} direct, ${transitiveCount} transitive) depend on ${target.name} based on discovered/configured edges.`;

  return {
    targetNodeId,
    targetNodeName: target.name,
    targetNodeKind: target.kind,
    targetHealth: target.health,
    directDependentsCount: directCount,
    transitiveDependentsCount: transitiveCount,
    totalAffectedCount: dependents.length,
    blastRadiusScore,
    affectedDependents: dependents,
    criticalPaths: criticalPaths.slice(0, maxPaths),
    evidenceSummary,
  };
}

/**
 * Flags failing dependencies using thresholds that prevent isolated single
 * errors from being treated as system-wide outages.
 */
export function detectDependencyFailures(
  edges: Array<{
    id: string;
    sourceId: string;
    sourceName: string;
    targetId: string;
    targetName: string;
    targetKind: DependencyNodeKind;
    environment: string;
    callCount: number;
    errorCount: number;
    errorRate: number;
    timeoutCount: number;
    connectionErrorCount: number;
    avgLatencyMs: number;
    sampleTraceIds: string[];
    lastErrorMessage: string | null;
    lastSeenAt: string;
  }>,
  slowThresholdMs: number,
): DependencyFailureAlert[] {
  const alerts: DependencyFailureAlert[] = [];

  for (const edge of edges) {
    // Avoid treating a single isolated error as a dependency outage.
    const repeatedErrors =
      edge.errorCount >= 2 && (edge.errorRate >= 10 || edge.errorCount >= 5);
    const repeatedTimeouts = edge.timeoutCount >= 2;
    const repeatedConnections = edge.connectionErrorCount >= 2;
    const highFailureRate = edge.callCount >= 3 && edge.errorRate >= 25;

    if (!repeatedErrors && !repeatedTimeouts && !repeatedConnections && !highFailureRate) {
      continue;
    }

    let failureType: DependencyFailureAlert['failureType'];
    if (repeatedTimeouts) {
      failureType = 'repeated_timeouts';
    } else if (repeatedConnections) {
      failureType = 'connection_failures';
    } else if (edge.targetKind === 'database' || edge.targetKind === 'cache') {
      failureType = 'database_failure';
    } else if (edge.targetKind === 'external') {
      failureType = 'external_api_failure';
    } else {
      failureType = 'service_communication_failure';
    }

    const severity: DependencyFailureAlert['severity'] =
      edge.errorRate >= 40 || edge.timeoutCount >= 5 || edge.connectionErrorCount >= 5
        ? 'critical'
        : edge.errorRate >= 20 || edge.errorCount >= 5
          ? 'high'
          : 'medium';

    const latencyNote =
      edge.avgLatencyMs >= slowThresholdMs ? ` with elevated avg latency (${edge.avgLatencyMs}ms)` : '';

    alerts.push({
      dependencyId: edge.id,
      sourceId: edge.sourceId,
      sourceName: edge.sourceName,
      targetId: edge.targetId,
      targetName: edge.targetName,
      targetKind: edge.targetKind,
      environment: edge.environment,
      failureType,
      severity,
      callCount: edge.callCount,
      errorCount: edge.errorCount,
      errorRate: edge.errorRate,
      timeoutCount: edge.timeoutCount,
      connectionErrorCount: edge.connectionErrorCount,
      avgLatencyMs: edge.avgLatencyMs,
      evidence: `${edge.sourceName} → ${edge.targetName}: ${edge.errorCount}/${edge.callCount} calls failed (${edge.errorRate}%)${latencyNote}${
        edge.timeoutCount > 0 ? `, ${edge.timeoutCount} timeout(s)` : ''
      }${edge.connectionErrorCount > 0 ? `, ${edge.connectionErrorCount} connection error(s)` : ''}.`,
      sampleTraceIds: edge.sampleTraceIds.slice(0, 5),
      lastErrorMessage: edge.lastErrorMessage,
      lastSeenAt: edge.lastSeenAt,
    });
  }

  return alerts.sort((a, b) => {
    const rank = { critical: 3, high: 2, medium: 1 };
    return rank[b.severity] - rank[a.severity] || b.errorRate - a.errorRate;
  });
}

export function buildTraceRequestFlow(
  spans: SpanForDiscovery[],
  slowThresholdMs: number,
): FlowSpanNode[] {
  if (spans.length === 0) return [];

  const sorted = [...spans].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const traceStart = sorted[0].startedAt.getTime();
  const knownServices = new Set(sorted.map((s) => s.serviceName.trim().toLowerCase()));
  const childrenByParent = new Map<string | null, SpanForDiscovery[]>();
  const spanIds = new Set(sorted.map((s) => s.spanId));

  for (const s of sorted) {
    const key = s.parentSpanId && spanIds.has(s.parentSpanId) ? s.parentSpanId : null;
    const list = childrenByParent.get(key) ?? [];
    list.push(s);
    childrenByParent.set(key, list);
  }

  const ordered: FlowSpanNode[] = [];
  const visited = new Set<string>();

  const walk = (parentId: string | null, depth: number) => {
    const kids = childrenByParent.get(parentId) ?? [];
    for (const s of kids) {
      if (visited.has(s.spanId)) continue;
      visited.add(s.spanId);

      let depTarget: string | null = null;
      let depKind: DependencyNodeKind | null = null;
      if (s.eventType === 'db.query') {
        const t = inferDbTarget(s);
        depTarget = t.name;
        depKind = t.kind;
      } else if (s.eventType === 'cache.op') {
        const t = inferCacheTarget(s);
        depTarget = t.name;
        depKind = t.kind;
      } else if (s.eventType === 'messaging' || s.spanKind === 4 || s.spanKind === 5) {
        const t = inferBrokerTarget(s);
        if (t) {
          depTarget = t.messagingDestination ? `${t.name}:${t.messagingDestination}` : t.name;
          depKind = t.kind;
        }
      } else if ((s.eventType === 'http.client' || s.spanKind === 3) && s.spanKind !== 1) {
        const t = inferExternalTarget(s, knownServices);
        depTarget = t.name;
        depKind = t.kind;
      }

      const isErr = s.status === 'error' || Boolean(s.error);
      ordered.push({
        spanId: s.spanId,
        parentSpanId: s.parentSpanId ?? null,
        serviceName: s.serviceName,
        eventType: s.eventType,
        operationName: s.operationName,
        startedAt: s.startedAt.toISOString(),
        startOffsetMs: Math.max(0, s.startedAt.getTime() - traceStart),
        durationMs: s.duration,
        status: isErr ? 'error' : 'ok',
        statusCode: s.response?.statusCode ?? null,
        depth,
        isSlow: s.duration >= slowThresholdMs,
        isFailingDependency: isErr && Boolean(depTarget),
        dependencyTarget: depTarget,
        dependencyKind: depKind,
        errorName: s.error?.name ?? null,
        errorMessage: s.error?.message ? redactStringSecrets(s.error.message, 240) : null,
      });

      walk(s.spanId, depth + 1);
    }
  };

  walk(null, 0);
  // Append any disconnected cycle/orphan spans defensively.
  for (const s of sorted) {
    if (!visited.has(s.spanId)) {
      walk(s.parentSpanId ?? null, 0);
    }
  }

  return ordered;
}
