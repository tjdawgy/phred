import { describe, expect, it } from 'vitest';
import type { DailyMetrics } from '../db';
import type { DayData } from '../readiness';
import { parseHash, hrefFor } from '../router';
import { clockTime, greeting, series, whenLabel } from '../today/model';
import { sparkGeometry } from '../ui/sparkline';
import { cssRootBlock, cssVariables } from '../theme';

const daily = (date: string, f: Partial<DailyMetrics>): DailyMetrics => ({ date, source: 'COROS', updatedAt: '', ...f });

describe('series for sparklines', () => {
  it('oldest → newest, gaps for missing and not-worn days', () => {
    const days: DayData[] = [
      { date: 'd0', daily: daily('d0', { rhr: 60, steps: 5000 }) }, // today
      { date: 'd1', daily: daily('d1', { rhr: 90, steps: 200 }) }, // not worn
      { date: 'd2' }, // nothing stored
      { date: 'd3', daily: daily('d3', { rhr: 58 }) },
    ];
    expect(series(days, 4, (d) => d.daily?.rhr)).toEqual([58, null, null, 60]);
    expect(series(days, 2, (d) => d.daily?.rhr)).toEqual([null, 60]);
  });
});

describe('sparkline geometry', () => {
  it('splits paths at gaps, draws lone points as dots, highlights the last value', () => {
    const g = sparkGeometry([1, 2, null, 3, null, 2, 4], 100, 20, 0);
    expect(g.paths).toHaveLength(2);
    expect(g.dots).toEqual([{ x: 50, y: 6.7 }]);
    expect(g.last).toEqual({ x: 100, y: 0 });
  });

  it('last highlighted point is the last existing value; empty → nothing', () => {
    expect(sparkGeometry([5, 6, null], 100, 20, 0).last).toEqual({ x: 50, y: 0 });
    expect(sparkGeometry([null, null], 100, 20)).toEqual({ paths: [], dots: [], last: null });
  });

  it('flat values sit in the middle', () => {
    expect(sparkGeometry([3, 3], 100, 20, 0).paths[0]).toBe('M0 10 L100 10');
  });
});

describe('labels', () => {
  const now = new Date(2026, 11, 16, 9, 0);
  it('greeting by time of day', () => {
    expect(greeting(new Date(2026, 11, 16, 7))).toBe('Good morning');
    expect(greeting(new Date(2026, 11, 16, 13))).toBe('Good afternoon');
    expect(greeting(new Date(2026, 11, 16, 19))).toBe('Good evening');
  });

  it('workout "when"', () => {
    const ts = (d: Date) => Math.floor(d.getTime() / 1000);
    expect(whenLabel({ startTs: ts(new Date(2026, 11, 15, 6, 10)), date: '2026-12-15' }, now)).toBe('Yesterday, 6:10 AM');
    expect(whenLabel({ startTs: ts(new Date(2026, 11, 16, 5, 30)), date: '2026-12-16' }, now)).toBe('Today, 5:30 AM');
    expect(whenLabel({ startTs: ts(new Date(2026, 11, 14, 17, 5)), date: '2026-12-14' }, now)).toBe('Mon, Dec 14, 5:05 PM');
    expect(whenLabel({ startTs: null, date: '2026-12-15' }, now)).toBe('Yesterday');
  });

  it('clock time from a local or ISO time', () => {
    expect(clockTime('2026-12-15T22:42')).toBe('10:42 PM');
    expect(clockTime('2026-12-16T06:05:00-07:00')).toBe('6:05 AM');
    expect(clockTime('2026-12-16T00:15')).toBe('12:15 AM');
    expect(clockTime(null)).toBeNull();
  });
});

describe('routing', () => {
  it('parses and builds hashes (old routes map to their tab)', () => {
    expect(parseHash('')).toEqual({ tab: 'today' });
    expect(parseHash('#/')).toEqual({ tab: 'today' });
    expect(parseHash('#/settings')).toEqual({ tab: 'today', page: { name: 'settings' } });
    expect(parseHash('#/workout/476123456789012345')).toEqual({ tab: 'training', page: { name: 'workout', id: '476123456789012345' } });
    expect(parseHash('#/nope')).toEqual({ tab: 'today' });
    expect(hrefFor({ tab: 'training', page: { name: 'workout', id: '42' } })).toBe('#/training/workout/42');
  });
});

describe('theme', () => {
  it('exposes tokens as CSS variables', () => {
    const v = cssVariables();
    expect(v['--c-bg']).toBe('#0B0F14');
    expect(v['--c-on-accent']).toMatch(/^#/);
    expect(v['--space-4']).toBe('16px');
    expect(v['--fs-hero']).toBe('56px');
    expect(cssRootBlock()).toMatch(/^:root\{--c-bg:#0B0F14;/);
  });
});
