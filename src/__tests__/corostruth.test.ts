// D82: Phred is the only source of truth for lifting sets, reps and weights. COROS strength data
// (auto-counted reps, set list, body-area names) is display only.
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { sessionsCsv, setsCsv } from '../backup/csv';
import { reparseStored, runSync, type ToolCaller } from '../coros/sync';
import { HealthDB, type Workout } from '../db';
import { CorosSetDetail, StrengthSets } from '../screens/CorosSets';
import { entryFacts, workoutFacts } from '../screens/TrainingEntries';
import { gymDaySources } from '../training/entries';
import { loadTraining } from '../training/useTraining';
import { linkWorkout, unlinkWorkout } from '../workouts/linkStore';
import { AUTO_REPS_NOTE, corosSetsView } from '../workouts/links';
import { bestSet, lastText, parseProgramCsv, PROGRAM_CSV_FULL_HEADER, setVolume, weightHint } from '../workouts/program';
import { activeProgram, exerciseHistory, finishSession, importProgram, lastSetsFor, loadLifting, loadSession, loggedExerciseNames, startSession, updateSet, weekVolume } from '../workouts/store';
import { gymDaysByWeek, goalsMet, programTests, testStatus } from '../workouts/tests';
import { saveTestResult } from '../workouts/testStore';
import { STRENGTH_LAPS } from './fixtures';

const LABEL = '482457443641622531';
const TODAY = '2026-12-15';

// One exercise is named exactly like COROS's body-area group, the worst case for a mix-up.
const row = (v: Record<string, string>) => PROGRAM_CSV_FULL_HEADER.map((c) => v[c] ?? '').join(',');
const exercise = (order: string, name: string, load: string) =>
  row({ kind: 'exercise', phase: '1', weeks: '1-4', weekday: 'Mon', day_name: 'Leg Day 1', order, name, sets: '2', reps_low: '6', reps_high: '8', load, step_lb: '10' });
const legsTest = (weeks: string, role: string) =>
  row({ kind: 'test', phase: '1', weeks, weekday: 'Mon', name: 'Legs/Hips', test_key: 'legs', test_role: role, measure: 'reps', better: 'higher', goal_type: 'pct', goal_low: '10', goal_high: '15' });
const PROGRAM = [PROGRAM_CSV_FULL_HEADER.join(','), exercise('1', 'Back squat', 'barbell'), exercise('2', 'Legs/Hips', 'machine'), legsTest('1', 'baseline'), legsTest('4', 'retest')].join('\n');

/** A fake COROS whose only workout is the owner's real strength workout (14 auto-counted sets, 42 reps). */
const coros: ToolCaller = async (tool, args) => {
  if (tool === 'querySportRecords' && args.endDate === '20261215')
    return {
      text: ['Sport Records (1 records)', '1. Strength — 2026-12-14', '   Time Window: startTimestamp=1797290027 | endTimestamp=1797292992', '   Duration: 49:26 | Sets: 14', ' | Avg HR: 123 bpm | Calories: 202 kcal', `   LabelId: ${LABEL} | SportType: 402`].join('\n'),
      isError: false,
    };
  if (tool === 'queryActivityLapData') return { text: JSON.stringify(JSON.stringify(STRENGTH_LAPS)), isError: false };
  return { text: '', isError: false };
};

let db: HealthDB;
let n = 0;
let sid: number;
beforeEach(async () => {
  db = new HealthDB(`corostruth-${n++}`);
  await db.open();
  const r = parseProgramCsv(PROGRAM);
  expect(r.bad).toEqual([]);
  await importProgram(db, { rows: r.rows, csv: PROGRAM, name: 'Plan', startDate: '2026-12-14' });
  const start = new Date(1797290027 * 1000);
  sid = await startSession(db, (await activeProgram(db))!, 1, start);
  // Only Back squat is logged; Legs/Hips stays blank.
  for (const s of (await loadSession(db, sid))!.sets.filter((x) => x.exercise === 'Back squat')) await updateSet(db, s.id!, { weightLb: 185, reps: 8, done: true });
  await finishSession(db, sid, new Date(1797292992 * 1000));
  const p = (await activeProgram(db))!;
  await saveTestResult(db, { programId: p.id!, testKey: 'legs', role: 'baseline', name: 'Legs/Hips', measure: 'reps', value: 10, at: '2026-12-14T17:00:00-07:00' });
});

/** Everything Phred works out from lifting. */
async function lifting() {
  const p = (await activeProgram(db))!;
  const data = (await loadSession(db, sid))!;
  const results = await db.testResults.toArray();
  const tests = programTests(p.rows);
  const out: Record<string, unknown> = {
    sets: await db.workoutSets.toArray(),
    results,
    items: data.session.items,
    sessionLb: data.sets.filter((s) => s.done).reduce((t, s) => t + setVolume(s), 0),
    weekLb: await weekVolume(db, TODAY),
    trainingWeekLb: (await loadLifting(db, TODAY)).weekLb,
    names: await loggedExerciseNames(db),
    goals: goalsMet(tests, results),
    status: testStatus(tests[0].spec, results[0].value, null),
    gymDays: gymDaysByWeek(gymDaySources(await db.workoutSessions.toArray(), await db.manualWorkouts.toArray()), p.startDate, 4, TODAY),
    setsCsv: setsCsv(await db.workoutSessions.toArray(), await db.workoutSets.toArray()),
  };
  for (const item of data.session.items) {
    const last = await lastSetsFor(db, item.name);
    const history = await exerciseHistory(db, item.name);
    out[item.name] = { last: lastText(last, TODAY), hint: weightHint(item, last), history: history.map((h) => h.sets), best: bestSet(history.flatMap((h) => h.sets)) };
  }
  return out;
}

describe('COROS strength reps and sets never feed Phred lifting data (D82)', () => {
  it('sync, link, re-read and unlink leave sets, lb lifted, Last, hints, history, tests and goals untouched', async () => {
    const before = await lifting();
    expect(before.sessionLb).toBe(185 * 8 * 2);
    expect(before.weekLb).toBe(2960);
    expect(before['Back squat']).toMatchObject({ last: expect.stringContaining('185 × 8, 8'), hint: { to: 195 } });
    expect(before['Legs/Hips']).toEqual({ last: null, hint: null, history: [], best: null });
    expect(before.goals).toEqual({ met: 0, total: 1 });

    await runSync(db, coros, { now: new Date(2026, 11, 15, 9), pauseMs: 0 });
    const w = (await db.workouts.get(LABEL))!;
    expect(w.strength).toMatchObject({ totalSets: 14, totalReps: 42 }); // the data is there…
    expect(w.strength!.sets.some((s) => s.exercise === 'Legs/Hips')).toBe(true); // …under the same name
    expect(await lifting()).toEqual(before);

    expect(await linkWorkout(db, sid, LABEL)).toBe('linked');
    expect(await lifting()).toEqual(before);

    await reparseStored(db);
    expect(await lifting()).toEqual(before);

    await unlinkWorkout(db, sid, LABEL);
    expect(await lifting()).toEqual(before);
  });

  it("the next workout's prefilled weights and Last come from Phred, not COROS", async () => {
    await runSync(db, coros, { now: new Date(2026, 11, 15, 9), pauseMs: 0 });
    await linkWorkout(db, sid, LABEL);
    const next = await startSession(db, (await activeProgram(db))!, 1, new Date(2026, 11, 21, 17));
    const sets = (await loadSession(db, next))!.sets;
    expect(sets.filter((s) => s.exercise === 'Back squat').map((s) => [s.weightLb, s.reps, s.done])).toEqual([
      [185, null, false],
      [185, null, false],
    ]);
    expect(sets.filter((s) => s.exercise === 'Legs/Hips').map((s) => [s.weightLb, s.reps, s.done])).toEqual([
      [null, null, false],
      [null, null, false],
    ]);
  });

  it('the linked entry counts Phred sets and lb, with time, HR and calories from COROS', async () => {
    await runSync(db, coros, { now: new Date(2026, 11, 15, 9), pauseMs: 0 });
    await linkWorkout(db, sid, LABEL);
    const { entries } = await loadTraining(db);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'session', setsDone: 2, lb: 2960 });
    expect(entryFacts(entries[0])).toBe('49:25 · 2 sets · 2,960 lb · 123 bpm avg · 202 kcal (estimate)');
    const csv = sessionsCsv(await db.workoutSessions.toArray(), await db.workoutSets.toArray());
    expect(csv).toContain(',2,2960,');
  });
});

describe("where COROS's own set list shows (D82)", () => {
  const real = async (): Promise<Workout> => {
    await runSync(db, coros, { now: new Date(2026, 11, 15, 9), pauseMs: 0 });
    return (await db.workouts.get(LABEL))!;
  };

  it('collapsed when linked, shown when unlinked, never for other sports', () => {
    expect(corosSetsView({ isStrength: true }, true)).toBe('collapsed');
    expect(corosSetsView({ isStrength: true }, false)).toBe('shown');
    expect(corosSetsView({ isStrength: false }, true)).toBe('none');
    expect(corosSetsView({ isStrength: false }, false)).toBe('none');
    expect(AUTO_REPS_NOTE).toBe('Reps auto-counted by the watch; log sets in Phred for accurate numbers');
  });

  it('the linked section starts closed, with its label and none of the reps', async () => {
    const w = await real();
    const html = renderToStaticMarkup(createElement(CorosSetDetail, { w }));
    expect(html).toContain('COROS set detail (auto-counted, not accurate)');
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).not.toContain('reps');
    expect(renderToStaticMarkup(createElement(StrengthSets, { s: w.strength! }))).toContain('14 sets · 42 reps counted');
    expect(renderToStaticMarkup(createElement(CorosSetDetail, { w: { ...w, isStrength: false } }))).toBe('');
  });

  it("an unlinked workout's facts keep the watch's sets and reps; the link cards leave them out", async () => {
    const w = await real();
    expect(workoutFacts(w)).toBe('49:26 · 123 bpm avg · 202 kcal (estimate) · 14 sets · 42 reps');
    expect(workoutFacts(w, { sets: false })).toBe('49:26 · 123 bpm avg · 202 kcal (estimate)');
  });
});
