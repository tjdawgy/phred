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

describe('strength lap data (the real Dec 14 workout)', () => {
  const { summary, warnings } = parseStrengthLaps(JSON.stringify(STRENGTH_LAPS));

  it('matches COROS: 14 sets in 5 exercise groups, no warnings', () => {
    expect(warnings).toEqual([]);
    expect(summary!.sets).toHaveLength(14); // the summary's "Sets: 14"
    expect(summary!.totalSets).toBe(14);
    expect(summary!.groups!.map((g) => [g.exercise, g.sets, g.reps])).toEqual([
      ['Legs/Hips', 4, 17],
      ['Core', 1, 4],
      ['Legs/Hips', 1, 0],
      ['Core', 2, 0],
      ['Legs/Hips', 6, 21],
    ]);
    expect(summary!.totalReps).toBe(42);
  });

  it('a work set is a lap with calories, even when the watch counted 0 reps', () => {
    const first = summary!.sets.filter((s) => s.group === 1);
    expect(first.map((s) => [s.reps, s.seconds, s.restAfterSec])).toEqual([
      [7, 28.93, 72.99],
      [6, 29.77, 133.77],
      [0, 37.55, 115.2],
      [4, 72.02, 5.53],
    ]);
    expect(first[0]).toMatchObject({ exercise: 'Legs/Hips', avgHr: 98, maxHr: 100 });
    expect(first[0]).not.toHaveProperty('weight'); // weight 0 = not entered
  });

  it("each group's rest = its Rest lap = the sum of its rest laps", () => {
    for (const [i, g] of summary!.groups!.entries()) {
      const rests = summary!.sets.filter((s) => s.group === i + 1).reduce((a, s) => a + (s.restAfterSec ?? 0), 0);
      expect(g.restSec).toBeCloseTo(rests, 2);
    }
    expect(summary!.totalRestSec).toBeCloseTo(327.49 + 7.54 + 35.31 + 234.18 + 1645.11, 2);
  });

  it('lap calories (1/1000 kcal) add up to the workout calories, which confirms the work/rest split', () => {
    const laps = STRENGTH_LAPS.lapGroups[0].laps;
    const groupKcal = laps.filter((l) => (l.sets as number) > 0 && l.exerciseNameKey !== 'Rest').reduce((a, l) => a + (l.calories as number), 0) / 1000;
    expect(Math.round(groupKcal)).toBe(202); // "Calories: 202 kcal"
    expect(JSON.stringify(summary)).not.toMatch(/calor/i); // not stored
  });

  it('works when the JSON is a string inside "text"', () => {
    const fromTool = parseStrengthLaps(extractText(asToolResult(JSON.stringify(STRENGTH_LAPS))));
    expect(fromTool.summary?.totalSets).toBe(14);
  });

  it('counts from the sets when there is no summary or Rest lap', () => {
    const laps = STRENGTH_LAPS.lapGroups[0].laps.slice(0, 8);
    const r = parseStrengthLaps(JSON.stringify({ lapGroups: [{ laps }] }));
    expect(r.summary).toMatchObject({ totalSets: 4, totalReps: 17 });
    expect(r.summary!.totalRestSec).toBeCloseTo(327.49, 2);
    expect(r.summary!.groups).toBeUndefined();
  });

  it('uses reps when laps have no calories', () => {
    const r = parseStrengthLaps(JSON.stringify({ lapGroups: [{ laps: [{ exerciseNameKey: 'Core', sets: 0, reps: 10, time: 30 }, { exerciseNameKey: 'Core', sets: 0, reps: 0, time: 60 }] }] }));
    expect(r.summary!.sets.map((s) => [s.reps, s.restAfterSec])).toEqual([[10, 60]]);
  });

  it('warns when a group summary disagrees with the sets found', () => {
    const laps = STRENGTH_LAPS.lapGroups[0].laps.slice(0, 9).filter((l) => l.lapIndex !== 3);
    const r = parseStrengthLaps(JSON.stringify({ lapGroups: [{ laps }] }));
    expect(r.warnings.map((w) => w.reason)).toEqual(["COROS's summary says 4 sets for this exercise; Phred found 3"]);
  });

  it('warns (and keeps the raw text) when the shape is unexpected', () => {
    const r = parseStrengthLaps('Sorry, COROS API is temporarily unavailable.');
    expect(r.summary).toBeNull();
    expect(r.warnings[0].raw).toContain('temporarily unavailable');
  });
});
