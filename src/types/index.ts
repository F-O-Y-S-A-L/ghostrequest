export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type EnvironmentName = 'production' | 'staging' | 'development';

export type ApiKeyStatus = 'active' | 'revoked';

export type TraceTimeRange = '5m' | '15m' | '1h' | '24h' | '7d' | '30d' | 'custom';

export type DashboardRefreshMode = 'realtime' | '10s' | '30s' | '60s' | 'off';

export type StatusFilter = 'all' | '2xx' | '4xx' | '5xx';

export type ThemeMode = 'dark' | 'light';

export type TableDensity = 'comfortable' | 'compact';

export type SpanKind = 'http' | 'middleware' | 'db' | 'cache' | 'external' | 'compute';

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string;
  framework: 'Express' | 'Fastify' | 'NestJS' | 'Node HTTP' | 'OpenTelemetry';
  runtimeVersion: string;
  createdAt: string;
  environments: EnvironmentName[];
  retentionDays: number;
  sampleRatePercent: number;
  slowTraceThresholdMs?: number | null;
  traceRetentionDays?: number | null;
}

export interface ApiKey {
  id: string;
  projectId: string;
  name: string;
  environment: EnvironmentName | null;
  prefix: string;
  lastFour: string;
  status: ApiKeyStatus;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt?: string;
}

export interface TraceSpan {
  id: string;
  parentId: string | null;
  name: string;
  kind: SpanKind;
  startOffsetMs: number;
  durationMs: number;
  status: 'ok' | 'error';
  detail?: string;
  attributes: Record<string, string | number | boolean>;
}

export interface TraceErrorInfo {
  name: string;
  message: string;
  code?: string;
  file: string;
  line: number;
  column: number;
  stack: string[];
}

export interface Trace {
  id: string;
  projectId: string;
  environment: EnvironmentName;
  method: HttpMethod;
  path: string;
  routePattern: string;
  statusCode: number;
  statusText: string;
  durationMs: number;
  timestamp: string;
  requestId: string;
  clientIp: string;
  userAgent: string;
  region: string;
  runtime: string;
  requestHeaders: Record<string, string>;
  queryParams: Record<string, string>;
  requestBodyPreview?: string;
  responseSizeBytes: number;
  spans: TraceSpan[];
  error?: TraceErrorInfo;
}

export interface ActivityBucket {
  label: string;
  requests: number;
  errors: number;
  avgDurationMs: number;
}

export interface OnboardingStepState {
  id: 'project' | 'api-key' | 'install' | 'configure' | 'first-trace';
  title: string;
  description: string;
  completed: boolean;
}

export interface UserProfile {
  name: string;
  email: string;
  role: string;
  organization: string;
  authProviders?: ('password' | 'google' | 'github')[];
  accountStatus?: 'active' | 'pending_deletion' | 'deleting';
  deletionRequestedAt?: string | null;
  scheduledDeletionAt?: string | null;
}

export interface WorkspacePreferences {
  theme: ThemeMode;
  density: TableDensity;
  showPreviewData: boolean;
  timezone: 'UTC' | 'local';
  autoExpandErrors: boolean;
  refreshMode: DashboardRefreshMode;
}

export type RoutePath =
  | '/'
  | '/overview'
  | '/traces'
  | '/traces/:id'
  | '/errors'
  | '/errors/:id'
  | '/issues'
  | '/issues/:id'
  | '/logs'
  | '/monitoring'
  | '/service-map'
  | '/analytics'
  | '/operations'
  | '/alerts'
  | '/incidents'
  | '/releases'
  | '/synthetics'
  | '/slos'
  | '/costs'
  | '/dashboards'
  | '/security'
  | '/team'
  | '/projects'
  | '/projects/:id'
  | '/api-keys'
  | '/onboarding'
  | '/docs'
  | '/feedback'
  | '/settings'
  | '/auth/login'
  | '/auth/register'
  | '/auth/verify-email'
  | '/auth/forgot-password'
  | '/auth/reset-password'
  | '/account/pending-deletion'
  | '/account/recover';

export interface ParsedRoute {
  pattern: RoutePath;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone: 'neutral' | 'success' | 'error';
}
