import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config.js';
import type { IntegrationChannel, IntegrationPriority } from './schemas/notification-integration.schema.js';
import {
  type DnsLookupFn,
  resolveAndValidateOutboundUrl,
  safePinnedHttpRequest,
  signWebhookPayload,
  validateWebhookUrl,
} from './webhook-secret.util.js';

export interface WebhookAlertPayload {
  idempotencyKey: string;
  eventType: 'alert.triggered' | 'alert.escalated' | 'alert.resolved' | 'integration.test';
  projectId: string;
  alertEventId: string;
  title: string;
  message: string;
  priority: IntegrationPriority;
  serviceName?: string | null;
  environment?: string | null;
  timestamp: string;
  link?: string | null;
}

export interface WebhookDeliveryResult {
  sent: boolean;
  attempts: number;
  responseStatus: number | null;
  error: string | null;
}

export type FetchFn = typeof fetch;

@Injectable()
export class WebhookDeliveryService {
  private readonly logger = new Logger(WebhookDeliveryService.name);
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private customFetchImpl: FetchFn | null = null;
  private dnsLookupOverride: DnsLookupFn | undefined = undefined;
  private sleepFn: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  constructor(configService: ConfigService) {
    const appConfig = configService.getOrThrow<AppConfig>('app');
    this.timeoutMs = Math.max(1000, Math.min(30_000, appConfig.webhookTimeoutMs ?? 8000));
    this.maxRetries = Math.max(1, Math.min(5, appConfig.webhookMaxRetries ?? 3));
  }

  /** Used in unit tests to inject deterministic HTTP/backoff/DNS doubles. */
  setTransportForTesting(
    fetchImpl: FetchFn,
    sleepFn?: (ms: number) => Promise<void>,
    dnsLookupFn?: DnsLookupFn,
  ) {
    this.customFetchImpl = fetchImpl;
    if (sleepFn) this.sleepFn = sleepFn;
    if (dnsLookupFn) this.dnsLookupOverride = dnsLookupFn;
  }

  getMaxRetries(): number {
    return this.maxRetries;
  }

  private priorityColorHex(priority: IntegrationPriority): string {
    switch (priority) {
      case 'critical':
        return '#dc2626';
      case 'high':
        return '#ea580c';
      case 'medium':
        return '#d97706';
      default:
        return '#2563eb';
    }
  }

  private priorityColorInt(priority: IntegrationPriority): number {
    switch (priority) {
      case 'critical':
        return 0xdc2626;
      case 'high':
        return 0xea580c;
      case 'medium':
        return 0xd97706;
      default:
        return 0x2563eb;
    }
  }

  formatPayload(channel: Exclude<IntegrationChannel, 'email'>, payload: WebhookAlertPayload): string {
    if (channel === 'slack') {
      const fields = [
        { type: 'mrkdwn', text: `*Priority:*\n${payload.priority.toUpperCase()}` },
        { type: 'mrkdwn', text: `*Event:*\n${payload.eventType}` },
      ];
      if (payload.environment) {
        fields.push({ type: 'mrkdwn', text: `*Environment:*\n${payload.environment}` });
      }
      if (payload.serviceName) {
        fields.push({ type: 'mrkdwn', text: `*Service:*\n${payload.serviceName}` });
      }
      return JSON.stringify({
        text: `[${payload.priority.toUpperCase()}] ${payload.title}`,
        attachments: [
          {
            color: this.priorityColorHex(payload.priority),
            blocks: [
              {
                type: 'section',
                text: {
                  type: 'mrkdwn',
                  text: `*${payload.title}*\n${payload.message}`,
                },
              },
              { type: 'section', fields },
              ...(payload.link
                ? [
                    {
                      type: 'context',
                      elements: [{ type: 'mrkdwn', text: `<${payload.link}|Inspect in Ghost Request>` }],
                    },
                  ]
                : []),
            ],
          },
        ],
      });
    }

    if (channel === 'discord') {
      const fields = [
        { name: 'Priority', value: payload.priority.toUpperCase(), inline: true },
        { name: 'Event', value: payload.eventType, inline: true },
      ];
      if (payload.environment) {
        fields.push({ name: 'Environment', value: payload.environment, inline: true });
      }
      if (payload.serviceName) {
        fields.push({ name: 'Service', value: payload.serviceName, inline: true });
      }
      return JSON.stringify({
        content: `[${payload.priority.toUpperCase()}] ${payload.title}`,
        embeds: [
          {
            title: payload.title.slice(0, 250),
            description: payload.message.slice(0, 1800),
            color: this.priorityColorInt(payload.priority),
            fields,
            url: payload.link ?? undefined,
            timestamp: payload.timestamp,
          },
        ],
      });
    }

    return JSON.stringify({
      source: 'ghost-request',
      eventType: payload.eventType,
      idempotencyKey: payload.idempotencyKey,
      projectId: payload.projectId,
      alertEventId: payload.alertEventId,
      priority: payload.priority,
      title: payload.title,
      message: payload.message,
      serviceName: payload.serviceName ?? null,
      environment: payload.environment ?? null,
      link: payload.link ?? null,
      timestamp: payload.timestamp,
    });
  }

  private isRetryableStatus(status: number): boolean {
    return status === 408 || status === 429 || status >= 500;
  }

  async deliver(params: {
    channel: Exclude<IntegrationChannel, 'email'>;
    targetUrl: string;
    signingSecret?: string | null;
    payload: WebhookAlertPayload;
    maxRetriesOverride?: number;
  }): Promise<WebhookDeliveryResult> {
    const check = this.customFetchImpl && !this.dnsLookupOverride
      ? validateWebhookUrl(params.targetUrl, params.channel)
      : await resolveAndValidateOutboundUrl(
          params.targetUrl,
          params.channel,
          this.dnsLookupOverride,
        );
    if (!check.valid) {
      return {
        sent: false,
        attempts: 0,
        responseStatus: null,
        error: check.reason,
      };
    }

    const body = this.formatPayload(params.channel, params.payload);
    const maxAttempts = Math.max(1, Math.min(5, params.maxRetriesOverride ?? this.maxRetries));
    let lastError: string | null = null;
    let lastStatus: number | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      timer.unref?.();

      const ts = Math.floor(Date.now() / 1000).toString();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'GhostRequest-Notifier/1.0',
        'X-GhostRequest-Event': params.payload.eventType,
        'X-GhostRequest-Idempotency-Key': params.payload.idempotencyKey,
        'X-GhostRequest-Timestamp': ts,
      };
      if (params.signingSecret) {
        headers['X-GhostRequest-Signature'] = signWebhookPayload(
          body,
          ts,
          params.signingSecret,
        );
      }

      try {
        let status: number;
        if (this.customFetchImpl) {
          const res = await this.customFetchImpl(check.normalizedUrl, {
            method: 'POST',
            headers,
            body,
            redirect: 'manual',
            signal: controller.signal,
          });
          status = res.status;
          void res.body?.cancel?.();
        } else {
          // Re-validate DNS on retries to prevent DNS rebinding across attempts.
          const resolved =
            attempt === 1 && 'resolvedAddress' in check && 'resolvedFamily' in check
              ? (check as Extract<
                  Awaited<ReturnType<typeof resolveAndValidateOutboundUrl>>,
                  { valid: true }
                >)
              : await resolveAndValidateOutboundUrl(
                  params.targetUrl,
                  params.channel,
                  this.dnsLookupOverride,
                );
          if (!resolved.valid) {
            clearTimeout(timer);
            return {
              sent: false,
              attempts: attempt,
              responseStatus: lastStatus,
              error: resolved.reason,
            };
          }
          const pinned = await safePinnedHttpRequest({
            url: resolved.normalizedUrl,
            hostname: resolved.hostname,
            resolvedAddress: resolved.resolvedAddress,
            resolvedFamily: resolved.resolvedFamily,
            method: 'POST',
            headers,
            body,
            timeoutMs: this.timeoutMs,
          });
          status = pinned.status;
        }
        clearTimeout(timer);
        lastStatus = status;

        if (status >= 200 && status < 300) {
          return {
            sent: true,
            attempts: attempt,
            responseStatus: status,
            error: null,
          };
        }

        lastError = `Provider returned HTTP ${status}.`;
        if (!this.isRetryableStatus(status) || attempt >= maxAttempts) {
          return {
            sent: false,
            attempts: attempt,
            responseStatus: status,
            error: lastError,
          };
        }
      } catch (err) {
        clearTimeout(timer);
        lastError =
          err instanceof Error && err.name === 'AbortError'
            ? `Request timed out after ${this.timeoutMs}ms.`
            : err instanceof Error
              ? err.message.slice(0, 300)
              : 'Network delivery error.';
        if (attempt >= maxAttempts) {
          this.logger.warn(
            `Webhook delivery failed (${params.channel}, attempts=${attempt}): ${lastError}`,
          );
          return {
            sent: false,
            attempts: attempt,
            responseStatus: lastStatus,
            error: lastError,
          };
        }
      }

      // Exponential backoff with small deterministic cap (250ms, 500ms, 1000ms, ...).
      const backoffMs = Math.min(4000, 250 * Math.pow(2, attempt - 1));
      await this.sleepFn(backoffMs);
    }

    return {
      sent: false,
      attempts: maxAttempts,
      responseStatus: lastStatus,
      error: lastError ?? 'Webhook delivery failed.',
    };
  }
}
