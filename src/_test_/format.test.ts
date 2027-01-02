import { describe, expect, it } from 'vitest';
import {
  cn,
  formatBytes,
  formatDateShort,
  formatDuration,
  formatEnvLabel,
  formatRelativeTime,
  formatTimestamp,
  mergeActivityEvents,
  resolveDateRangeBounds,
} from '../utils/format.ts';

describe('format utilities', () => {
  it('formats durations across millisecond and second thresholds', () => {
    expect(formatDuration(0)).toBe('0ms');
    expect(formatDuration(42.6)).toBe('43ms');
    expect(formatDuration(999.4)).toBe('999ms');
    expect(formatDuration(1000)).toBe('1.00s');
    expect(formatDuration(2456)).toBe('2.46s');
  });

  it('formats byte sizes across B, KB, and MB units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.50 MB');
  });

  it('formats UTC timestamps deterministically and returns raw string for invalid input', () => {
    expect(formatTimestamp('2026-12-22T12:34:56.000Z', 'UTC')).toBe(
      'Dec 22, 12:34:56 UTC',
    );
    expect(formatTimestamp('not-a-timestamp', 'UTC')).toBe('not-a-timestamp');
  });

  it('formats short dates and passes through invalid strings', () => {
    expect(formatDateShort('2026-12-22T12:00:00.000Z')).toMatch(/Dec 22, 2026/);
    expect(formatDateShort('invalid-date')).toBe('invalid-date');
  });

  it('formats relative time across Just now, seconds, minutes, hours, and days', () => {
    const ref = Date.UTC(2026, 11, 22, 12, 55, 0);
    expect(formatRelativeTime(null, ref)).toBe('Never used');
    expect(formatRelativeTime('2026-12-22T12:54:58.000Z', ref)).toBe('Just now');
    expect(formatRelativeTime('2026-12-22T12:54:35.000Z', ref)).toBe('25s ago');
    expect(formatRelativeTime('2026-12-22T12:50:00.000Z', ref)).toBe('5m ago');
    expect(formatRelativeTime('2026-12-22T10:55:00.000Z', ref)).toBe('2h ago');
    expect(formatRelativeTime('2026-12-19T12:55:00.000Z', ref)).toBe('3d ago');
    expect(formatRelativeTime('invalid', ref)).toBe('invalid');
  });

  it('resolves preset and custom UTC date range bounds safely', () => {
    const now = Date.UTC(2026, 11, 22, 12, 0, 0);
    expect(resolveDateRangeBounds('5m', undefined, undefined, now)).toEqual({
      from: '2026-12-22T11:55:00.000Z',
    });
    expect(resolveDateRangeBounds('15m', undefined, undefined, now)).toEqual({
      from: '2026-12-22T11:45:00.000Z',
    });
    expect(
      resolveDateRangeBounds(
        'custom',
        '2026-12-20T00:00:00.000Z',
        '2026-12-21T00:00:00.000Z',
        now,
      ),
    ).toEqual({
      from: '2026-12-20T00:00:00.000Z',
      to: '2026-12-21T00:00:00.000Z',
    });
    // Reversed custom range falls back to safe 24h window.
    expect(
      resolveDateRangeBounds(
        'custom',
        '2026-12-22T00:00:00.000Z',
        '2026-12-21T00:00:00.000Z',
        now,
      ),
    ).toEqual({
      from: '2026-12-21T12:00:00.000Z',
    });
  });

  it('deduplicates, sorts descending, and caps live activity events', () => {
    const merged = mergeActivityEvents(
      [
        { id: 'trace:1', timestamp: '2026-12-22T10:00:00.000Z', label: 'old' },
        { id: 'trace:2', timestamp: '2026-12-22T10:05:00.000Z', label: 'mid' },
      ],
      [
        { id: 'trace:1', timestamp: '2026-12-22T10:10:00.000Z', label: 'updated' },
        { id: 'trace:3', timestamp: '2026-12-22T10:02:00.000Z', label: 'other' },
      ],
      2,
    );
    expect(merged).toEqual([
      { id: 'trace:1', timestamp: '2026-12-22T10:10:00.000Z', label: 'updated' },
      { id: 'trace:2', timestamp: '2026-12-22T10:05:00.000Z', label: 'mid' },
    ]);
  });

  it('maps environment keys to display labels with fallback', () => {
    expect(formatEnvLabel('production')).toBe('Production');
    expect(formatEnvLabel('staging')).toBe('Staging');
    expect(formatEnvLabel('development')).toBe('Development');
    expect(formatEnvLabel('all')).toBe('All environments');
    expect(formatEnvLabel('preview')).toBe('All environments');
  });

  it('joins truthy class names and skips falsy values', () => {
    expect(cn('base', false, null, undefined, '', 'active')).toBe('base active');
  });
});
