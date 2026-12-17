// Formats after COROS's Dec 17 2026 tool change (the owner's "Latest raw COROS replies").
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { HealthDB } from '../db';
import { parseDailyHealthData, parseRestingHr, parseTrainingLoad } from '../coros/parsers';
import { applyResponse } from '../coros/sync';
import { loadSeries, recoveryText } from '../training/training';

const DAILY_DEC17 = `Daily Health Data — Last 7 days | Resting HR (current): 63 bpm | HRV Baseline: 42 ms
Note: sleep entries are dated by their wake-up day.

--- 20261217 ---
Steps: 62 | Calories: 9 kcal | Exercise: 0 min
Average Stress: 33
Relaxed: No data
Low: No data
Medium: No data
High: No data
Heart Rate: Avg 73 bpm | Min 35 bpm | Max 80 bpm
Test RHR: 69 bpm
Sleep Summary:
  Total: 8h 13min | Deep: 1h 48min | Light: 4h 18min | REM: 1h 51min | Awake: 16 min
  Sleep HR: Avg 72 bpm | Min 35 bpm | Max 84 bpm

--- 20261216 ---
Steps: 8,087 | Calories: 854 kcal | Exercise: 34 min
Average Stress: 47
Relaxed: No data
Low: No data
Medium: No data
High: No data
Heart Rate: Avg 81 bpm | Min 39 bpm | Max 172 bpm
Test RHR: 71 bpm
Sleep Summary:
  Total: 6h 56min | Deep: 1h 18min | Light: 4h 3min | REM: 1h 13min | Awake: 22 min
  Sleep HR: Avg 77 bpm | Min 66 bpm | Max 95 bpm

--- 20261215 ---
Steps: 2,365 | Calories: 361 kcal | Exercise: 0 min
Average Stress: 44
Heart Rate: Avg 78 bpm | Min 40 bpm | Max 104 bpm
Test RHR: 69 bpm

--- 20261214 ---
Steps: 14,591 | Calories: 1,357 kcal | Exercise: 2h 27min
Average Stress: 47
Heart Rate: Avg 83 bpm | Min 47 bpm | Max 140 bpm
Test RHR: 66 bpm

--- 20261213 ---
Steps: 2,414 | Calories: 351 kcal | Exercise: 0 min
Average Stress: 37
Heart Rate: Avg 74 bpm | Min 37 bpm | Max 107 bpm
Test RHR: 67 bpm

--- 20261212 ---
Steps: 2,132 | Calories: 304 kcal | Exercise: 0 min
Average Stress: 39
Relaxed: No data
Low: No data
Medium: No data
High: No data
Heart Rate: Avg 74 bpm | Min 35 bpm | Max 100 bpm
Test RHR: No data

--- 20261211 ---
Steps: 11,770 | Calories: 1,131 kcal | Exercise: 52 min
Average Stress: 49
Heart Rate: Avg 83 bpm | Min 36 bpm | Max 149 bpm
Test RHR: 59 bpm`;

/** The old tool's reply for the same days (Dec 16 2026). */
const OLD_RHR = `Resting Heart Rate — Last 7 days
========================

2026-12-16: 71 bpm
2026-12-15: 69 bpm
2026-12-14: 66 bpm
2026-12-13: 67 bpm
2026-12-12: No data
2026-12-11: 59 bpm
2026-12-10: 58 bpm`;

const LOAD = `Training Load Assessment
========================

2026-12-17
Comment: Optimized
Short-Term Load: 37
Long-Term Load: 36
Load Ratio: 1.02

2026-12-16
Comment: Optimized
Short-Term Load: 43
Long-Term Load: 37
Load Ratio: 1.16

2026-12-15
Comment: Maintaining
Short-Term Load: 33
Long-Term Load: 35
Load Ratio: 0.94

2026-12-13
Comment: Maintaining
Short-Term Load: 28
Long-Term Load: 35
Load Ratio: 0.80`;

describe('queryDailyHealthData (Dec 17 2026 format)', () => {
  const { records, warnings } = parseDailyHealthData(DAILY_DEC17);
  const by = Object.fromEntries(records.map((r) => [r.date, r]));

  it('reads every day without warnings (Relaxed/Low/… "No data", Sleep Summary lines)', () => {
    expect(warnings).toEqual([]);
    expect(records).toHaveLength(7);
  });

  it('reads "Average Stress" as the day\'s stress', () => {
    expect(records.map((r) => r.stressAvg)).toEqual([33, 47, 44, 47, 37, 39, 49]);
  });

  it('reads resting HR from "Test RHR" ("No data" → null)', () => {
    expect(records.map((r) => r.rhr)).toEqual([69, 71, 69, 66, 67, null, 59]);
  });

  it('gives the same resting HR as the old queryRestingHeartRate for every shared day', () => {
    for (const old of parseRestingHr(OLD_RHR).records) {
      if (by[old.date]) expect(by[old.date].rhr).toBe(old.rhr);
    }
  });

  it('reads the day\'s heart rate and the sleep HR separately', () => {
    expect(by['2026-12-16']).toMatchObject({ hrAvg: 81, hrMin: 39, hrMax: 172, sleepHrAvg: 77, sleepHrMin: 66, sleepHrMax: 95, steps: 8087, exerciseMin: 34 });
  });

  it('leaves resting HR out when the day has no such line (never clears a stored value)', () => {
    const r = parseDailyHealthData('--- 20261201 ---\nSteps: 100 | Calories: 3 kcal | Exercise: 0 min\nStress: Avg 40');
    expect(r.records[0]).not.toHaveProperty('rhr');
    expect(r.records[0].stressAvg).toBe(40); // the older format still works
  });

  it('warns about an unreadable resting HR', () => {
    const r = parseDailyHealthData('--- 20261201 ---\nTest RHR: sixty');
    expect(r.records[0].rhr).toBeNull();
    expect(r.warnings).toEqual([{ date: '2026-12-01', reason: 'Couldn\'t read "Test RHR"', raw: 'Test RHR: sixty' }]);
  });
});

describe('queryEvoLab trainingLoad', () => {
  it('reads each date', () => {
    const { records, warnings } = parseTrainingLoad(LOAD);
    expect(warnings).toEqual([]);
    expect(records.map(({ fields: _f, ...r }) => r)).toEqual([
      { date: '2026-12-17', loadComment: 'Optimized', loadShort: 37, loadLong: 36, loadRatio: 1.02 },
      { date: '2026-12-16', loadComment: 'Optimized', loadShort: 43, loadLong: 37, loadRatio: 1.16 },
      { date: '2026-12-15', loadComment: 'Maintaining', loadShort: 33, loadLong: 35, loadRatio: 0.94 },
      { date: '2026-12-13', loadComment: 'Maintaining', loadShort: 28, loadLong: 35, loadRatio: 0.8 },
    ]);
  });

  it('flags unreadable values and lines, never guesses', () => {
    const r = parseTrainingLoad('2026-12-17\nShort-Term Load: high\nsomething odd');
    expect(r.records[0].loadShort).toBeNull();
    expect(r.warnings.map((w) => w.reason)).toEqual(["Couldn't read a training-load line", 'Couldn\'t read "Short-Term Load"']);
  });
});

describe('saving the new formats', () => {
  it('stores resting HR, stress and training load per date', async () => {
    const db = new HealthDB(`dec17-${Math.random()}`);
    const today = new Date(2026, 11, 17, 9, 0);
    await db.dailyMetrics.put({ date: '2026-12-01', rhr: 60, source: 'COROS', updatedAt: '' });
    await applyResponse(db, 'queryDailyHealthData', { days: 7 }, DAILY_DEC17, 1, today);
    await applyResponse(db, 'queryDailyHealthData', { days: 7 }, '--- 20261201 ---\nSteps: 100', 2, today);
    await applyResponse(db, 'queryEvoLab', { section: 'trainingLoad', days: 7 }, LOAD, 3, today);
    await applyResponse(db, 'queryEvoLab', { section: 'recovery' }, 'Recovery: 97%', 4, today); // snapshot only
    expect(await db.dailyMetrics.get('2026-12-17')).toMatchObject({ rhr: 69, stressAvg: 33, loadShort: 37, loadLong: 36, loadRatio: 1.02, loadComment: 'Optimized' });
    expect((await db.dailyMetrics.get('2026-12-12'))?.rhr).toBeNull();
    expect((await db.dailyMetrics.get('2026-12-01'))?.rhr).toBe(60);
    expect(await db.recoverySnapshots.count()).toBe(0);
    db.close();
  });
});

describe('Training load card', () => {
  it('lists the last days oldest first with gaps, and the latest day with a load', () => {
    const rows = parseTrainingLoad(LOAD).records.map(({ fields: _f, ...r }) => r);
    const { days, latest } = loadSeries(rows, '2026-12-18', 4);
    expect(days.map((d) => [d.date, d.short])).toEqual([
      ['2026-12-15', 33],
      ['2026-12-16', 43],
      ['2026-12-17', 37],
      ['2026-12-18', null],
    ]);
    expect(latest).toEqual({ date: '2026-12-17', comment: 'Optimized', short: 37, long: 36, ratio: 1.02 });
    expect(loadSeries([], '2026-12-18').latest).toBeNull();
  });

  it('words the recovery snapshot', () => {
    expect(recoveryText({ Recovery: '97%', Level: 'Fresh', 'Estimated Full Recovery': '8h' })).toBe('Recovery 97% · Fresh · full in 8h');
    expect(recoveryText({})).toBeNull();
    expect(recoveryText(null)).toBeNull();
  });
});
