import { Injectable } from '@nestjs/common';

export interface MetricsSnapshot {
  scope: 'per-api-instance-in-memory';
  isMultiInstanceAggregated: false;
  startedAt: string;
  uptimeSeconds: number;
  http: {
    requestsTotal: number;
    byStatusClass: Record<'2xx' | '3xx' | '4xx' | '5xx', number>;
    durationMs: {
      count: number;
      sum: number;
      avg: number;
      max: number;
    };
  };
  ingestion: {
    batchesTotal: number;
    acceptedTotal: number;
    duplicatesTotal: number;
    rejectedTotal: number;
    failuresTotal: number;
    latencyMs: {
      count: number;
      sum: number;
      avg: number;
      max: number;
    };
  };
  db: {
    operationFailuresTotal: number;
  };
  alerts: {
    evaluationRunsTotal: number;
    evaluationFailuresTotal: number;
    triggeredTotal: number;
  };
  notifications: {
    deliveryFailuresTotal: number;
  };
}

interface DurationTracker {
  count: number;
  sum: number;
  max: number;
}

function recordDuration(tracker: DurationTracker, ms: number): void {
  const safe = Number.isFinite(ms) && ms >= 0 ? ms : 0;
  tracker.count += 1;
  tracker.sum += safe;
  if (safe > tracker.max) {
    tracker.max = safe;
  }
}

function toDurationView(tracker: DurationTracker) {
  return {
    count: tracker.count,
    sum: Math.round(tracker.sum * 100) / 100,
    avg: tracker.count > 0 ? Math.round((tracker.sum / tracker.count) * 100) / 100 : 0,
    max: Math.round(tracker.max * 100) / 100,
  };
}

@Injectable()
export class MetricsService {
  private readonly startedAt = new Date();
  private httpRequestsTotal = 0;
  private httpByStatusClass: Record<'2xx' | '3xx' | '4xx' | '5xx', number> = {
    '2xx': 0,
    '3xx': 0,
    '4xx': 0,
    '5xx': 0,
  };
  private httpDuration: DurationTracker = { count: 0, sum: 0, max: 0 };

  private ingestionBatchesTotal = 0;
  private ingestionAcceptedTotal = 0;
  private ingestionDuplicatesTotal = 0;
  private ingestionRejectedTotal = 0;
  private ingestionFailuresTotal = 0;
  private ingestionLatency: DurationTracker = { count: 0, sum: 0, max: 0 };

  private dbOperationFailuresTotal = 0;
  private alertEvaluationRunsTotal = 0;
  private alertEvaluationFailuresTotal = 0;
  private alertTriggeredTotal = 0;
  private notificationDeliveryFailuresTotal = 0;

  recordHttpRequest(statusCode: number, durationMs: number): void {
    this.httpRequestsTotal += 1;
    if (statusCode >= 500) {
      this.httpByStatusClass['5xx'] += 1;
    } else if (statusCode >= 400) {
      this.httpByStatusClass['4xx'] += 1;
    } else if (statusCode >= 300) {
      this.httpByStatusClass['3xx'] += 1;
    } else {
      this.httpByStatusClass['2xx'] += 1;
    }
    recordDuration(this.httpDuration, durationMs);
  }

  recordIngestionBatch(params: {
    accepted: number;
    duplicates: number;
    rejected: number;
    durationMs: number;
  }): void {
    this.ingestionBatchesTotal += 1;
    this.ingestionAcceptedTotal += params.accepted;
    this.ingestionDuplicatesTotal += params.duplicates;
    this.ingestionRejectedTotal += params.rejected;
    recordDuration(this.ingestionLatency, params.durationMs);
  }

  recordIngestionFailure(durationMs?: number): void {
    this.ingestionFailuresTotal += 1;
    if (durationMs !== undefined) {
      recordDuration(this.ingestionLatency, durationMs);
    }
  }

  recordDbFailure(): void {
    this.dbOperationFailuresTotal += 1;
  }

  recordAlertEvaluation(triggered: number): void {
    this.alertEvaluationRunsTotal += 1;
    this.alertTriggeredTotal += triggered;
  }

  recordAlertEvaluationFailure(): void {
    this.alertEvaluationFailuresTotal += 1;
  }

  recordNotificationFailure(): void {
    this.notificationDeliveryFailuresTotal += 1;
  }

  getSnapshot(): MetricsSnapshot {
    return {
      scope: 'per-api-instance-in-memory',
      isMultiInstanceAggregated: false,
      startedAt: this.startedAt.toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt.getTime()) / 1000),
      http: {
        requestsTotal: this.httpRequestsTotal,
        byStatusClass: { ...this.httpByStatusClass },
        durationMs: toDurationView(this.httpDuration),
      },
      ingestion: {
        batchesTotal: this.ingestionBatchesTotal,
        acceptedTotal: this.ingestionAcceptedTotal,
        duplicatesTotal: this.ingestionDuplicatesTotal,
        rejectedTotal: this.ingestionRejectedTotal,
        failuresTotal: this.ingestionFailuresTotal,
        latencyMs: toDurationView(this.ingestionLatency),
      },
      db: {
        operationFailuresTotal: this.dbOperationFailuresTotal,
      },
      alerts: {
        evaluationRunsTotal: this.alertEvaluationRunsTotal,
        evaluationFailuresTotal: this.alertEvaluationFailuresTotal,
        triggeredTotal: this.alertTriggeredTotal,
      },
      notifications: {
        deliveryFailuresTotal: this.notificationDeliveryFailuresTotal,
      },
    };
  }
}
