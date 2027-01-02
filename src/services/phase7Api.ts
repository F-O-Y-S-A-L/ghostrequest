import { request } from './apiClient';

export type OrganizationRole = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';

export interface OrganizationView {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  role: OrganizationRole;
  permissions: string[];
  memberCount: number;
  projectCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMemberView {
  id: string;
  organizationId: string;
  userId: string;
  email: string | null;
  name: string | null;
  role: OrganizationRole;
  permissions: string[];
  joinedAt: string;
}

export interface OrganizationInviteView {
  id: string;
  organizationId: string;
  email: string;
  role: Exclude<OrganizationRole, 'OWNER'>;
  status: string;
  invitedBy: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface OrganizationAuditLogView {
  id: string;
  action: string;
  actorUserId: string;
  targetEmail: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export const organizationsApi = {
  list(): Promise<OrganizationView[]> {
    return request('/organizations');
  },
  create(input: { name: string; description?: string }): Promise<OrganizationView> {
    return request('/organizations', { method: 'POST', body: JSON.stringify(input) });
  },
  getDetails(orgId: string): Promise<{
    organization: OrganizationView;
    members: OrganizationMemberView[];
    invites: OrganizationInviteView[];
  }> {
    return request(`/organizations/${encodeURIComponent(orgId)}`);
  },
  invite(
    orgId: string,
    input: { email: string; role: Exclude<OrganizationRole, 'OWNER'>; expiresInDays?: number },
  ): Promise<{
    invite: OrganizationInviteView;
    emailSent: boolean;
    emailStatus: 'sent' | 'not_configured' | 'failed';
    inviteToken?: string;
  }> {
    return request(`/organizations/${encodeURIComponent(orgId)}/invites`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  acceptInvite(token: string): Promise<{ organizationId: string; role: OrganizationRole }> {
    return request('/organizations/invites/accept', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  },
  revokeInvite(orgId: string, inviteId: string) {
    return request(
      `/organizations/${encodeURIComponent(orgId)}/invites/${encodeURIComponent(inviteId)}`,
      { method: 'DELETE' },
    );
  },
  updateMemberRole(
    orgId: string,
    memberId: string,
    role: Exclude<OrganizationRole, 'OWNER'>,
  ) {
    return request(
      `/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(memberId)}`,
      { method: 'PATCH', body: JSON.stringify({ role }) },
    );
  },
  removeMember(orgId: string, memberId: string) {
    return request(
      `/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(memberId)}`,
      { method: 'DELETE' },
    );
  },
  listAuditLogs(orgId: string): Promise<{ items: OrganizationAuditLogView[] }> {
    return request(`/organizations/${encodeURIComponent(orgId)}/audit-logs`);
  },
};

export interface SyntheticCheckView {
  id: string;
  projectId: string;
  name: string;
  url: string;
  method: 'GET' | 'HEAD' | 'POST';
  expectedStatus: number;
  intervalSeconds: number;
  timeoutMs: number;
  headerNames: string[];
  serviceName: string;
  enabled: boolean;
  currentStatus: 'up' | 'down' | 'insufficient_data';
  lastCheckedAt: string | null;
  lastLatencyMs: number | null;
  lastStatusCode: number | null;
  lastError: string | null;
  activeIncidentId: string | null;
}

export interface UptimeWindowSummary {
  window: '24h' | '7d' | '30d';
  totalChecks: number;
  successfulChecks: number;
  failedChecks: number;
  uptimePercent: number | null;
  avgLatencyMs: number | null;
  downtimeMinutes: number;
  status: 'up' | 'down' | 'insufficient_data';
}

export interface UptimeSummaryResponse {
  totalChecks: number;
  overallStatus: 'up' | 'degraded' | 'insufficient_data';
  overallUptime24h: number | null;
  items: Array<{
    check: SyntheticCheckView;
    windows: Record<'24h' | '7d' | '30d', UptimeWindowSummary>;
    downtimeTimeline: Array<{
      startedAt: string;
      endedAt: string | null;
      recoveredAt: string | null;
      durationMinutes: number;
      failedChecks: number;
    }>;
    linkedIncidents: Array<{ id: string; title: string; status: string }>;
  }>;
}

export const syntheticsApi = {
  uptime(projectId: string): Promise<UptimeSummaryResponse> {
    return request(`/projects/${encodeURIComponent(projectId)}/synthetics/uptime`);
  },
  create(
    projectId: string,
    input: {
      name: string;
      url: string;
      method?: 'GET' | 'HEAD' | 'POST';
      expectedStatus?: number;
      intervalSeconds?: number;
      timeoutMs?: number;
      headers?: Record<string, string>;
      serviceName?: string;
      enabled?: boolean;
    },
  ): Promise<SyntheticCheckView> {
    return request(`/projects/${encodeURIComponent(projectId)}/synthetics`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  toggle(projectId: string, checkId: string, enabled: boolean) {
    return request(
      `/projects/${encodeURIComponent(projectId)}/synthetics/${encodeURIComponent(checkId)}`,
      { method: 'PATCH', body: JSON.stringify({ enabled }) },
    );
  },
  runNow(projectId: string, checkId: string) {
    return request(
      `/projects/${encodeURIComponent(projectId)}/synthetics/${encodeURIComponent(checkId)}/run`,
      { method: 'POST' },
    );
  },
  history(projectId: string, checkId: string): Promise<{
    check: SyntheticCheckView;
    items: Array<{
      id: string;
      success: boolean;
      statusCode: number | null;
      latencyMs: number;
      errorMessage: string | null;
      checkedAt: string;
    }>;
  }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/synthetics/${encodeURIComponent(checkId)}/history`,
    );
  },
  remove(projectId: string, checkId: string) {
    return request(
      `/projects/${encodeURIComponent(projectId)}/synthetics/${encodeURIComponent(checkId)}`,
      { method: 'DELETE' },
    );
  },
};

export interface SloEvaluationItem {
  id: string;
  name: string;
  description: string;
  type: 'availability' | 'latency';
  source: 'traces' | 'synthetics';
  window: '24h' | '7d' | '30d';
  serviceName: string;
  targetPercent: number | null;
  targetLatencyMs: number | null;
  percentile: 50 | 95 | 99;
  enabled: boolean;
  evaluation: {
    status: 'compliant' | 'at_risk' | 'violated' | 'insufficient_data';
    calculationMethod?: 'mongodb_exact_aggregation';
    isSampleCapped?: boolean;
    totalSamples: number;
    goodSamples: number;
    badSamples?: number;
    actualPercent: number | null;
    actualLatencyMs: number | null;
    percentiles: { p50: number | null; p95: number | null; p99: number | null };
    errorBudgetRemainingPercent: number | null;
    errorBudgetConsumedPercent: number | null;
    burnRate?: number | null;
    errorBudgetMinutesAllowed?: number | null;
    errorBudgetMinutesRemaining?: number | null;
    earliestSampleAt?: string | null;
    latestSampleAt?: string | null;
    windowCoveragePercent?: number;
    isWindowIncomplete?: boolean;
    linkedOpenIssues: number;
    linkedActiveIncidents: number;
  };
}

export const slosApi = {
  list(projectId: string): Promise<{
    total: number;
    violated: number;
    compliant: number;
    insufficientData: number;
    items: SloEvaluationItem[];
  }> {
    return request(`/projects/${encodeURIComponent(projectId)}/slos`);
  },
  create(
    projectId: string,
    input: {
      name: string;
      description?: string;
      type: 'availability' | 'latency';
      source?: 'traces' | 'synthetics';
      window?: '24h' | '7d' | '30d';
      serviceName?: string;
      targetPercent?: number;
      targetLatencyMs?: number;
      percentile?: 50 | 95 | 99;
    },
  ): Promise<SloEvaluationItem> {
    return request(`/projects/${encodeURIComponent(projectId)}/slos`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  remove(projectId: string, sloId: string) {
    return request(
      `/projects/${encodeURIComponent(projectId)}/slos/${encodeURIComponent(sloId)}`,
      { method: 'DELETE' },
    );
  },
};

export interface CostSummaryResponse {
  windowDays: number;
  hasData: boolean;
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  actualCostUsd: number | null;
  estimatedCostUsd: number | null;
  unpricedTokens: number;
  byModel: Array<{
    provider: string;
    model: string;
    requests: number;
    inputTokens: number;
    outputTokens: number;
    actualCostUsd: number | null;
    estimatedCostUsd: number | null;
    pricingConfigured: boolean;
  }>;
  byService: Array<{ serviceName: string; requests: number; totalTokens: number }>;
  dailyTrend: Array<{
    date: string;
    inputTokens: number;
    outputTokens: number;
    requests: number;
  }>;
  warnings: string[];
  pricingConfigs: Array<{
    id: string;
    provider: string;
    model: string;
    inputUsdPerMillion: number;
    outputUsdPerMillion: number;
    sourceLabel: string;
  }>;
}

export const costsApi = {
  summary(projectId: string, days = 30): Promise<CostSummaryResponse> {
    return request(`/projects/${encodeURIComponent(projectId)}/costs?days=${days}`);
  },
  recordUsage(
    projectId: string,
    input: {
      provider: string;
      model: string;
      serviceName?: string;
      inputTokens: number;
      outputTokens: number;
      actualCostUsd?: number;
    },
  ) {
    return request(`/projects/${encodeURIComponent(projectId)}/costs/usage`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  upsertPricing(
    projectId: string,
    input: {
      provider: string;
      model: string;
      inputUsdPerMillion: number;
      outputUsdPerMillion: number;
      sourceLabel?: string;
    },
  ) {
    return request(`/projects/${encodeURIComponent(projectId)}/costs/pricing`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
  deletePricing(projectId: string, configId: string) {
    return request(
      `/projects/${encodeURIComponent(projectId)}/costs/pricing/${encodeURIComponent(configId)}`,
      { method: 'DELETE' },
    );
  },
};

export type DashboardWidgetType =
  | 'errors'
  | 'traces'
  | 'api_performance'
  | 'throughput'
  | 'service_health'
  | 'uptime'
  | 'incidents'
  | 'ai_cost';

export interface DashboardWidgetConfig {
  id: string;
  type: DashboardWidgetType;
  title: string;
  order: number;
  width: 'half' | 'full';
  serviceName?: string;
}

export interface CustomDashboardView {
  id: string;
  projectId: string;
  name: string;
  description: string;
  timeRange: '24h' | '7d' | '30d';
  widgets: DashboardWidgetConfig[];
  createdAt: string;
  updatedAt: string;
}

export const dashboardsApi = {
  list(projectId: string): Promise<{ items: CustomDashboardView[] }> {
    return request(`/projects/${encodeURIComponent(projectId)}/dashboards`);
  },
  create(
    projectId: string,
    input: {
      name: string;
      description?: string;
      timeRange?: '24h' | '7d' | '30d';
      widgets?: DashboardWidgetConfig[];
    },
  ): Promise<CustomDashboardView> {
    return request(`/projects/${encodeURIComponent(projectId)}/dashboards`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  update(
    projectId: string,
    dashboardId: string,
    input: Partial<Pick<CustomDashboardView, 'name' | 'description' | 'timeRange' | 'widgets'>>,
  ): Promise<CustomDashboardView> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/dashboards/${encodeURIComponent(dashboardId)}`,
      { method: 'PATCH', body: JSON.stringify(input) },
    );
  },
  remove(projectId: string, dashboardId: string) {
    return request(
      `/projects/${encodeURIComponent(projectId)}/dashboards/${encodeURIComponent(dashboardId)}`,
      { method: 'DELETE' },
    );
  },
  getData(
    projectId: string,
    dashboardId: string,
  ): Promise<{
    dashboard: CustomDashboardView;
    generatedAt: string;
    widgetData: Record<string, Record<string, unknown>>;
  }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/dashboards/${encodeURIComponent(dashboardId)}/data`,
    );
  },
};

export type SecurityFindingStatus = 'open' | 'investigating' | 'resolved' | 'ignored';

export interface SecurityFindingView {
  id: string;
  category: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  status: SecurityFindingStatus;
  title: string;
  description: string;
  affectedServices: string[];
  occurrenceCount: number;
  firstDetectedAt: string;
  lastDetectedAt: string;
  evidence: Record<string, unknown> | null;
}

export const securityApi = {
  list(
    projectId: string,
    status?: SecurityFindingStatus,
  ): Promise<{
    items: SecurityFindingView[];
    summary: { open: number; investigating: number; critical: number; high: number };
    disclaimer: string;
  }> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return request(`/projects/${encodeURIComponent(projectId)}/security/findings${qs}`);
  },
  analyze(projectId: string, windowHours = 24): Promise<{
    scannedTraces: number;
    scannedLogs: number;
    findingsCreatedOrUpdated: number;
    disclaimer: string;
  }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/security/analyze?windowHours=${windowHours}`,
      { method: 'POST' },
    );
  },
  updateStatus(
    projectId: string,
    findingId: string,
    status: SecurityFindingStatus,
  ): Promise<SecurityFindingView> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/security/findings/${encodeURIComponent(findingId)}/status`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
    );
  },
};
