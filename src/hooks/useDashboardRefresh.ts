import { useCallback, useEffect, useRef, useState } from 'react';
import { tracesApi, type LiveActivityEvent } from '../services/apiClient';
import type { DashboardRefreshMode } from '../types';

export type RefreshConnectionState =
  | 'live'
  | 'connecting'
  | 'reconnecting'
  | 'polling'
  | 'paused'
  | 'offline'
  | 'manual';

interface UseDashboardRefreshOptions {
  enabled: boolean;
  projectId: string;
  environment?: string;
  mode: DashboardRefreshMode;
  onSync: () => Promise<void> | void;
  onActivityEvent: (event: LiveActivityEvent) => void;
}

const POLL_INTERVAL_MS: Partial<Record<DashboardRefreshMode, number>> = {
  '10s': 10_000,
  '30s': 30_000,
  '60s': 60_000,
};

/**
 * Coordinates real-time SSE streaming and interval polling for the dashboard.
 * - Prevents duplicate/overlapping sync requests with an in-flight guard.
 * - Pauses background refresh and SSE when the browser tab is hidden.
 * - Reconnects SSE with exponential backoff and syncs state on reconnect.
 */
export function useDashboardRefresh({
  enabled,
  projectId,
  environment,
  mode,
  onSync,
  onActivityEvent,
}: UseDashboardRefreshOptions): {
  connectionState: RefreshConnectionState;
  lastSyncedAt: string | null;
  triggerSync: () => void;
} {
  const [connectionState, setConnectionState] = useState<RefreshConnectionState>(
    mode === 'off' ? 'manual' : mode === 'realtime' ? 'connecting' : 'polling',
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden,
  );

  const inFlightRef = useRef(false);
  const onSyncRef = useRef(onSync);
  const onEventRef = useRef(onActivityEvent);
  const statsThrottleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onSyncRef.current = onSync;
  }, [onSync]);

  useEffect(() => {
    onEventRef.current = onActivityEvent;
  }, [onActivityEvent]);

  const runSync = useCallback(async () => {
    if (!enabled || !projectId || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      await onSyncRef.current();
      setLastSyncedAt(new Date().toISOString());
    } finally {
      inFlightRef.current = false;
    }
  }, [enabled, projectId]);

  const scheduleStatsRefresh = useCallback(() => {
    if (statsThrottleTimerRef.current !== null) return;
    statsThrottleTimerRef.current = window.setTimeout(() => {
      statsThrottleTimerRef.current = null;
      void runSync();
    }, 2_000);
  }, [runSync]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      const visible = !document.hidden;
      setIsVisible(visible);
      if (visible && enabled && projectId && mode !== 'off') {
        void runSync();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, projectId, mode, runSync]);

  useEffect(() => {
    return () => {
      if (statsThrottleTimerRef.current !== null) {
        window.clearTimeout(statsThrottleTimerRef.current);
        statsThrottleTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!enabled || !projectId) {
      setConnectionState(mode === 'off' ? 'manual' : 'offline');
      return;
    }

    if (mode === 'off') {
      setConnectionState('manual');
      return;
    }

    if (!isVisible) {
      setConnectionState('paused');
      return;
    }

    const intervalMs = POLL_INTERVAL_MS[mode];
    if (intervalMs) {
      setConnectionState('polling');
      const timer = window.setInterval(() => {
        void runSync();
      }, intervalMs);
      return () => window.clearInterval(timer);
    }

    // Real-time SSE mode with automatic reconnect + state sync on reconnect.
    let cancelled = false;
    let attempt = 0;
    let reconnectTimer: number | null = null;
    let activeController: AbortController | null = null;
    let hasConnectedOnce = false;

    const connect = async () => {
      if (cancelled) return;
      activeController = new AbortController();
      setConnectionState(hasConnectedOnce ? 'reconnecting' : 'connecting');

      try {
        await tracesApi.streamActivity(
          {
            projectId,
            environment: environment && environment !== 'all' ? environment : undefined,
          },
          {
            signal: activeController.signal,
            onOpen: () => {
              if (cancelled) return;
              const isReconnect = hasConnectedOnce;
              hasConnectedOnce = true;
              attempt = 0;
              setConnectionState('live');
              if (isReconnect) {
                void runSync();
              }
            },
            onEvent: (event) => {
              if (cancelled) return;
              onEventRef.current(event);
              scheduleStatsRefresh();
            },
          },
        );
      } catch {
        // Stream aborted or disconnected; handled by reconnect logic below.
      }

      if (cancelled) return;
      attempt += 1;
      const delayMs = Math.min(15_000, 1_000 * 2 ** Math.min(attempt - 1, 4));
      setConnectionState(attempt > 2 ? 'offline' : 'reconnecting');
      reconnectTimer = window.setTimeout(() => {
        void connect();
      }, delayMs);
    };

    void connect();

    // Gentle safety sync every 60s in real-time mode in case of multi-instance deployments.
    const safetySync = window.setInterval(() => {
      void runSync();
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(safetySync);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      activeController?.abort();
    };
  }, [enabled, projectId, environment, mode, isVisible, runSync, scheduleStatsRefresh]);

  return {
    connectionState,
    lastSyncedAt,
    triggerSync: () => {
      void runSync();
    },
  };
}
