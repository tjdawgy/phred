// Formats from the owner's real data (second round, Dec 2026).
import { describe, expect, it } from 'vitest';
import { extractText, parseDailyHealthData, parseSleepHrv, parseStrengthLaps, readHrvStatus } from '../coros/parsers';
import { isLowHrv, isNotWorn } from '../util/display';
import type { SleepNight } from '../db';
import { DAILY_HEALTH, STRENGTH_LAPS } from './fixtures';

const asToolResult = (text: string) => ({ content: [{ type: 'text', text: JSON.stringify(text) }] });

describe('queryDailyHealthData', () => {
  const { records, warnings } = parseDailyHealthData(extractText(asToolResult(DAILY_HEALTH)));

  it('reads "--- yyyyMMdd ---" blocks with no warnings', () => {
    expect(warnings).toEqual([]);
    expect(records.map((r) => r.date)).toEqual(['2026-12-14', '2026-12-12']);
  });

  it('reads steps, calories, exercise, stress and sleep HR', () => {
    expect(records[0]).toMatchObject({
      steps: 14591,
      calories: 1357,
      exerciseMin: 147,
      stressAvg: 47,
      sleepHrAvg: 72,
      sleepHrMin: 64,
      sleepHrMax: 85,
    });
    expect(records[0].fields['Sleep HR']).toBe('Avg 72 bpm | Min 64 bpm | Max 85 bpm');
    expect(records[0].fields['Total']).toBe('6h 52min'); // kept as text only, not used for asleep time
  });

  it('leaves sleep HR empty when there is no sleep summary', () => {
    expect(records[1]).toMatchObject({ steps: 2132, calories: 304, exerciseMin: 0, stressAvg: 39, sleepHrAvg: null, sleepHrMin: null, sleepHrMax: null });
  });

  it('ignores the header line (Resting HR / HRV Baseline)', () => {
    expect(Object.keys(records[0].fields)).not.toContain('Resting HR');
  });

  it('reads all duration shapes', () => {
    const r = parseDailyHealthData('--- 20261201 ---\nExercise: 1h 0min\n--- 20261202 ---\nExercise: 58 min');
    expect(r.records.map((x) => x.exerciseMin)).toEqual([60, 58]);
  });

  it('warns about unreadable values instead of guessing', () => {
    const r = parseDailyHealthData('--- 20261201 ---\nSteps: lots | Calories: 300 kcal');
    expect(r.records[0]).toMatchObject({ steps: null, calories: 300 });
    expect(r.warnings).toEqual([{ date: '2026-12-01', reason: 'Couldn\'t read "Steps"', raw: 'Steps: lots' }]);
  });
});

describe('HRV statuses', () => {
  it('accepts "Low"', () => {
    const r = parseSleepHrv('2026-12-15:\n  HRV Avg: 29 ms — Low');
    expect(r.warnings).toEqual([]);
    expect(r.records[0]).toMatchObject({ hrvAvg: 29, hrvStatus: 'Low' });
  });
  it('maps the known statuses and keeps others as-is', () => {
    expect(['Above normal', 'Normal', 'Below normal', 'Low', 'Balanced'].map(readHrvStatus)).toEqual(['Above', 'Normal', 'Below', 'Low', 'Balanced']);
  });
  it('shows Low and Below in red', () => {
    expect([isLowHrv('Low'), isLowHrv('Below'), isLowHrv('Normal'), isLowHrv('Balanced')]).toEqual([true, true, false, false]);
  });
});

describe('not worn', () => {
  const sleep = { date: '2026-12-15', sleepScore: 75, asleepMin: 400 } as SleepNight;
  it('is fewer than 1,000 steps and no sleep record', () => {
    expect(isNotWorn({ steps: 120 }, undefined)).toBe(true);
    expect(isNotWorn({ steps: 999 }, { ...sleep, noData: true, sleepScore: null, asleepMin: null })).toBe(true);
    expect(isNotWorn({ steps: 120 }, sleep)).toBe(false); // slept with it on
    expect(isNotWorn({ steps: 1000 }, undefined)).toBe(false);
    expect(isNotWorn({ steps: null }, undefined)).toBe(false); // unknown steps
    expect(isNotWorn(undefined, undefined)).toBe(false);
  });
});

describe('strength lap data', () => {
  const { summary, warnings } = parseStrengthLaps(JSON.stringify(STRENGTH_LAPS));

  it('lists work sets (reps > 0) and skips rest and summary laps', () => {
    expect(warnings).toEqual([]);
    expect(summary!.sets).toEqual([
      { exercise: 'Legs/Hips', reps: 13, seconds: 63, avgHr: 106, maxHr: 118 },
      { exercise: 'Legs/Hips', reps: 12, seconds: 58, avgHr: 112, maxHr: 125, weight: 20 },
      { exercise: 'Legs/Hips', reps: 10, seconds: 50, avgHr: 115, maxHr: 129 },
    ]);
  });

  it('uses the summary lap totals, the Rest lap, and body-part labels', () => {
    expect(summary).toMatchObject({ totalSets: 3, totalReps: 35, totalRestSec: 175, bodyParts: ['Legs/Hips'] });
  });

  it('works when the JSON is a string inside "text"', () => {
    const fromTool = parseStrengthLaps(extractText(asToolResult(JSON.stringify(STRENGTH_LAPS))));
    expect(fromTool.summary?.totalReps).toBe(35);
  });

  it('counts from the sets when there is no summary or Rest lap', () => {
    const laps = STRENGTH_LAPS.lapGroups[0].laps.slice(0, 5);
    const r = parseStrengthLaps(JSON.stringify({ lapGroups: [{ laps }] }));
    expect(r.summary).toMatchObject({ totalSets: 3, totalReps: 35, totalRestSec: 175 }); // 90 + 85 between sets
  });

  it('never uses lap calories', () => {
    expect(JSON.stringify(summary)).not.toMatch(/calor/i);
  });

  it('warns (and keeps the raw text) when the shape is unexpected', () => {
    const r = parseStrengthLaps('Sorry, COROS API is temporarily unavailable.');
    expect(r.summary).toBeNull();
    expect(r.warnings[0].raw).toContain('temporarily unavailable');
  });
});
