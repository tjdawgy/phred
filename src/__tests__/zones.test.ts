import { describe, expect, it } from 'vitest';
import type { Workout } from '../db';
import { hrSeconds, MAX_SAMPLE_GAP_SEC } from '../training/fitSeries';
import { parseMaxHr, timeInZones, weeklyZone2, zoneBounds, zoneRangeText } from '../training/zones';

const rec = (ts: number, hr: number | null) => ({ ts, hr, distanceM: null, speedMs: null, altitudeM: null });

describe('seconds at each heart rate (FIT)', () => {
  it('counts the time to the next sample, capped for gaps; the last sample counts 1 s', () => {
    expect(hrSeconds([rec(0, 120), rec(1, 120), rec(3, 121), rec(100, 130), rec(101, null), rec(102, 140)])).toEqual({
      120: 3, // 1 s + 2 s
      121: MAX_SAMPLE_GAP_SEC, // 97 s gap → paused
      130: 1,
      140: 1,
    });
  });
  it('sorts samples and skips missing heart rate', () => {
    expect(hrSeconds([rec(2, 100), rec(0, 99.6), rec(1, null)])).toEqual({ 100: 2 }); // the second without HR counts nothing
  });
});

describe('zones from max HR (standard 5: 50–60–70–80–90%)', () => {
  it('rounds the bounds to whole bpm', () => {
    expect(zoneBounds(185)).toEqual([
      { zone: 1, low: 93, high: 111 },
      { zone: 2, low: 111, high: 130 },
      { zone: 3, low: 130, high: 148 },
      { zone: 4, low: 148, high: 167 },
      { zone: 5, low: 167, high: null },
    ]);
    expect(zoneBounds(185).map(zoneRangeText)).toEqual(['93–110 bpm', '111–129 bpm', '130–147 bpm', '148–166 bpm', '≥ 167 bpm']);
  });

  it('time in zones, with below zone 1 apart', () => {
    expect(timeInZones({ 80: 60, 93: 10, 110: 5, 111: 100, 129: 20, 130: 1, 200: 4 }, 185)).toEqual({
      below: 60,
      zones: [15, 120, 1, 0, 4],
      total: 200,
    });
  });

  it('reads a typed max HR', () => {
    expect(parseMaxHr(' 185 ')).toEqual({ value: 185 });
    expect(parseMaxHr('99')).toHaveProperty('error');
    expect(parseMaxHr('231')).toHaveProperty('error');
    expect(parseMaxHr('18.5')).toHaveProperty('error');
  });
});

describe('weekly Zone 2', () => {
  const w = (date: string, hist: Record<number, number> | null, isStrength = false) =>
    ({ labelId: date + String(isStrength), date, startTs: null, isStrength, fit: hist ? { hrSeconds: hist } : null }) as unknown as Workout;

  it('sums zone 2 minutes per Monday week from loaded FIT files, leaving strength out', () => {
    const weeks = weeklyZone2(
      [
        w('2026-12-14', { 120: 1200, 150: 600 }), // Mon: 20 min zone 2 (max 185)
        w('2026-12-16', { 115: 600 }), // 10 min
        w('2026-12-17', null), // FIT not loaded
        w('2026-12-15', { 120: 6000 }, true), // strength: not counted
        w('2026-12-08', { 125: 900 }), // last week
      ],
      '2026-12-18',
      185,
      3,
    );
    expect(weeks).toEqual([
      { weekStart: '2026-11-30', minutes: null, workouts: 0, withHr: 0, manualMin: 0 },
      { weekStart: '2026-12-07', minutes: 15, workouts: 1, withHr: 1, manualMin: 0 },
      { weekStart: '2026-12-14', minutes: 30, workouts: 3, withHr: 2, manualMin: 0 },
    ]);
  });
});
