import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, Model, Types } from 'mongoose';
import { ProjectsService } from '../projects/projects.service.js';
import { redactStringSecrets } from '../telemetry/telemetry-sanitizer.util.js';
import {
  type SecurityCategory,
  SecurityFinding,
  SecurityFindingDocument,
  type SecuritySeverity,
  type SecurityStatus,
} from './schemas/security-finding.schema.js';

const SENSITIVE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'bearer_token', regex: /\bBearer\s+[A-Za-z0-9\-._~+/]{12,}/i },
  { label: 'ghost_api_key', regex: /\bgr_[0-9a-f]{8}_[A-Za-z0-9_-]{12,}/ },
  { label: 'openai_style_key', regex: /\bsk-[A-Za-z0-9_-]{16,}/ },
  { label: 'github_token', regex: /\bghp_[A-Za-z0-9]{20,}/ },
  { label: 'google_api_key', regex: /\bAIza[0-9A-Za-z_-]{20,}/ },
  { label: 'private_key_block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export interface DetectedSignal {
  fingerprint: string;
  category: SecurityCategory;
  severity: SecuritySeverity;
  title: string;
  description: string;
  affectedServices: string[];
  evidence: Record<string, unknown>;
}

@Injectable()
export class SecurityIntelligenceService {
  constructor(
    @InjectModel(SecurityFinding.name)
    private readonly findingModel: Model<SecurityFindingDocument>,
    private readonly projectsService: ProjectsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  private toView(doc: SecurityFindingDocument) {
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      category: doc.category,
      severity: doc.severity,
      status: doc.status,
      title: doc.title,
      description: doc.description,
      affectedServices: doc.affectedServices ?? [],
      occurrenceCount: doc.occurrenceCount,
      firstDetectedAt: doc.firstDetectedAt.toISOString(),
      lastDetectedAt: doc.lastDetectedAt.toISOString(),
      evidence: doc.evidence ?? null,
    };
  }

  async analyzeProject(userId: string, projectId: string, windowHours = 24) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    const db = this.connection?.db;
    if (!db) {
      return { scannedTraces: 0, scannedLogs: 0, findingsCreatedOrUpdated: 0 };
    }

    const safeHours = Math.max(1, Math.min(windowHours, 168));
    const since = new Date(Date.now() - safeHours * 60 * 60 * 1000);
    const dayBucket = new Date().toISOString().slice(0, 10);

    const [traces, logs] = await Promise.all([
      db
        .collection<{
          serviceName?: string;
          operationName?: string;
          statusCode?: number;
          startedAt?: Date;
        }>('traces')
        .find(
          { projectId: project._id, startedAt: { $gte: since } },
          { projection: { serviceName: 1, operationName: 1, statusCode: 1, startedAt: 1 } },
        )
        .limit(5000)
        .toArray(),
      db
        .collection<{
          serviceName?: string;
          level?: string;
          message?: string;
          timestamp?: Date;
        }>('logs')
        .find(
          { projectId: project._id, timestamp: { $gte: since } },
          { projection: { serviceName: 1, level: 1, message: 1, timestamp: 1 } },
        )
        .limit(5000)
        .toArray(),
    ]);

    const signals: DetectedSignal[] = [];

    // 1. Auth failures (401/403 traces) & repeated failed login operations
    const authFailures = traces.filter(
      (t) => t.statusCode === 401 || t.statusCode === 403,
    );
    const loginFailures = authFailures.filter((t) =>
      /(login|signin|sign-in|auth\/token|oauth)/i.test(t.operationName ?? ''),
    );
    if (loginFailures.length >= 10) {
      const services = [...new Set(loginFailures.map((t) => t.serviceName || 'unknown'))];
      signals.push({
        fingerprint: `repeated_failed_login:${dayBucket}:${services[0]}`,
        category: 'repeated_failed_login',
        severity: loginFailures.length >= 50 ? 'critical' : 'high',
        title: `Repeated failed login attempts (${loginFailures.length} in ${safeHours}h)`,
        description:
          'Telemetry recorded an elevated count of 401/403 responses on authentication or login endpoints.',
        affectedServices: services,
        evidence: {
          count: loginFailures.length,
          windowHours: safeHours,
          sampleOperations: [...new Set(loginFailures.map((t) => t.operationName ?? '').filter(Boolean))].slice(0, 5),
        },
      });
    } else if (authFailures.length >= 15) {
      const services = [...new Set(authFailures.map((t) => t.serviceName || 'unknown'))];
      signals.push({
        fingerprint: `auth_failure_spike:${dayBucket}:${services[0]}`,
        category: 'auth_failure_spike',
        severity: authFailures.length >= 100 ? 'high' : 'medium',
        title: `Authentication failure spike (${authFailures.length} 401/403 responses)`,
        description:
          'Collected traces show a notable number of unauthorized or forbidden responses within the analysis window.',
        affectedServices: services,
        evidence: {
          count: authFailures.length,
          windowHours: safeHours,
          sampleOperations: [...new Set(authFailures.map((t) => t.operationName ?? '').filter(Boolean))].slice(0, 5),
        },
      });
    }

    // 2. Excessive rate-limit violations (HTTP 429)
    const rateLimited = traces.filter((t) => t.statusCode === 429);
    if (rateLimited.length >= 10) {
      const services = [...new Set(rateLimited.map((t) => t.serviceName || 'unknown'))];
      signals.push({
        fingerprint: `rate_limit_excess:${dayBucket}:${services[0]}`,
        category: 'rate_limit_excess',
        severity: rateLimited.length >= 100 ? 'high' : 'medium',
        title: `Elevated rate-limit responses (${rateLimited.length} HTTP 429s)`,
        description:
          'Services returned a high number of HTTP 429 responses, indicating traffic bursts or potential automated abuse.',
        affectedServices: services,
        evidence: {
          count: rateLimited.length,
          windowHours: safeHours,
          sampleOperations: [...new Set(rateLimited.map((t) => t.operationName ?? '').filter(Boolean))].slice(0, 5),
        },
      });
    }

    // 3. Abnormal hourly request volume spikes
    const hourlyCounts = new Map<string, number>();
    for (const t of traces) {
      if (!t.startedAt) continue;
      const bucket = t.startedAt.toISOString().slice(0, 13);
      hourlyCounts.set(bucket, (hourlyCounts.get(bucket) ?? 0) + 1);
    }
    const bucketVals = Array.from(hourlyCounts.values()).sort((a, b) => a - b);
    if (bucketVals.length >= 4) {
      const median = bucketVals[Math.floor(bucketVals.length / 2)];
      const maxBucket = bucketVals[bucketVals.length - 1];
      if (median > 0 && maxBucket >= 50 && maxBucket >= median * 3) {
        signals.push({
          fingerprint: `abnormal_volume:${dayBucket}`,
          category: 'abnormal_volume',
          severity: maxBucket >= median * 6 ? 'high' : 'medium',
          title: `Abnormal request volume spike (${maxBucket}/hr vs ${median}/hr median)`,
          description:
            'Hourly request volume rose significantly above the recent baseline median.',
          affectedServices: [...new Set(traces.map((t) => t.serviceName || 'unknown'))].slice(0, 5),
          evidence: {
            peakHourlyRequests: maxBucket,
            medianHourlyRequests: median,
            ratio: Number((maxBucket / median).toFixed(2)),
          },
        });
      }
    }

    // 4. Possible sensitive data exposure in logs (evidence strictly redacted!)
    const exposedLogs: Array<{ serviceName: string; pattern: string; redactedExcerpt: string }> = [];
    for (const log of logs) {
      const msg = log.message ?? '';
      if (!msg || msg.includes('[REDACTED]')) continue;
      for (const pat of SENSITIVE_PATTERNS) {
        if (pat.regex.test(msg)) {
          exposedLogs.push({
            serviceName: log.serviceName || 'unknown',
            pattern: pat.label,
            redactedExcerpt: redactStringSecrets(msg, 140),
          });
          break;
        }
      }
      if (exposedLogs.length >= 10) break;
    }
    if (exposedLogs.length > 0) {
      const services = [...new Set(exposedLogs.map((e) => e.serviceName))];
      signals.push({
        fingerprint: `sensitive_data_exposure:${dayBucket}:${exposedLogs[0].pattern}`,
        category: 'sensitive_data_exposure',
        severity: 'high',
        title: `Possible secret or credential pattern detected in logs (${exposedLogs.length})`,
        description:
          'Log messages matched patterns resembling tokens, API keys, or private key headers. Stored evidence excerpts are redacted.',
        affectedServices: services,
        evidence: {
          matches: exposedLogs.length,
          patternsDetected: [...new Set(exposedLogs.map((e) => e.pattern))],
          samples: exposedLogs.slice(0, 3),
        },
      });
    }

    const now = new Date();
    for (const s of signals) {
      await this.findingModel
        .findOneAndUpdate(
          { projectId: project._id, fingerprint: s.fingerprint },
          {
            $set: {
              category: s.category,
              severity: s.severity,
              title: s.title,
              description: s.description,
              affectedServices: s.affectedServices,
              lastDetectedAt: now,
              evidence: s.evidence,
            },
            $setOnInsert: {
              status: 'open',
              firstDetectedAt: now,
            },
            $inc: { occurrenceCount: 1 },
          },
          { upsert: true, new: true },
        )
        .exec();
    }

    return {
      scannedTraces: traces.length,
      scannedLogs: logs.length,
      findingsCreatedOrUpdated: signals.length,
      disclaimer:
        'Evidence-based telemetry anomaly detection only; does not replace dedicated WAF, SIEM, or penetration testing.',
    };
  }

  async list(
    userId: string,
    projectId: string,
    status?: SecurityStatus,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'VIEWER',
    );
    const filter: Record<string, unknown> = { projectId: project._id };
    if (status) filter.status = status;

    const docs = await this.findingModel
      .find(filter)
      .sort({ lastDetectedAt: -1 })
      .limit(200)
      .exec();

    return {
      items: docs.map((d) => this.toView(d)),
      summary: {
        open: docs.filter((d) => d.status === 'open').length,
        investigating: docs.filter((d) => d.status === 'investigating').length,
        critical: docs.filter((d) => d.severity === 'critical' && d.status !== 'resolved' && d.status !== 'ignored').length,
        high: docs.filter((d) => d.severity === 'high' && d.status !== 'resolved' && d.status !== 'ignored').length,
      },
      disclaimer:
        'Security Intelligence reports evidence-based signals derived from collected telemetry only and does not claim complete cybersecurity protection.',
    };
  }

  async updateStatus(
    userId: string,
    projectId: string,
    findingId: string,
    status: SecurityStatus,
  ) {
    const { project } = await this.projectsService.assertProjectAccess(
      userId,
      projectId,
      'DEVELOPER',
    );
    if (!Types.ObjectId.isValid(findingId)) {
      throw new NotFoundException('Security finding not found.');
    }
    const doc = await this.findingModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(findingId), projectId: project._id },
        { $set: { status } },
        { new: true },
      )
      .exec();
    if (!doc) throw new NotFoundException('Security finding not found.');
    return this.toView(doc);
  }
}
