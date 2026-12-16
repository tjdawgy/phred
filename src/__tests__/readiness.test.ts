import { describe, expect, it } from 'vitest';
import type { DailyMetrics, SleepNight } from '../db';
import {
  computeReadiness,
  hrvScore,
  labelFor,
  median,
  readinessInputs,
  rhrScore,
  sleepScore,
  usualRhr,
  type DayData,
} from '../readiness';

const daily = (date: string, f: Partial<DailyMetrics>): DailyMetrics => ({ date, source: 'COROS', updatedAt: '', ...f });
const sleep = (date: string, asleepMin: number): SleepNight =>
  ({ date, sleepScore: 80, asleepMin, source: 'COROS', rawId: 1, updatedAt: '' }) as SleepNight;
const dateN = (n: number) => `2026-11-${String(30 - n).padStart(2, '0')}`;

describe('readiness v1 examples', () => {
  it('HRV 27 / baseline 38 / 33–43, RHR 69 vs 60, 461 min → about 34, Take it easy', () => {
    const r = computeReadiness({ hrv: { avg: 27, baseline: 38, low: 33, high: 43 }, rhr: { today: 69, usual: 60 }, asleepMin: 461 }, 450);
    expect(r.enough).toBe(true);
    if (!r.enough) return;
    expect(r.score).toBe(34);
    expect(r.label).toBe('Take it easy');
    expect(r.status).toBe('low');
    expect(r.reasons.map((x) => x.text)).toEqual([
      'HRV below your normal range',
      'Resting HR 9 bpm above usual',
      'Sleep on target (7h 41m)',
    ]);
  });

  it('HRV 43 / baseline 38 / 33–43, RHR 58 vs 59, 452 min → about 97, Ready', () => {
    const r = computeReadiness({ hrv: { avg: 43, baseline: 38, low: 33, high: 43 }, rhr: { today: 58, usual: 59 }, asleepMin: 452 }, 450);
    expect(r.enough && r.score).toBe(97);
    expect(r.enough && r.label).toBe('Ready');
    expect(r.reasons.map((x) => x.text)).toContain('Resting HR 1 bpm below usual');
  });
});

describe('components', () => {
  it('clamps each to 0–100', () => {
    expect(hrvScore({ avg: 38, baseline: 38, low: 33, high: 43 })).toBe(70);
    expect(hrvScore({ avg: 10, baseline: 38, low: 33, high: 43 })).toBe(0);
    expect(hrvScore({ avg: 80, baseline: 38, low: 33, high: 43 })).toBe(100);
    expect(hrvScore({ avg: 40, baseline: 38, low: 40, high: 40 })).toBeNull(); // no range
    expect(rhrScore({ today: 60, usual: 60 })).toBe(85);
    expect(rhrScore({ today: 80, usual: 60 })).toBe(0);
    expect(rhrScore({ today: 50, usual: 60 })).toBe(100);
    expect(sleepScore(225, 450)).toBe(50);
    expect(sleepScore(600, 450)).toBe(100);
    expect(sleepScore(240, 480)).toBe(50);
  });

  it('labels: ≥70 Ready, 50–69 Moderate, <50 Take it easy', () => {
    expect(labelFor(70)).toEqual({ label: 'Ready', status: 'good' });
    expect(labelFor(69)).toEqual({ label: 'Moderate', status: 'moderate' });
    expect(labelFor(50).label).toBe('Moderate');
    expect(labelFor(49)).toEqual({ label: 'Take it easy', status: 'low' });
  });
});

describe('sleep target comes from Goals', () => {
  const base = { hrv: { avg: 38, baseline: 38, low: 33, high: 43 }, rhr: { today: 60, usual: 60 } };
  it('the same night scores differently against a different sleep goal', () => {
    // 450 min vs a 450 goal → sleep 100: 0.4·70 + 0.35·85 + 0.25·100 = 82.75 → 83
    const a = computeReadiness({ ...base, asleepMin: 450 }, 450);
    expect(a.enough && a.score).toBe(83);
    expect(a.components.sleep).toBe(100);
    expect(a.reasons.map((x) => x.text)).toContain('Sleep on target (7h 30m)');
    // vs an 8 h goal → 93.75: 28 + 29.75 + 23.4375 = 81.19 → 81, "a little short"
    const b = computeReadiness({ ...base, asleepMin: 450 }, 480);
    expect(b.components.sleep).toBeCloseTo(93.75);
    expect(b.enough && b.score).toBe(81);
    expect(b.reasons.map((x) => x.text)).toContain('Sleep a little short (7h 30m)');
  });
});

describe('missing components', () => {
  it('one missing → the others are re-weighted', () => {
    // HRV missing: (0.35·85 + 0.25·100) / 0.60 = 91.25 → 91
    const r = computeReadiness({ hrv: null, rhr: { today: 60, usual: 60 }, asleepMin: 450 }, 450);
    expect(r.enough && r.score).toBe(91);
    expect(r.reasons.map((x) => x.text)).toContain('No HRV reading for last night');
  });

  it('two or more missing → not enough data', () => {
    expect(computeReadiness({ hrv: null, rhr: null, asleepMin: 450 }, 450).enough).toBe(false);
    expect(computeReadiness({ hrv: null, rhr: null, asleepMin: null }, 450).enough).toBe(false);
  });

  it('at most 3 reasons', () => {
    const r = computeReadiness({ hrv: null, rhr: null, asleepMin: null }, 450);
    expect(r.reasons).toHaveLength(3);
  });
});

describe('usual resting HR', () => {
  it('median of an even and odd list', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('skips not-worn days and days without a reading; uses the last 30 worn days', () => {
    const history: DayData[] = [];
    for (let i = 0; i < 40; i++) history.push({ date: `d${i}`, daily: daily(`d${i}`, { rhr: i < 30 ? 60 : 90, steps: 8000 }) });
    // Not worn (low steps, no sleep), with a wild RHR that must be ignored.
    history.splice(2, 0, { date: 'nw', daily: daily('nw', { rhr: 120, steps: 300 }) });
    history.splice(3, 0, { date: 'none', daily: daily('none', { rhr: null, steps: 9000 }) });
    expect(usualRhr(history)).toBe(60);
  });

  it('needs at least 3 worn days', () => {
    const two: DayData[] = [0, 1].map((i) => ({ date: `d${i}`, daily: daily(`d${i}`, { rhr: 60, steps: 5000 }) }));
    expect(usualRhr(two)).toBeNull();
  });
});

describe('inputs from stored data', () => {
  it("uses today's HRV range, RHR vs usual, and asleep minutes", () => {
    const today: DayData = {
      date: dateN(0),
      daily: daily(dateN(0), { hrvAvg: 27, hrvBaseline: 38, hrvLow: 33, hrvHigh: 43, rhr: 69, steps: 200 }),
      sleep: sleep(dateN(0), 461),
    };
    const history = [1, 2, 3, 4, 5].map((n) => ({ date: dateN(n), daily: daily(dateN(n), { rhr: 60, steps: 9000 }) }));
    const inputs = readinessInputs(today, history);
    expect(inputs).toEqual({ hrv: { avg: 27, baseline: 38, low: 33, high: 43 }, rhr: { today: 69, usual: 60 }, asleepMin: 461 });
    const r = computeReadiness(inputs, 450);
    expect(r.enough && r.score).toBe(34);
  });

  it('a "no data" night or score 0 counts as no sleep', () => {
    const noData = { ...sleep(dateN(0), 0), noData: true };
    expect(readinessInputs({ date: dateN(0), sleep: noData }, []).asleepMin).toBeNull();
    const zero = { ...sleep(dateN(0), 400), sleepScore: 0 };
    expect(readinessInputs({ date: dateN(0), sleep: zero }, []).asleepMin).toBeNull();
  });
});
