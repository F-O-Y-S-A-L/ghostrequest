import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { AppConfig } from '../../../config/app.config.js';
import type { IngestRequest } from './api-key-auth.guard.js';

interface RateBucket {
  count: number;
  resetAt: number;
}

const MAX_RATE_BUCKETS = 10_000;

@Injectable()
export class IngestRateLimitGuard implements CanActivate {
  private readonly keyBuckets = new Map<string, RateBucket>();
  private readonly projectEventBuckets = new Map<string, RateBucket>();
  private readonly ttlMs: number;
  private readonly limit: number;
  private readonly eventsPerWindow: number;
  private lastCleanup = Date.now();

  constructor(configService: ConfigService) {
    const appConfig = configService.getOrThrow<AppConfig>('app');
    this.ttlMs = appConfig.ingestThrottleTtlMs;
    this.limit = appConfig.ingestThrottleLimit;
    this.eventsPerWindow = appConfig.ingestEventsPerWindow;
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<IngestRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const ctx = req.ingestContext;
    const keyId = ctx
      ? `${ctx.projectId}:${ctx.apiKeyId}`
      : `ip:${req.ip || 'unknown'}`;

    const now = Date.now();
    this.maybePrune(this.keyBuckets, now);
    this.maybePrune(this.projectEventBuckets, now);

    // 1. Per-API-key request rate limit
    const reqBucket = this.consume(this.keyBuckets, keyId, 1, now);
    const remainingReqs = Math.max(0, this.limit - reqBucket.count);
    res.setHeader('X-RateLimit-Limit', String(this.limit));
    res.setHeader('X-RateLimit-Remaining', String(remainingReqs));

    if (reqBucket.count > this.limit) {
      const retryAfterSec = Math.max(1, Math.ceil((reqBucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      throw new HttpException(
        'Ingestion rate limit exceeded for this project API key.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 2. Per-project ingestion event quota
    if (ctx) {
      const estimatedEvents = this.estimateEventCount(req.body);
      const eventBucket = this.consume(
        this.projectEventBuckets,
        ctx.projectId,
        estimatedEvents,
        now,
      );
      if (eventBucket.count > this.eventsPerWindow) {
        const retryAfterSec = Math.max(
          1,
          Math.ceil((eventBucket.resetAt - now) / 1000),
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        throw new HttpException(
          'Project ingestion event quota exceeded for this rate-limit window.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    return true;
  }

  private estimateEventCount(body: unknown): number {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return 1;
    }
    const candidate = body as { events?: unknown };
    if (Array.isArray(candidate.events)) {
      return Math.max(1, candidate.events.length);
    }
    return 1;
  }

  private consume(
    store: Map<string, RateBucket>,
    key: string,
    delta: number,
    now: number,
  ): RateBucket {
    const existing = store.get(key);
    if (!existing || existing.resetAt <= now) {
      if (store.size >= MAX_RATE_BUCKETS) {
        const firstKey = store.keys().next().value;
        if (firstKey !== undefined) {
          store.delete(firstKey);
        }
      }
      const created: RateBucket = { count: delta, resetAt: now + this.ttlMs };
      store.set(key, created);
      return created;
    }
    existing.count += delta;
    return existing;
  }

  private maybePrune(store: Map<string, RateBucket>, now: number): void {
    if (now - this.lastCleanup < this.ttlMs && store.size < MAX_RATE_BUCKETS) {
      return;
    }
    this.lastCleanup = now;
    for (const [key, bucket] of store.entries()) {
      if (bucket.resetAt <= now) {
        store.delete(key);
      }
    }
  }
}
