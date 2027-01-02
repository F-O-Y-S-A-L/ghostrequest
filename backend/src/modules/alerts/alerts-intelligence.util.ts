import { createHash } from 'node:crypto';
import type { AlertSeverity } from '../notifications/schemas/notification.schema.js';
import type { IntegrationPriority } from '../notifications/schemas/notification-integration.schema.js';

export type AlertPriority = IntegrationPriority;
export type AlertLifecycleStatus = 'active' | 'acknowledged' | 'resolved' | 'silenced';

export const PRIORITY_TO_SEVERITY: Record<AlertPriority, AlertSeverity> = {
  low: 'info',
  medium: 'warning',
  high: 'warning',
  critical: 'critical',
};

export const SEVERITY_TO_PRIORITY: Record<AlertSeverity, AlertPriority> = {
  info: 'low',
  warning: 'medium',
  critical: 'critical',
};

export function resolvePriorityAndSeverity(input: {
  priority?: AlertPriority | null;
  severity?: AlertSeverity | null;
}): { priority: AlertPriority; severity: AlertSeverity } {
  if (input.priority) {
    return {
      priority: input.priority,
      severity: PRIORITY_TO_SEVERITY[input.priority],
    };
  }
  const sev = input.severity ?? 'warning';
  return {
    priority: SEVERITY_TO_PRIORITY[sev],
    severity: sev,
  };
}

export function buildAlertDedupKey(parts: {
  source: 'rule' | 'issue' | 'dependency';
  refId: string;
  environment?: string | null;
  serviceName?: string | null;
}): string {
  const raw = [
    parts.source,
    parts.refId.trim(),
    (parts.environment ?? 'all').trim().toLowerCase(),
    (parts.serviceName ?? 'all').trim().toLowerCase(),
  ].join('|');
  return createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

export function computeIssueAlertEligibility(issue: {
  severity: string;
  status: string;
  occurrenceCount: number;
  category?: string;
  issueType?: string;
}): boolean {
  if (issue.status !== 'open' && issue.status !== 'investigating') return false;
  if (issue.severity === 'critical') return true;
  if (issue.severity === 'high' && issue.occurrenceCount >= 2) return true;
  if (issue.issueType === 'spike' || issue.issueType === 'regression') {
    return issue.occurrenceCount >= 3;
  }
  return false;
}

export function shouldEscalateAlert(alert: {
  status: AlertLifecycleStatus;
  priority: AlertPriority;
  escalationEnabled: boolean;
  escalationAfterMinutes: number;
  escalationLevel: number;
  maxEscalationLevel?: number;
  triggeredAt: Date;
  escalatedAt?: Date | null;
  silencedUntil?: Date | null;
  now: Date;
}): boolean {
  if (!alert.escalationEnabled) return false;
  if (alert.status !== 'active') return false;
  if (alert.priority !== 'critical' && alert.priority !== 'high') return false;
  if (alert.silencedUntil && alert.silencedUntil.getTime() > alert.now.getTime()) return false;
  const maxLevel = alert.maxEscalationLevel ?? 2;
  if (alert.escalationLevel >= maxLevel) return false;

  const anchor = alert.escalatedAt ?? alert.triggeredAt;
  const waitMs = Math.max(1, alert.escalationAfterMinutes) * 60_000;
  return alert.now.getTime() - anchor.getTime() >= waitMs;
}

export function isAlertSilenced(
  alert: { status: AlertLifecycleStatus; silencedUntil?: Date | null },
  now: Date,
): boolean {
  if (alert.status !== 'silenced') return false;
  if (!alert.silencedUntil) return true;
  return alert.silencedUntil.getTime() > now.getTime();
}

export function computeAlertBackoffMs(attempt: number, baseMs = 250, capMs = 4000): number {
  const safeAttempt = Math.max(1, attempt);
  return Math.min(capMs, baseMs * Math.pow(2, safeAttempt - 1));
}
