import { useSyncExternalStore } from 'react';

type Listener = () => void;

const listeners = new Set<Listener>();
const subscriberTimestamps = new Map<symbol, number>();

let currentNowMs = Date.now();
let timerId: number | null = null;
let visibilityBound = false;

function getIntervalMs(): number {
  let minAgeMs = Infinity;
  for (const ts of subscriberTimestamps.values()) {
    const age = Math.max(0, currentNowMs - ts);
    if (age < minAgeMs) minAgeMs = age;
  }
  if (minAgeMs < 60_000) return 1_000;
  if (minAgeMs < 60 * 60_000) return 15_000;
  return 60_000;
}

function stopTimer(): void {
  if (timerId !== null) {
    window.clearTimeout(timerId);
    timerId = null;
  }
}

function scheduleNext(): void {
  stopTimer();
  if (listeners.size === 0) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const delay = getIntervalMs();
  timerId = window.setTimeout(() => {
    currentNowMs = Date.now();
    for (const listener of listeners) {
      listener();
    }
    scheduleNext();
  }, delay);
}

function handleVisibilityChange(): void {
  if (typeof document === 'undefined') return;
  if (document.hidden) {
    stopTimer();
  } else if (listeners.size > 0) {
    currentNowMs = Date.now();
    for (const listener of listeners) {
      listener();
    }
    scheduleNext();
  }
}

function ensureVisibilityListener(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', handleVisibilityChange);
  visibilityBound = true;
}

function subscribe(listener: Listener): () => void {
  ensureVisibilityListener();
  listeners.add(listener);
  if (timerId === null) {
    scheduleNext();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopTimer();
    }
  };
}

function getSnapshot(): number {
  return currentNowMs;
}

/**
 * Subscribes only the calling component to a shared relative-time clock.
 * Pauses automatically when the tab is hidden and adapts tick frequency
 * based on the freshest mounted timestamp.
 */
export function useRelativeClock(iso: string | null): number {
  const token = iso ? new Date(iso).getTime() : NaN;
  const nowMs = useSyncExternalStore(
    (listener) => {
      const sym = Symbol();
      if (!Number.isNaN(token)) {
        subscriberTimestamps.set(sym, token);
      }
      const unsub = subscribe(listener);
      scheduleNext();
      return () => {
        subscriberTimestamps.delete(sym);
        unsub();
      };
    },
    getSnapshot,
    getSnapshot,
  );
  return nowMs;
}
