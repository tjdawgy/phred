import { describe, expect, it } from 'vitest';
import type { HealthSample } from '../db';
import { latestSleepNight, summarizeByType } from '../summary';

let id = 0;
function s(type: string, start: string, end: string | null, value: number | string | null, source = 'Watch'): HealthSample {
  return { id: ++id, type, start, end, value, unit: '', source, extra: [], importId: 1, dedupeKey: String(id) };
}

describe('summarizeByType', () => {
  it('counts, finds the range, sources and first 3 rows', () => {
    const rows = [
      s('rhr', '2026-12-14T07:00:00-07:00', null, 50, 'Watch'),
      s('rhr', '2026-12-12T07:00:00-07:00', null, 51, 'Phone'),
      s('rhr', '2026-12-15T07:00:00-07:00', null, 52, 'Watch'),
      s('rhr', '2026-12-13T07:00:00-07:00', null, 53, 'Watch'),
      s('hrv', '2026-12-15T07:00:00-07:00', '2026-12-15T07:01:00-07:00', 40),
    ];
    const [hrv, rhr] = summarizeByType(rows);
    expect(hrv.type).toBe('hrv');
    expect(rhr.count).toBe(4);
    expect(rhr.earliestStart).toBe('2026-12-12T07:00:00-07:00');
    expect(rhr.latestEnd).toBe('2026-12-15T07:00:00-07:00');
    expect(rhr.sources).toEqual(['Watch', 'Phone']);
    expect(rhr.firstRows.map((r) => r.value)).toEqual([50, 51, 52]);
  });

  it('lists "unknown" among the sources', () => {
    const [w] = summarizeByType([
      s('weight', '2026-12-14T07:00:00-07:00', null, 180, 'Scale'),
      s('weight', '2026-12-15T07:00:00-07:00', null, 181, 'unknown'),
    ]);
    expect(w.sources).toEqual(['Scale', 'unknown']);
  });
});

describe('latestSleepNight', () => {
  // Uses explicit UTC offsets matching TZ=America/Denver (set in vite.config.ts).
  it('sums minutes per stage for the most recent night only', () => {
    const rows = [
      // previous night: ends the morning of Dec 14, should be excluded
      s('sleep', '2026-12-13T23:00:00-07:00', '2026-12-14T06:00:00-07:00', 'Core'),
      // nap ending before noon on Dec 14 is excluded; ending after noon is included
      s('sleep', '2026-12-14T11:00:00-07:00', '2026-12-14T11:30:00-07:00', 'Core'),
      s('sleep', '2026-12-14T13:00:00-07:00', '2026-12-14T13:20:00-07:00', 'Core'),
      s('sleep', '2026-12-14T22:30:00-07:00', '2026-12-15T06:30:00-07:00', 'In Bed'),
      s('sleep', '2026-12-14T23:00:00-07:00', '2026-12-15T01:00:00-07:00', 'Core'),
      s('sleep', '2026-12-15T01:00:00-07:00', '2026-12-15T02:30:00-07:00', 'Deep'),
      s('sleep', '2026-12-15T02:30:00-07:00', '2026-12-15T02:40:00-07:00', 'Awake'),
      s('sleep', '2026-12-15T02:40:00-07:00', '2026-12-15T03:40:00-07:00', 'REM'),
      s('weight', '2026-12-15T07:00:00-07:00', null, 180),
    ];
    const night = latestSleepNight(rows)!;
    expect(night.morning).toBe('2026-12-15');
    expect(night.sampleCount).toBe(6);
    expect(Object.fromEntries(night.stages.map((x) => [x.stage, x.minutes]))).toEqual({
      'In Bed': 480,
      Core: 140,
      Deep: 90,
      REM: 60,
      Awake: 10,
    });
  });

  it('returns null with no sleep', () => {
    expect(latestSleepNight([s('rhr', '2026-12-15', null, 1)])).toBeNull();
  });
});
