import { describe, expect, it } from 'vitest';
import {
  cn,
  formatBytes,
  formatDateShort,
  formatDuration,
  formatEnvLabel,
  formatRelativeTime,
  formatTimestamp,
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

  it('formats relative time deterministically against reference timestamp', () => {
    expect(formatRelativeTime(null)).toBe('Never used');
    expect(formatRelativeTime('2026-12-22T12:50:00.000Z')).toBe('5m ago');
    expect(formatRelativeTime('2026-12-22T10:55:00.000Z')).toBe('2h ago');
    expect(formatRelativeTime('2026-12-19T12:55:00.000Z')).toBe('3d ago');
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
