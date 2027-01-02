import { Injectable } from '@nestjs/common';
import { Observable, Subject, filter } from 'rxjs';

export type LiveActivityEventKind = 'trace' | 'error' | 'log' | 'alert';

export type LiveActivityEventStatus = 'ok' | 'error' | 'warning' | 'info';

export interface LiveActivityEvent {
  id: string;
  kind: LiveActivityEventKind;
  projectId: string;
  environment: string | null;
  serviceName: string | null;
  title: string;
  subtitle: string | null;
  status: LiveActivityEventStatus;
  statusCode: number | null;
  duration: number | null;
  traceId: string | null;
  errorGroupId: string | null;
  httpMethod: string | null;
  timestamp: string;
}

/**
 * In-memory, project-scoped live event hub for Server-Sent Events (SSE).
 *
 * NOTE: On multi-instance or serverless deployments, this delivers events
 * produced on the same backend process. Clients pair SSE with automatic
 * reconnection and MongoDB state sync (GET /traces/activity & /traces/stats).
 */
@Injectable()
export class LiveEventsService {
  private readonly stream$ = new Subject<LiveActivityEvent>();

  emit(event: LiveActivityEvent): void {
    try {
      this.stream$.next(event);
    } catch {
      // Never allow real-time broadcasting failures to interrupt ingestion or alerting.
    }
  }

  subscribe(
    projectId: string,
    environment?: string,
  ): Observable<LiveActivityEvent> {
    const normalizedEnv = environment?.trim().toLowerCase() || undefined;
    return this.stream$.pipe(
      filter((event) => {
        if (event.projectId !== projectId) return false;
        if (normalizedEnv && event.environment && event.environment.toLowerCase() !== normalizedEnv) {
          return false;
        }
        return true;
      }),
    );
  }
}
