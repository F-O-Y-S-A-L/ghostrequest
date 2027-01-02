import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { type Connection, Model, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import {
  decryptSecret,
  deriveEncryptionKey,
  type DnsLookupFn,
  encryptSecret,
  resolveAndValidateOutboundUrl,
  safePinnedHttpRequest,
  validateWebhookUrl,
} from '../notifications/webhook-secret.util.js';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  CreateSyntheticCheckDto,
  UpdateSyntheticCheckDto,
} from './dto/synthetics.dto.js';
import {
  SyntheticCheckResult,
  SyntheticCheckResultDocument,
} from './schemas/synthetic-check-result.schema.js';
import {
  SyntheticCheck,
  SyntheticCheckDocument,
} from './schemas/synthetic-check.schema.js';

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

export interface DowntimeWindow {
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number;
  recoveredAt: string | null;
  failedChecks: number;
}

const DISALLOWED_HEADER_NAMES = new Set(['host', 'content-length', 'connection', 'transfer-encoding']);

function sanitizeHeaderMap(raw?: Record<string, string> | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries = Object.entries(raw).slice(0, 20);
  for (const [k, v] of entries) {
    const key = k.trim();
    if (!key || !/^[A-Za-z0-9-]+$/.test(key)) continue;
    if (DISALLOWED_HEADER_NAMES.has(key.toLowerCase())) continue;
    if (typeof v !== 'string') continue;
    out[key] = v.slice(0, 2048);
  }
  return out;
}

export function computeUptimeMetrics(
  results: Array<{ success: boolean; latencyMs: number; checkedAt: Date }>,
  intervalSeconds: number,
  window: '24h' | '7d' | '30d',
): UptimeWindowSummary {
  if (results.length === 0) {
    return {
      window,
      totalChecks: 0,
      successfulChecks: 0,
      failedChecks: 0,
      uptimePercent: null,
      avgLatencyMs: null,
      downtimeMinutes: 0,
      status: 'insufficient_data',
    };
  }
  const successfulChecks = results.filter((r) => r.success).length;
  const failedChecks = results.length - successfulChecks;
  const uptimePercent = Number(((successfulChecks / results.length) * 100).toFixed(3));
  const avgLatencyMs = Math.round(
    results.reduce((acc, r) => acc + r.latencyMs, 0) / results.length,
  );
  const downtimeMinutes = Number(((failedChecks * intervalSeconds) / 60).toFixed(2));
  const latest = results[0];
  return {
    window,
    totalChecks: results.length,
    successfulChecks,
    failedChecks,
    uptimePercent,
    avgLatencyMs,
    downtimeMinutes,
    status: latest.success ? 'up' : 'down',
  };
}

export function extractDowntimeTimeline(
  resultsAsc: Array<{ success: boolean; checkedAt: Date }>,
  intervalSeconds: number,
): DowntimeWindow[] {
  const periods: DowntimeWindow[] = [];
  let active: { startedAt: Date; lastFailAt: Date; failedChecks: number } | null = null;

  for (const r of resultsAsc) {
    if (!r.success) {
      if (!active) {
        active = { startedAt: r.checkedAt, lastFailAt: r.checkedAt, failedChecks: 1 };
      } else {
        active.lastFailAt = r.checkedAt;
        active.failedChecks += 1;
      }
    } else if (active) {
      const durationMs = Math.max(
        r.checkedAt.getTime() - active.startedAt.getTime(),
        intervalSeconds * 1000,
      );
      periods.push({
        startedAt: active.startedAt.toISOString(),
        endedAt: r.checkedAt.toISOString(),
        recoveredAt: r.checkedAt.toISOString(),
        durationMinutes: Number((durationMs / 60_000).toFixed(2)),
        failedChecks: active.failedChecks,
      });
      active = null;
    }
  }

  if (active) {
    const durationMs = Math.max(
      Date.now() - active.startedAt.getTime(),
      intervalSeconds * 1000,
    );
    periods.push({
      startedAt: active.startedAt.toISOString(),
      endedAt: null,
      recoveredAt: null,
      durationMinutes: Number((durationMs / 60_000).toFixed(2)),
      failedChecks: active.failedChecks,
    });
  }

  return periods.reverse();
}

@Injectable()
export class SyntheticsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SyntheticsService.name);
  private readonly encryptionKey: Buffer | null;
  private readonly isProduction: boolean;
  private readonly schedulerEnabled: boolean;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private dnsLookupOverride: DnsLookupFn | undefined = undefined;
  private requestOverride:
    | ((opts: Parameters<typeof safePinnedHttpRequest>[0]) => Promise<{ status: number; location: string | null }>)
    | null = null;

  constructor(
    @InjectModel(SyntheticCheck.name)
    private readonly checkModel: Model<SyntheticCheckDocument>,
    @InjectModel(SyntheticCheckResult.name)
    private readonly resultModel: Model<SyntheticCheckResultDocument>,
    private readonly projectsService: ProjectsService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {
    const cfg =
      typeof configService?.get === 'function'
        ? configService.get<AppConfig>('app')
        : undefined;
    const nodeEnv = cfg?.nodeEnv ?? process.env.NODE_ENV ?? 'development';
    this.isProduction = nodeEnv === 'production';

    if (cfg?.webhookEncryptionKey) {
      this.encryptionKey = deriveEncryptionKey(cfg.webhookEncryptionKey);
    } else if (cfg?.jwtAccessSecret) {
      this.encryptionKey = deriveEncryptionKey(cfg.jwtAccessSecret);
      if (this.isProduction) {
        this.logger.warn(
          'WEBHOOK_ENCRYPTION_KEY is not set; synthetic headers are falling back to JWT_ACCESS_SECRET. Configure a dedicated WEBHOOK_ENCRYPTION_KEY.',
        );
      }
    } else if (this.isProduction) {
      this.encryptionKey = null;
      this.logger.warn(
        'WEBHOOK_ENCRYPTION_KEY is missing in production; encrypted synthetic headers are disabled until configured.',
      );
    } else {
      // Non-production ephemeral key only (no hardcoded secret literal).
      this.encryptionKey = randomBytes(32);
    }

    this.schedulerEnabled = nodeEnv !== 'test' && process.env.SYNTHETICS_ENABLED !== 'false';
  }

  /** Used in tests to inject deterministic DNS/HTTP doubles. */
  setTransportForTesting(
    dnsLookupFn?: DnsLookupFn,
    requestFn?: (opts: Parameters<typeof safePinnedHttpRequest>[0]) => Promise<{ status: number; location: string | null }>,
  ) {
    this.dnsLookupOverride = dnsLookupFn;
    this.requestOverride = requestFn ?? null;
  }

  private requireEncryptionKey(): Buffer {
    if (!this.encryptionKey) {
      throw new ServiceUnavailableException(
        'WEBHOOK_ENCRYPTION_KEY must be configured on the server to store or read encrypted headers.',
      );
    }
    return this.encryptionKey;
  }

  onModuleInit() {
    if (!this.schedulerEnabled) return;
    this.timer = setInterval(() => {
      void this.runDueChecks();
    }, 30_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private toView(doc: SyntheticCheckDocument) {
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      name: doc.name,
      url: doc.url,
      method: doc.method,
      expectedStatus: doc.expectedStatus,
      intervalSeconds: doc.intervalSeconds,
      timeoutMs: doc.timeoutMs,
      headerNames: doc.headerNames ?? [],
      serviceName: doc.serviceName ?? '',
      enabled: doc.enabled,
      currentStatus: doc.currentStatus,
      lastCheckedAt: doc.lastCheckedAt ? doc.lastCheckedAt.toISOString() : null,
      lastLatencyMs: doc.lastLatencyMs ?? null,
      lastStatusCode: doc.lastStatusCode ?? null,
      lastError: doc.lastError ?? null,
      nextRunAt: doc.nextRunAt ? doc.nextRunAt.toISOString() : null,
      activeIncidentId: doc.activeIncidentId ? doc.activeIncidentId.toString() : null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  private async assertSafeUrl(rawUrl: string): Promise<string> {
    const staticCheck = validateWebhookUrl(rawUrl, 'webhook');
    if (!staticCheck.valid) {
      throw new BadRequestException(staticCheck.reason);
    }
    const resolved = await resolveAndValidateOutboundUrl(
      rawUrl,
      'webhook',
      this.dnsLookupOverride,
    );
    if (!resolved.valid) {
      throw new BadRequestException(resolved.reason);
    }
    return resolved.normalizedUrl;
  }

  async create(
    userId: string,
    projectId: string,
    dto: CreateSyntheticCheckDto,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    const normalizedUrl = await this.assertSafeUrl(dto.url);
    const cleanHeaders = sanitizeHeaderMap(dto.headers);
    const headerNames = Object.keys(cleanHeaders);
    const headersEncrypted =
      headerNames.length > 0
        ? encryptSecret(JSON.stringify(cleanHeaders), this.requireEncryptionKey())
        : null;

    const created = await this.checkModel.create({
      projectId: project._id,
      name: dto.name.trim(),
      url: normalizedUrl,
      method: dto.method ?? 'GET',
      expectedStatus: dto.expectedStatus ?? 200,
      intervalSeconds: dto.intervalSeconds ?? 300,
      timeoutMs: dto.timeoutMs ?? 10000,
      headersEncrypted,
      headerNames,
      serviceName: (dto.serviceName ?? '').trim(),
      enabled: dto.enabled ?? true,
      currentStatus: 'insufficient_data',
      nextRunAt: dto.enabled === false ? null : new Date(),
    });

    return this.toView(created);
  }

  async list(userId: string, projectId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    const checks = await this.checkModel
      .find({ projectId: project._id })
      .sort({ createdAt: -1 })
      .exec();
    return { items: checks.map((c) => this.toView(c)) };
  }

  async update(
    userId: string,
    projectId: string,
    checkId: string,
    dto: UpdateSyntheticCheckDto,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(checkId)) {
      throw new NotFoundException('Synthetic check not found.');
    }
    const check = await this.checkModel
      .findOne({ _id: new Types.ObjectId(checkId), projectId: project._id })
      .exec();
    if (!check) throw new NotFoundException('Synthetic check not found.');

    if (dto.name !== undefined) check.name = dto.name.trim();
    if (dto.url !== undefined) check.url = await this.assertSafeUrl(dto.url);
    if (dto.method !== undefined) check.method = dto.method;
    if (dto.expectedStatus !== undefined) check.expectedStatus = dto.expectedStatus;
    if (dto.intervalSeconds !== undefined) check.intervalSeconds = dto.intervalSeconds;
    if (dto.timeoutMs !== undefined) check.timeoutMs = dto.timeoutMs;
    if (dto.serviceName !== undefined) check.serviceName = dto.serviceName.trim();
    if (dto.enabled !== undefined) {
      check.enabled = dto.enabled;
      check.nextRunAt = dto.enabled ? new Date() : null;
    }
    if (dto.headers !== undefined) {
      if (dto.headers === null) {
        check.headersEncrypted = null;
        check.headerNames = [];
      } else {
        const cleanHeaders = sanitizeHeaderMap(dto.headers);
        check.headerNames = Object.keys(cleanHeaders);
        check.headersEncrypted =
          check.headerNames.length > 0
            ? encryptSecret(JSON.stringify(cleanHeaders), this.requireEncryptionKey())
            : null;
      }
    }

    const saved = await check.save();
    return this.toView(saved);
  }

  async remove(userId: string, projectId: string, checkId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(checkId)) {
      throw new NotFoundException('Synthetic check not found.');
    }
    const check = await this.checkModel
      .findOne({ _id: new Types.ObjectId(checkId), projectId: project._id })
      .exec();
    if (!check) throw new NotFoundException('Synthetic check not found.');

    await Promise.all([
      this.resultModel.deleteMany({ checkId: check._id }).exec(),
      this.checkModel.deleteOne({ _id: check._id }).exec(),
    ]);
    return { deleted: true, id: checkId };
  }

  async runDueChecks(): Promise<number> {
    const summary = await this.runDueChecksDetailed();
    return summary.executed;
  }

  async runDueChecksDetailed(): Promise<{
    scanned: number;
    claimed: number;
    executed: number;
    skipped: number;
  }> {
    if (this.ticking) {
      return { scanned: 0, claimed: 0, executed: 0, skipped: 0 };
    }
    this.ticking = true;
    try {
      const now = new Date();
      const due = await this.checkModel
        .find({
          enabled: true,
          $or: [{ nextRunAt: null }, { nextRunAt: { $lte: now } }],
          $and: [
            {
              $or: [
                { runningLockUntil: null },
                { runningLockUntil: { $lt: now } },
              ],
            },
          ],
        })
        .sort({ nextRunAt: 1 })
        .select('_id')
        .limit(25)
        .exec();

      let claimed = 0;
      let executed = 0;
      let skipped = 0;
      for (const item of due) {
        const res = await this.executeCheckById(item._id.toString());
        if (!res) {
          skipped += 1;
          continue;
        }
        claimed += 1;
        executed += 1;
      }
      return { scanned: due.length, claimed, executed, skipped };
    } finally {
      this.ticking = false;
    }
  }

  private async isProjectEligible(projectId: Types.ObjectId): Promise<boolean> {
    const db = this.connection?.db;
    if (!db) return true;
    const project = await db
      .collection<{ ownerId?: Types.ObjectId; status?: string }>('projects')
      .findOne({ _id: projectId }, { projection: { ownerId: 1, status: 1 } });
    if (!project || project.status !== 'active') return false;
    if (!project.ownerId) return true;
    const owner = await db
      .collection<{ accountStatus?: string }>('users')
      .findOne({ _id: project.ownerId }, { projection: { accountStatus: 1 } });
    if (!owner) return false;
    return (owner.accountStatus ?? 'active') === 'active';
  }

  async runNow(userId: string, projectId: string, checkId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(checkId)) {
      throw new NotFoundException('Synthetic check not found.');
    }
    const exists = await this.checkModel
      .findOne({ _id: new Types.ObjectId(checkId), projectId: project._id })
      .exec();
    if (!exists) throw new NotFoundException('Synthetic check not found.');

    const result = await this.executeCheckById(checkId);
    if (!result) {
      throw new ConflictException('Synthetic check is already running.');
    }
    return result;
  }

  async executeCheckById(checkId: string) {
    if (!Types.ObjectId.isValid(checkId)) return null;
    const now = new Date();
    const lockOwner = randomBytes(12).toString('hex');
    const lockUntil = new Date(now.getTime() + 90_000);
    const locked = await this.checkModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(checkId),
          $or: [
            { runningLockUntil: null },
            { runningLockUntil: { $lt: now } },
          ],
        },
        {
          $set: {
            runningLockUntil: lockUntil,
            runningLockOwner: lockOwner,
          },
        },
        { new: true },
      )
      .select('+headersEncrypted +runningLockOwner')
      .exec();

    if (!locked) return null;

    let completedSave = false;
    try {
      // Skip checks belonging to archived projects or accounts scheduled for deletion.
      if (!(await this.isProjectEligible(locked.projectId))) {
        await this.checkModel
          .updateOne(
            { _id: locked._id, runningLockOwner: lockOwner },
            {
              $set: {
                enabled: false,
                nextRunAt: null,
                runningLockUntil: null,
                runningLockOwner: null,
              },
            },
          )
          .exec();
        completedSave = true;
        return null;
      }

      let headers: Record<string, string> = {};
      if (locked.headersEncrypted && this.encryptionKey) {
        try {
          headers = JSON.parse(
            decryptSecret(locked.headersEncrypted, this.encryptionKey),
          ) as Record<string, string>;
        } catch {
          this.logger.warn(`Could not decrypt headers for synthetic check ${checkId}`);
        }
      }

      // Resolve & validate DNS at execution time and pin the socket to the validated IP.
      const urlCheck = await resolveAndValidateOutboundUrl(
        locked.url,
        'webhook',
        this.dnsLookupOverride,
      );
      const startedAt = Date.now();
      let statusCode: number | null = null;
      let success = false;
      let errorMessage: string | null = null;

      if (!urlCheck.valid) {
        errorMessage = urlCheck.reason;
      } else {
        try {
          const reqFn = this.requestOverride ?? safePinnedHttpRequest;
          const res = await reqFn({
            url: urlCheck.normalizedUrl,
            hostname: urlCheck.hostname,
            resolvedAddress: urlCheck.resolvedAddress,
            resolvedFamily: urlCheck.resolvedFamily,
            method: locked.method,
            headers: {
              'User-Agent': 'GhostRequest-Synthetics/1.0',
              ...headers,
            },
            timeoutMs: locked.timeoutMs,
          });
          statusCode = res.status;
          success = res.status === locked.expectedStatus;
          if (!success) {
            errorMessage =
              res.status >= 300 && res.status < 400
                ? `Unexpected redirect response HTTP ${res.status} (redirects are not followed).`
                : `Expected HTTP ${locked.expectedStatus}, received ${res.status}.`;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Request failed';
          errorMessage =
            err instanceof Error && err.name === 'AbortError'
              ? `Request timed out after ${locked.timeoutMs}ms.`
              : msg.slice(0, 500);
        }
      }

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const checkedAt = new Date();

      const recorded = await this.resultModel.create({
        projectId: locked.projectId,
        checkId: locked._id,
        success,
        statusCode,
        latencyMs,
        errorMessage,
        checkedAt,
      });

      const nextRunAt = locked.enabled
        ? new Date(checkedAt.getTime() + locked.intervalSeconds * 1000)
        : null;

      // Release lock and persist status ONLY if this worker still owns the lease.
      await this.checkModel
        .updateOne(
          { _id: locked._id, runningLockOwner: lockOwner },
          {
            $set: {
              currentStatus: success ? 'up' : 'down',
              lastCheckedAt: checkedAt,
              lastLatencyMs: latencyMs,
              lastStatusCode: statusCode,
              lastError: errorMessage,
              nextRunAt,
              runningLockUntil: null,
              runningLockOwner: null,
            },
          },
        )
        .exec();
      completedSave = true;

      return {
        id: recorded._id.toString(),
        checkId: locked._id.toString(),
        success,
        statusCode,
        latencyMs,
        errorMessage,
        checkedAt: checkedAt.toISOString(),
      };
    } finally {
      if (!completedSave) {
        // Release lease immediately on unexpected errors without clobbering another worker's lease.
        await this.checkModel
          .updateOne(
            { _id: locked._id, runningLockOwner: lockOwner },
            { $set: { runningLockUntil: null, runningLockOwner: null } },
          )
          .exec()
          .catch((err: unknown) => {
            this.logger.warn(
              `Failed to release synthetic check lock for check=${locked._id.toString()}: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
      }
    }
  }

  async getHistory(
    userId: string,
    projectId: string,
    checkId: string,
    limit = 100,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    if (!Types.ObjectId.isValid(checkId)) {
      throw new NotFoundException('Synthetic check not found.');
    }
    const check = await this.checkModel
      .findOne({ _id: new Types.ObjectId(checkId), projectId: project._id })
      .exec();
    if (!check) throw new NotFoundException('Synthetic check not found.');

    const safeLimit = Math.max(1, Math.min(limit, 500));
    const docs = await this.resultModel
      .find({ checkId: check._id })
      .sort({ checkedAt: -1 })
      .limit(safeLimit)
      .exec();

    return {
      check: this.toView(check),
      items: docs.map((d) => ({
        id: d._id.toString(),
        success: d.success,
        statusCode: d.statusCode,
        latencyMs: d.latencyMs,
        errorMessage: d.errorMessage,
        checkedAt: d.checkedAt.toISOString(),
      })),
    };
  }

  async getUptimeSummary(userId: string, projectId: string) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    const checks = await this.checkModel
      .find({ projectId: project._id })
      .sort({ createdAt: -1 })
      .exec();

    const now = Date.now();
    const ms24h = now - 24 * 60 * 60 * 1000;
    const ms7d = now - 7 * 24 * 60 * 60 * 1000;
    const ms30d = now - 30 * 24 * 60 * 60 * 1000;

    const activeIncidents = this.connection?.db
      ? await this.connection.db
          .collection<{ _id: Types.ObjectId; title?: string; status?: string; affectedServices?: string[] }>(
            'incidents',
          )
          .find({
            projectId: project._id,
            status: { $in: ['open', 'investigating', 'identified', 'monitoring'] },
          })
          .limit(50)
          .toArray()
      : [];

    const items = await Promise.all(
      checks.map(async (check) => {
        const resultsDesc = await this.resultModel
          .find({
            checkId: check._id,
            checkedAt: { $gte: new Date(ms30d) },
          })
          .sort({ checkedAt: -1 })
          .limit(5000)
          .exec();

        const r24 = resultsDesc.filter((r) => r.checkedAt.getTime() >= ms24h);
        const r7 = resultsDesc.filter((r) => r.checkedAt.getTime() >= ms7d);

        const downtime = extractDowntimeTimeline(
          [...resultsDesc].reverse(),
          check.intervalSeconds,
        );

        const linkedIncidents = activeIncidents
          .filter(
            (inc) =>
              check.activeIncidentId?.toString() === inc._id.toString() ||
              (check.serviceName &&
                Array.isArray(inc.affectedServices) &&
                inc.affectedServices.includes(check.serviceName)),
          )
          .map((inc) => ({
            id: inc._id.toString(),
            title: inc.title ?? 'Incident',
            status: inc.status ?? 'open',
          }));

        return {
          check: this.toView(check),
          windows: {
            '24h': computeUptimeMetrics(r24, check.intervalSeconds, '24h'),
            '7d': computeUptimeMetrics(r7, check.intervalSeconds, '7d'),
            '30d': computeUptimeMetrics(resultsDesc, check.intervalSeconds, '30d'),
          },
          downtimeTimeline: downtime.slice(0, 20),
          linkedIncidents,
        };
      }),
    );

    const measured = items.filter((i) => i.windows['24h'].uptimePercent !== null);
    const overallUptime24h =
      measured.length > 0
        ? Number(
            (
              measured.reduce((acc, i) => acc + (i.windows['24h'].uptimePercent ?? 0), 0) /
              measured.length
            ).toFixed(3),
          )
        : null;

    return {
      totalChecks: checks.length,
      overallStatus:
        checks.length === 0 || measured.length === 0
          ? 'insufficient_data'
          : items.some((i) => i.check.currentStatus === 'down')
            ? 'degraded'
            : 'up',
      overallUptime24h,
      items,
    };
  }
}
