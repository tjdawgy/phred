import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB } from '../db';
import { createBackup, migrateBackup, parseBackup, backupToJson, restoreRows, previewRows } from '../backup/backup';
import { sessionsCsv, setsCsv } from '../backup/csv';
import { launchRoute, parseHash, hrefFor } from '../router';
import {
  bestSet,
  dayPlan,
  dayPreview,
  daysOfWeek,
  dayTitle,
  easySets,
  exerciseKey,
  groupItems,
  lastText,
  parseProgramCsv,
  parseSwap,
  programWeek,
  sessionItems,
  setsText,
  setVolume,
  targetText,
  weekNumber,
  weekRange,
  weightHint,
  type SetLike,
} from '../workouts/program';
import {
  activeProgram,
  activeSession,
  addExtra,
  addSet,
  applyWeight,
  deleteSession,
  exerciseHistory,
  finishSession,
  importProgram,
  lastSetsFor,
  loadSession,
  moveSession,
  restoreSession,
  startSession,
  swapItem,
  updateSet,
  weekVolume,
} from '../workouts/store';

// Tests run in America/Denver (vite.config.ts), in Node: a tiny localStorage.
if (typeof globalThis.localStorage === 'undefined') {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}
const HEADER = 'kind,phase,weeks,weekday,day_name,order,name,sets,reps_low,reps_high,unit,per_side,load,pair,step_lb,reps_left,minutes,optional,easy,swap,notes';
const SAMPLE = [
  HEADER,
  'week,1,1,,,,,,,,,,,,,3,,,,,Find your weights',
  'week,2,8,,,,,,,,,,,,,4,,,yes,,Easy week: half the sets and about 10% less weight',
  'week,3,12,"Mon,Tue,Wed",,,,,,,,,,,,,,,yes,,Easy days: half the sets',
  'exercise,1,1-4,Mon,Leg Day 1,1,Back squat,3,6,8,reps,no,barbell,,10,,,,,Goblet squat to a box (knee),"Bar on upper back, thighs level with the floor"',
  'exercise,1,1-4,Thu,Leg Day 2 + Shoulders,1,Deadlift,3,5,5,reps,no,barbell,,10,3,,,,,Flat back; 3 reps left all of Phase 1',
  'exercise,1,1-4,Wed,Cardio + Arms and Abs,2,EZ-bar curl,2,10,12,reps,no,barbell,A,5,,,,,,',
  'exercise,1,1-4,Wed,Cardio + Arms and Abs,3,Rope pushdown,2,10,12,reps,no,cable,A,5,,,,,,',
  'exercise,1,1-4,Mon,Leg Day 1,4,Banded side walk,2,12,15,steps,yes,band,,,,,,,,Band above the knees',
  'exercise,1,1-4,Wed,Cardio + Arms and Abs,6,Copenhagen plank,2,15,20,sec,yes,bodyweight,,,,,yes,,,',
  'cardio,1,1-4,Mon,Leg Day 1,7,Bike,,,,,,,,,,30,,,,Easy (Zone 2)',
  'stretch,1,1-4,Mon,Leg Day 1,8,After-lift stretch,,,,,,,,,,6,,,,"Hamstrings 45 s per leg x2; lats 45 s x2; hip flexors 30 s per side x2"',
  'exercise,2,5-8,Mon,Leg Day 1,1,Back squat,4,5,7,reps,no,barbell,,10,2,,,,,',
  'exercise,2,5-8,Mon,Leg Day 1,2,Dumbbell lunge,3,8,10,reps,yes,dumbbells,,5,,,,,,',
  'exercise,3,9-12,Mon,Leg Day 1,1,Back squat,4,4,6,reps,no,barbell,,10,,,,,,',
].join('\n');

const START = '2027-01-04'; // a Monday

describe('program CSV', () => {
  it('reads every kind of row', () => {
    const p = parseProgramCsv(SAMPLE);
    expect(p.error).toBeUndefined();
    expect(p.bad).toEqual([]);
    expect(p.rows).toHaveLength(14);
    const week1 = p.rows[0];
    expect(week1).toMatchObject({ kind: 'week', phase: '1', weekFrom: 1, weekTo: 1, weekdays: [], repsLeft: '3', notes: 'Find your weights' });
    expect(p.rows[1]).toMatchObject({ weekFrom: 8, weekTo: 8, repsLeft: '4', easy: true });
    expect(p.rows[2]).toMatchObject({ weekFrom: 12, weekdays: [1, 2, 3], easy: true });
    const squat = p.rows[3];
    expect(squat).toMatchObject({ kind: 'exercise', weekFrom: 1, weekTo: 4, weekdays: [1], dayName: 'Leg Day 1', order: 1, name: 'Back squat', sets: 3, repsLow: 6, repsHigh: 8, unit: 'reps', perSide: false, load: 'barbell', stepLb: 10, swap: 'Goblet squat to a box (knee)', notes: 'Bar on upper back, thighs level with the floor' });
    expect(p.rows[4]).toMatchObject({ name: 'Deadlift', repsLow: 5, repsHigh: 5, repsLeft: '3' });
    expect(p.rows[5]).toMatchObject({ pair: 'A', stepLb: 5 });
    expect(p.rows[7]).toMatchObject({ unit: 'steps', perSide: true, load: 'band', stepLb: null });
    expect(p.rows[8]).toMatchObject({ unit: 'sec', load: 'bodyweight', optional: true });
    expect(p.rows[9]).toMatchObject({ kind: 'cardio', minutes: 30, notes: 'Easy (Zone 2)' });
    expect(p.rows[10]).toMatchObject({ kind: 'stretch', minutes: 6 });
  });

  it('lists problems row by row and keeps none of those rows', () => {
    const bad = [
      HEADER,
      'exercise,1,4-1,Mon,Leg Day 1,1,Back squat,3,6,8,reps,no,barbell,,10,,,,,,',
      'exercise,1,1-4,Mon,Leg Day 1,2,Hip thrust,3,8,10,reps,no,smith,,10,,,,,,',
      'exercise,1,1-4,Funday,Leg Day 1,3,Row,3,10,8,reps,maybe,cable,AB,ten,2-1,,,,,',
      'exercise,1,1-4,"Mon,Tue",Leg Day 1,4,Calf raise,3,10,12,reps,no,machine,,,,,,,,',
      'cardio,1,1-4,Mon,Leg Day 1,5,Bike,,,,,,,,,,,,,,',
      'warmup,1,1-4,Mon,Leg Day 1,6,Jog,,,,,,,,,,5,,,,',
      'exercise,1,1-4,Mon,Leg Day 1,7,Leg press,3,10,12,reps,no,machine,,10,,,,,,',
      'exercise,1,2,Mon,Leg Day One,8,Leg curl,3,10,12,reps,no,machine,,5,,,,,,',
      'exercise,1,3,Mon,Leg Day 1,9,leg  PRESS,3,10,12,reps,no,machine,,5,,,,,,',
    ].join('\n');
    const p = parseProgramCsv(bad);
    const by = Object.fromEntries(p.bad.map((b) => [b.line, b.reasons.join(' | ')]));
    expect(by[2]).toContain('weeks "4-1" should look like 1-4 or 8');
    expect(by[3]).toContain('unknown load "smith"');
    expect(by[4]).toContain('weekday "Funday"');
    expect(by[4]).toContain('reps_low 10 is above reps_high 8');
    expect(by[4]).toContain('per_side "maybe"');
    expect(by[4]).toContain('pair "AB" should be one letter');
    expect(by[4]).toContain('step_lb "ten"');
    expect(by[4]).toContain('reps_left "2-1"');
    expect(by[5]).toContain('only week rows can list several weekdays');
    expect(by[6]).toContain('no minutes');
    expect(by[7]).toContain('kind "warmup"');
    expect(by[9]).toContain('is "Leg Day 1" on line 8 but "Leg Day One" here');
    expect(by[10]).toContain('"leg  PRESS" is already on Mon');
    expect(p.rows.map((r) => r.line)).toEqual([8]);
  });

  it('refuses text without the header', () => {
    expect(parseProgramCsv('exercise,1,1-4,Mon').error).toMatch(/header/);
    expect(parseProgramCsv('kind,phase,weeks\nweek,1,1').error).toMatch(/missing: weekday/);
    expect(parseProgramCsv('').error).toBeTruthy();
  });

  it('parses the swap name and reason', () => {
    expect(parseSwap('Goblet squat to a box (knee)')).toEqual({ name: 'Goblet squat to a box', reason: 'knee' });
    expect(parseSwap('Leg press')).toEqual({ name: 'Leg press', reason: '' });
    expect(parseSwap('')).toBeNull();
  });
});

describe('week → phase → day', () => {
  const rows = parseProgramCsv(SAMPLE).rows;

  it('counts weeks from the start date', () => {
    expect(weekNumber(START, START)).toBe(1);
    expect(weekNumber(START, '2027-01-10')).toBe(1);
    expect(weekNumber(START, '2027-01-11')).toBe(2);
    expect(weekNumber(START, '2027-01-18')).toBe(3);
    expect(weekNumber(START, '2027-01-03')).toBe(0);
    // Across the March DST change.
    expect(weekNumber(START, '2027-03-15')).toBe(11);
  });

  it('before the start: week 1 so you can try it; after the last week, the last repeats', () => {
    expect(programWeek(rows, START, '2026-12-20')).toEqual({ week: 1, planWeek: 1, beforeStart: true, lastWeek: 12 });
    expect(programWeek(rows, START, '2027-04-05')).toMatchObject({ week: 14, planWeek: 12, beforeStart: false });
  });

  it('the weekday picks the day; the week picks the phase', () => {
    const mon1 = dayPlan(rows, 1, 1)!;
    expect(mon1.dayName).toBe('Leg Day 1');
    expect(mon1.phase).toBe('1');
    expect(mon1.rows.map((r) => r.name)).toEqual(['Back squat', 'Banded side walk', 'Bike', 'After-lift stretch']);
    expect(mon1.settings).toMatchObject({ repsLeft: '3', easy: false, notes: ['Find your weights'] });
    const mon6 = dayPlan(rows, 6, 1)!;
    expect(mon6.phase).toBe('2');
    expect(mon6.rows.map((r) => r.name)).toEqual(['Back squat', 'Dumbbell lunge']);
    expect(dayPlan(rows, 1, 2)).toBeNull(); // Tuesday: rest
    expect(daysOfWeek(rows, 1).map((d) => d.dayName)).toEqual(['Leg Day 1', 'Cardio + Arms and Abs', 'Leg Day 2 + Shoulders']);
    expect(dayTitle(mon1.dayName, 3, mon1.phase)).toBe('Leg Day 1 · Week 3 · Phase 1');
  });

  it('week rows set the default reps left; an exercise row overrides it', () => {
    const items = sessionItems(dayPlan(rows, 1, 4)!);
    expect(items[0].repsLeft).toBe('3'); // Deadlift's own
    const mon = sessionItems(dayPlan(rows, 1, 1)!);
    expect(mon[0].repsLeft).toBe('3'); // week 1's default
    expect(sessionItems(dayPlan(rows, 2, 1)!)[0].repsLeft).toBe(''); // no week row
  });

  it('easy weeks show half the sets, rounded up, and "about 10% lighter"', () => {
    expect([1, 2, 3, 4, 5].map(easySets)).toEqual([1, 1, 2, 2, 3]);
    const wk8 = sessionItems(dayPlan(rows, 8, 1)!);
    expect(wk8.map((i) => [i.name, i.sets])).toEqual([
      ['Back squat', 2],
      ['Dumbbell lunge', 2],
    ]);
    expect(targetText(wk8[0])).toBe('2 × 5–7 · 2 reps left · about 10% lighter');
    expect(dayPlan(rows, 8, 1)!.settings.repsLeft).toBe('4');
    // Week 12: only Mon/Tue/Wed are easy.
    expect(dayPlan(rows, 12, 1)!.settings.easy).toBe(true);
    expect(sessionItems(dayPlan(rows, 12, 1)!)[0].sets).toBe(2);
  });

  it('target text', () => {
    const mon = sessionItems(dayPlan(rows, 1, 1)!);
    expect(targetText(mon[0])).toBe('3 × 6–8 · 3 reps left');
    expect(targetText(mon[1])).toBe('2 × 12–15 steps per side');
    expect(targetText(mon[2])).toBe('30 min');
    const wed = sessionItems(dayPlan(rows, 2, 3)!);
    expect(targetText(wed.find((i) => i.name === 'Copenhagen plank')!)).toBe('2 × 15–20 s per side');
    const thu = sessionItems(dayPlan(rows, 2, 4)!);
    expect(targetText(thu[0])).toBe('3 × 5 · 3 reps left');
  });

  it('pairs are grouped', () => {
    const wed = sessionItems(dayPlan(rows, 1, 3)!);
    expect(groupItems(wed).map((g) => g.items.map((i) => i.name))).toEqual([['EZ-bar curl', 'Rope pushdown'], ['Copenhagen plank']]);
  });
});

describe('day preview', () => {
  const rows = parseProgramCsv(SAMPLE).rows;

  it('defaults to the current program week (week 1 before the start date)', () => {
    const before = dayPreview(rows, START, '2026-12-20', 1);
    expect(before).toMatchObject({ week: 1, planWeek: 1 });
    expect(before.day!.dayName).toBe('Leg Day 1');
    expect(dayPreview(rows, START, '2027-01-18', 1)).toMatchObject({ week: 3, planWeek: 3 });
    // After the last week: the shown week stays, the plan's last week is used.
    expect(dayPreview(rows, START, '2027-04-05', 1)).toMatchObject({ week: 14, planWeek: 12 });
    expect(dayPreview(rows, START, '2027-01-18', 2).day).toBeNull(); // rest day
    expect(dayPreview(rows, START, '2027-01-18', 2).items).toEqual([]);
  });

  it('any week can be looked ahead to: Phase 2 exercises, the week 8 easy week', () => {
    const wk6 = dayPreview(rows, START, '2026-12-20', 1, 6);
    expect(wk6.day!.phase).toBe('2');
    expect(wk6.items.map((i) => i.name)).toEqual(['Back squat', 'Dumbbell lunge']);
    const wk8 = dayPreview(rows, START, '2026-12-20', 1, 8);
    expect(wk8.day!.settings.easy).toBe(true);
    expect(wk8.items.map((i) => [i.name, i.sets, i.easy])).toEqual([
      ['Back squat', 2, true],
      ['Dumbbell lunge', 2, true],
    ]);
    expect(targetText(wk8.items[0])).toBe('2 × 5–7 · 2 reps left · about 10% lighter');
    expect(dayPreview(rows, START, '2026-12-20', 1, 7).items[0].sets).toBe(4); // not easy
  });

  it('shows pairs, per side, reps left, cue, swap, optional, cardio and stretch', () => {
    const mon = dayPreview(rows, START, START, 1).items;
    expect(mon[0]).toMatchObject({ name: 'Back squat', swapName: 'Goblet squat to a box', swapReason: 'knee', notes: 'Bar on upper back, thighs level with the floor', repsLeft: '3' });
    expect(targetText(mon[1])).toBe('2 × 12–15 steps per side');
    expect(mon.slice(2).map((i) => [i.kind, i.name, i.minutes])).toEqual([
      ['cardio', 'Bike', 30],
      ['stretch', 'After-lift stretch', 6],
    ]);
    const wed = dayPreview(rows, START, START, 3).items;
    expect(groupItems(wed).map((g) => [g.pair, g.items.map((i) => i.name)])).toEqual([
      ['A', ['EZ-bar curl', 'Rope pushdown']],
      ['', ['Copenhagen plank']],
    ]);
    expect(wed.find((i) => i.name === 'Copenhagen plank')!.optional).toBe(true);
  });
});

const set = (weightLb: number | null, reps: number | null, extra: Partial<SetLike> = {}): SetLike => ({ weightLb, reps, unit: 'reps', load: 'barbell', perSide: false, ...extra });

describe('last time, hint, volume', () => {
  const rows = parseProgramCsv(SAMPLE).rows;
  const squat = sessionItems(dayPlan(rows, 2, 1)!)[0];

  it('last-time text', () => {
    expect(lastText({ date: '2027-01-05', sets: [set(185, 8), set(185, 8), set(185, 7)] }, '2027-01-12')).toBe('Last: 185 × 8, 8, 7 · Jan 5');
    expect(setsText([set(185, 8), set(190, 7)])).toBe('185 × 8, 190 × 7');
    expect(setsText([set(null, 15, { load: 'band', unit: 'steps' }), set(null, 14, { load: 'band', unit: 'steps' })])).toBe('15, 14 steps');
    expect(setsText([set(0, 20, { load: 'bodyweight', unit: 'sec' })])).toBe('20 s');
    expect(setsText([set(20, 10, { load: 'bodyweight' })])).toBe('BW+20 × 10');
    expect(lastText({ date: '2026-12-29', sets: [set(135, 8)] }, '2027-01-12')).toBe('Last: 135 × 8 · Dec 29, 2026');
    expect(lastText(null, '2027-01-12')).toBeNull();
  });

  it('"Try +10 lb" only when every set hit the top of the range', () => {
    expect(weightHint(squat, { sets: [set(185, 8), set(185, 8), set(185, 8)] })).toEqual({ step: 10, to: 195 });
    expect(weightHint(squat, { sets: [set(185, 8), set(185, 9), set(180, 8)] })).toEqual({ step: 10, to: 195 });
    expect(weightHint(squat, { sets: [set(185, 8), set(185, 8), set(185, 7)] })).toBeNull();
    expect(weightHint(squat, null)).toBeNull();
    expect(weightHint({ ...squat, stepLb: null }, { sets: [set(185, 8)] })).toBeNull();
    expect(weightHint({ ...squat, easy: true }, { sets: [set(185, 8)] })).toBeNull();
  });

  it('lb lifted: dumbbells ×2, per side ×2, bodyweight = added weight, bands and seconds 0', () => {
    expect(setVolume(set(185, 8))).toBe(1480);
    expect(setVolume(set(30, 10, { load: 'dumbbells' }))).toBe(600);
    expect(setVolume(set(30, 10, { load: 'dumbbell' }))).toBe(300);
    expect(setVolume(set(30, 10, { load: 'dumbbells', perSide: true }))).toBe(1200);
    expect(setVolume(set(50, 8, { load: 'kettlebell', perSide: true }))).toBe(800);
    expect(setVolume(set(0, 12, { load: 'bodyweight' }))).toBe(0);
    expect(setVolume(set(20, 10, { load: 'bodyweight' }))).toBe(200);
    expect(setVolume(set(null, 15, { load: 'band', unit: 'steps', perSide: true }))).toBe(0);
    expect(setVolume(set(10, 30, { load: 'bodyweight', unit: 'sec' }))).toBe(0);
    expect(setVolume(set(185, null))).toBe(0);
  });

  it('best set and the Monday–Sunday week', () => {
    expect(bestSet([set(185, 8), set(190, 6), set(190, 7)])).toEqual(set(190, 7));
    expect(weekRange('2027-01-06')).toEqual({ from: '2027-01-04', to: '2027-01-10' });
    expect(weekRange('2027-01-10')).toEqual({ from: '2027-01-04', to: '2027-01-10' });
    expect(exerciseKey('  Back   Squat ')).toBe('back squat');
  });
});

describe('store: start, autosave, resume, swap, history, backup', () => {
  let db: HealthDB;
  let n = 0;
  beforeEach(async () => {
    db = new HealthDB(`workouts-test-${n++}`);
    await db.open();
    localStorage.clear();
  });

  const at = (s: string) => new Date(s);
  async function program() {
    const parsed = parseProgramCsv(SAMPLE);
    await importProgram(db, { rows: parsed.rows, csv: SAMPLE, name: 'Plan v1', startDate: START });
    return (await activeProgram(db))!;
  }

  it('the preview is exactly what Start creates, for the current week or a chosen one, and previewing creates nothing', async () => {
    const p = await program();
    const now = at('2027-01-18T17:00:00-07:00'); // week 3
    const pv = dayPreview(p.rows, p.startDate, '2027-01-18', 1);
    const pv8 = dayPreview(p.rows, p.startDate, '2027-01-18', 1, 8);
    dayPreview(p.rows, p.startDate, '2027-01-18', 3);
    expect(await db.workoutSessions.count()).toBe(0);
    expect(await db.workoutSets.count()).toBe(0);
    expect(localStorage.getItem('phred.activeWorkout')).toBeNull();

    const id = await startSession(db, p, 1, now);
    let d = (await loadSession(db, id))!;
    // Cardio also gets its minutes and default machine (D83), a stretch its minutes (D87).
    expect(d.session.items).toEqual(pv.items.map((i) => (i.kind === 'cardio' ? { ...i, actualMin: 30, machine: 'Bike' } : i.kind === 'stretch' ? { ...i, actualMin: 6 } : i)));
    expect(d.session).toMatchObject({ week: pv.week, phase: pv.day!.phase, dayName: pv.day!.dayName });
    for (const i of pv.items) expect(d.sets.filter((s) => s.itemId === i.id)).toHaveLength(i.sets);
    await deleteSession(db, id);

    // A look-ahead week (the week 8 easy week): Start logs it as that week, with the halved sets.
    const id8 = await startSession(db, p, 1, now, 8);
    d = (await loadSession(db, id8))!;
    expect(d.session.items).toEqual(pv8.items);
    expect(d.session).toMatchObject({ week: 8, phase: '2' });
    expect(d.sets.filter((s) => s.exercise === 'Back squat')).toHaveLength(2);
  });

  it('saves every change at once; reopening finds the workout in progress', async () => {
    const p = await program();
    const id = await startSession(db, p, 1, at('2027-01-04T17:00:00-07:00'));
    expect(localStorage.getItem('phred.activeWorkout')).toBe(String(id));
    let d = (await loadSession(db, id))!;
    expect(d.session).toMatchObject({ status: 'active', dayName: 'Leg Day 1', week: 1, phase: '1', date: '2027-01-04', endedAt: null });
    expect(d.session.startedAt).toBe('2027-01-04T17:00:00-07:00');
    expect(d.sets.filter((s) => s.exercise === 'Back squat')).toHaveLength(3);
    const first = d.sets[0];
    expect(first).toMatchObject({ weightLb: null, reps: null, done: false });
    await updateSet(db, first.id!, { weightLb: 135 });
    await updateSet(db, first.id!, { reps: 8, repsLeft: 2, done: true });

    // "iOS closed the app": a fresh connection to the same database.
    db.close();
    const again = new HealthDB(db.name);
    await again.open();
    const active = await activeSession(again);
    expect(active?.id).toBe(id);
    d = (await loadSession(again, id))!;
    expect(d.sets[0]).toMatchObject({ weightLb: 135, reps: 8, repsLeft: 2, done: true });
    expect(launchRoute('', { phred: true }, localStorage.getItem('phred.activeWorkout')).href).toBe(`#/training/session/${id}`);
    expect(launchRoute('#/health/weight', null, String(id)).href).toBe('#/health/weight'); // a deep link wins

    await finishSession(again, id, at('2027-01-04T18:02:00-07:00'));
    expect((await again.workoutSessions.get(id))).toMatchObject({ status: 'done', endedAt: '2027-01-04T18:02:00-07:00' });
    expect(localStorage.getItem('phred.activeWorkout')).toBeNull();
    expect(launchRoute('', { phred: true }, null).href).toBe('#/today');
    again.close();
  });

  it('next time: weights prefilled from last time, "Last:" text and the hint', async () => {
    const p = await program();
    const id = await startSession(db, p, 1, at('2027-01-04T17:00:00-07:00'));
    const sq = (await loadSession(db, id))!.sets.filter((s) => s.exercise === 'Back squat');
    for (const [i, s] of sq.entries()) await updateSet(db, s.id!, { weightLb: 185, reps: [8, 8, 8][i], done: true });
    await finishSession(db, id, at('2027-01-04T18:00:00-07:00'));

    const id2 = await startSession(db, p, 1, at('2027-01-11T17:00:00-07:00'));
    const d2 = (await loadSession(db, id2))!;
    expect(d2.session.week).toBe(2);
    const sq2 = d2.sets.filter((s) => s.exercise === 'Back squat');
    expect(sq2.map((s) => [s.weightLb, s.reps])).toEqual([
      [185, null],
      [185, null],
      [185, null],
    ]);
    const band = d2.sets.find((s) => s.exercise === 'Banded side walk')!;
    expect(band.weightLb).toBeNull();
    const last = await lastSetsFor(db, 'Back squat', id2);
    expect(lastText(last, '2027-01-11')).toBe('Last: 185 × 8, 8, 8 · Jan 4');
    const item = d2.session.items[0];
    const hint = weightHint(item, last);
    expect(hint).toEqual({ step: 10, to: 195 });
    await applyWeight(db, id2, item.id, hint!.to);
    expect((await loadSession(db, id2))!.sets.filter((s) => s.exercise === 'Back squat').map((s) => s.weightLb)).toEqual([195, 195, 195]);

    // Add / remove a set; an extra exercise.
    await addSet(db, id2, item.id);
    expect((await loadSession(db, id2))!.sets.filter((s) => s.itemId === item.id)).toHaveLength(4);
    await addExtra(db, id2, { name: 'Calf raise', load: 'machine', unit: 'reps', perSide: false, sets: 3 });
    const d3 = (await loadSession(db, id2))!;
    expect(d3.session.items.at(-1)).toMatchObject({ name: 'Calf raise', extra: true });
    expect(d3.sets.filter((s) => s.exercise === 'Calf raise')).toHaveLength(3);
  });

  it('a swap logs under its own name with its own history', async () => {
    const p = await program();
    const id = await startSession(db, p, 1, at('2027-01-04T17:00:00-07:00'));
    const item = (await loadSession(db, id))!.session.items[0];
    expect(item.swapName).toBe('Goblet squat to a box');
    await swapItem(db, id, item.id, true);
    let d = (await loadSession(db, id))!;
    const g = d.sets.filter((s) => s.itemId === item.id);
    expect(g.every((s) => s.exercise === 'Goblet squat to a box' && s.exerciseKey === 'goblet squat to a box')).toBe(true);
    for (const s of g) await updateSet(db, s.id!, { weightLb: 50, reps: 10, done: true });
    await finishSession(db, id, at('2027-01-04T18:00:00-07:00'));

    expect((await exerciseHistory(db, 'Goblet squat to a box')).map((h) => h.sets.length)).toEqual([3]);
    expect(await exerciseHistory(db, 'Back squat')).toEqual([]);

    const id2 = await startSession(db, p, 1, at('2027-01-11T17:00:00-07:00'));
    d = (await loadSession(db, id2))!;
    expect(d.sets.filter((s) => s.itemId === item.id).map((s) => s.weightLb)).toEqual([null, null, null]); // squat: no history
    await swapItem(db, id2, item.id, true);
    d = (await loadSession(db, id2))!;
    expect(d.sets.filter((s) => s.itemId === item.id).map((s) => s.weightLb)).toEqual([50, 50, 50]); // the swap's own history
    await swapItem(db, id2, item.id, false);
    d = (await loadSession(db, id2))!;
    expect(d.sets.filter((s) => s.itemId === item.id).map((s) => s.exercise)).toEqual(['Back squat', 'Back squat', 'Back squat']);
  });

  it('re-importing replaces the plan and keeps history; week volume; move, delete and undo', async () => {
    const p = await program();
    const id = await startSession(db, p, 1, at('2027-01-04T17:00:00-07:00'));
    const sq = (await loadSession(db, id))!.sets.filter((s) => s.exercise === 'Back squat');
    await updateSet(db, sq[0].id!, { weightLb: 185, reps: 8, done: true });
    await updateSet(db, sq[1].id!, { weightLb: 185, reps: 8 }); // not ✓: doesn't count
    await finishSession(db, id, at('2027-01-04T18:00:00-07:00'));
    expect(await weekVolume(db, '2027-01-10')).toBe(1480);
    expect(await weekVolume(db, '2027-01-11')).toBe(0);

    const v2 = SAMPLE.replace('Back squat,3,6,8', 'Back squat,4,6,8');
    await importProgram(db, { rows: parseProgramCsv(v2).rows, csv: v2, name: 'Plan v2', startDate: START, replaceId: p.id });
    const after = (await activeProgram(db))!;
    expect(after.id).toBe(p.id);
    expect(after.name).toBe('Plan v2');
    expect(await db.programs.count()).toBe(1);
    expect((await exerciseHistory(db, 'back squat'))[0].sets).toHaveLength(1);

    // A new program retires the old one.
    await importProgram(db, { rows: parseProgramCsv(SAMPLE).rows, csv: SAMPLE, name: 'Other', startDate: START });
    expect((await db.programs.get(p.id!))!.status).toBe('retired');

    await moveSession(db, id, '2027-01-03T09:00:00-07:00', '2027-01-03T10:00:00-07:00');
    expect((await db.workoutSessions.get(id))!.date).toBe('2027-01-03');
    expect((await db.workoutSets.where('sessionId').equals(id).toArray()).every((s) => s.date === '2027-01-03')).toBe(true);

    const undo = (await deleteSession(db, id))!;
    expect(await db.workoutSessions.count()).toBe(0);
    expect(await db.workoutSets.count()).toBe(0);
    await restoreSession(db, undo);
    expect((await loadSession(db, id))!.sets).toHaveLength(undo.sets.length);
  });

  it('backup round trip, CSVs, and older backups still restore', async () => {
    const p = await program();
    const id = await startSession(db, p, 1, at('2027-01-04T17:00:00-07:00'));
    const sq = (await loadSession(db, id))!.sets.filter((s) => s.exercise === 'Back squat');
    await updateSet(db, sq[0].id!, { weightLb: 185, reps: 8, repsLeft: 4, done: true });
    await finishSession(db, id, at('2027-01-04T18:00:00-07:00'));

    const b = await createBackup(db, at('2027-01-05T08:00:00Z'));
    expect(b.tables.programs).toHaveLength(1);
    expect(b.tables.workoutSessions).toHaveLength(1);
    expect(b.tables.workoutSets!.length).toBeGreaterThan(0);
    const rows = await migrateBackup(parseBackup(backupToJson(b)));
    const fresh = new HealthDB(`workouts-restore-${n++}`);
    await fresh.open();
    await restoreRows(fresh, rows, b.exportedAt);
    expect(await fresh.programs.toArray()).toEqual(await db.programs.toArray());
    expect(await fresh.workoutSessions.toArray()).toEqual(await db.workoutSessions.toArray());
    expect(await fresh.workoutSets.toArray()).toEqual(await db.workoutSets.toArray());
    expect(previewRows(rows).map((r) => r.label)).toEqual(expect.arrayContaining(['Training programs', 'Lifting sessions', 'Lifting sets']));
    fresh.close();

    // A version-15 backup (before workouts) restores with none.
    const old = { ...b, schemaVersion: 15, tables: Object.fromEntries(Object.entries(b.tables).filter(([k]) => !['programs', 'workoutSessions', 'workoutSets', 'testResults', 'manualWorkouts', 'linkDismissals', 'savedMeals'].includes(k))) };
    const oldRows = await migrateBackup(parseBackup(JSON.stringify(old)));
    expect(oldRows.programs).toEqual([]);
    expect(oldRows.workoutSessions).toEqual([]);

    const sessions = await db.workoutSessions.toArray();
    const sets = await db.workoutSets.toArray();
    expect(sessionsCsv(sessions, sets).split('\r\n')[1]).toBe('2027-01-04,2027-01-04 17:00,2027-01-04 18:00,60,Plan v1,1,1,Leg Day 1,done,1,1480,,,,,');
    const setLines = setsCsv(sessions, sets).split('\r\n');
    expect(setLines).toHaveLength(3); // header, one done set, trailing ''
    expect(setLines[1]).toMatch(/^2027-01-04,2027-01-04 17:00,Leg Day 1,Back squat,,1,185,8,reps,4\+,barbell,no,1480,\d{4}-\d\d-\d\d \d\d:\d\d,,$/);
  });
});

describe('routes', () => {
  it('day previews', () => {
    expect(parseHash('#/training/day/mon').page).toEqual({ name: 'dayPreview', weekday: 1 });
    expect(parseHash('#/training/day/sun/week/8').page).toEqual({ name: 'dayPreview', weekday: 0, week: 8 });
    for (const h of ['#/training/day/wed', '#/training/day/thu/week/12']) expect(hrefFor(parseHash(h))).toBe(h);
    expect(parseHash('#/training/day/xyz').page).toBeUndefined();
    expect(parseHash('#/training/day/mon/week/0').page).toBeUndefined();
  });

  it('lifting pages live in Training', () => {
    for (const h of ['#/training/program', '#/training/program/import', '#/training/session/12', '#/training/sessions', '#/training/exercise/Back%20squat'])
      expect(hrefFor(parseHash(h))).toBe(h);
    expect(parseHash('#/training/exercise/Back%20squat').page).toEqual({ name: 'exercise', id: 'Back squat' });
  });
});
