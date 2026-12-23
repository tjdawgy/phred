import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, type Workout, type WorkoutSession } from '../db';
import { backupToJson, createBackup, migrateBackup, parseBackup } from '../backup/backup';
import { sessionsCsv, setsCsv } from '../backup/csv';
import { weeklyZone2, weekZones } from '../training/zones';
import { DEFAULT_PLATES, defaultBar, evaluate, parseLb, plateBreakdown, platesText, pressKey, tidyPlates, type CalcState } from '../workouts/calc';
import { actualMinutes, customMachines, defaultMachine, machineInName, tidyMachine, timedText } from '../workouts/cardio';
import { getBar, getPlates, saveBar, savePlates } from '../workouts/plateStore';
import { parseProgramCsv, weightIsEach, type SessionItem } from '../workouts/program';
import { activeProgram, finishSession, importProgram, loadSession, setTimed, setItemDone, startSession } from '../workouts/store';

const CSV = [
  'kind,phase,weeks,weekday,day_name,order,name,sets,reps_low,reps_high,unit,per_side,load,pair,step_lb,reps_left,minutes,optional,easy,swap,notes',
  'exercise,1,1-4,Mon,Leg Day 1,1,Back squat,1,6,8,reps,no,barbell,,10,,,,,,',
  'cardio,1,1-4,Mon,Leg Day 1,2,Bike,,,,,,,,,,30,,,,',
  'cardio,1,1-4,Mon,Leg Day 1,3,Easy cardio,,,,,,,,,,10,,,,',
].join('\n');
const at = (s: string) => new Date(s);

let db: HealthDB;
let n = 0;
beforeEach(async () => {
  db = new HealthDB(`cardiocalc-${n++}`);
  await db.open();
});

describe('cardio items (D83)', () => {
  const session = (startedAt: string, items: Partial<SessionItem>[]) => ({ startedAt, items: items.map((i) => ({ kind: 'cardio', done: true, ...i })) }) as unknown as WorkoutSession;

  it('finds the machine in the plan item’s name, never guessing between two', () => {
    expect(machineInName('Bike')).toBe('Bike');
    expect(machineInName('easy bike (Zone 2)')).toBe('Bike');
    expect(machineInName('Incline treadmill walk')).toBe('Incline walk');
    expect(machineInName('Rowing')).toBe('Rower');
    expect(machineInName('Bike or elliptical')).toBeNull();
    expect(machineInName('Easy cardio')).toBeNull();
    expect(machineInName('ski erg', ['Ski Erg'])).toBe('Ski Erg');
    expect(tidyMachine('  stair  STEPPER ')).toBe('Stair stepper');
  });

  it('defaults to the name, else the machine last used for that item (ticked ones only)', () => {
    const past = [
      session('2027-01-04T17:00', [{ name: 'Easy cardio', machine: 'Elliptical' }]),
      session('2027-01-11T17:00', [{ name: 'easy  Cardio', machine: 'Rower' }]),
      session('2027-01-18T17:00', [
        { name: 'Easy cardio', machine: 'Treadmill', done: false },
        { name: 'Bike', machine: 'Elliptical' },
      ]),
    ];
    expect(defaultMachine('Easy cardio', past)).toBe('Rower');
    expect(defaultMachine('Bike', past)).toBe('Bike');
    expect(defaultMachine('Warm-up', past)).toBeNull();
  });

  it('remembers custom names, newest first, once per spelling', () => {
    expect(customMachines([session('2027-01-04', [{ machine: 'ski erg' }, { machine: 'Bike' }]), session('2027-01-05', [{ machine: 'Jacobs ladder' }, { machine: 'Ski Erg' }])])).toEqual(['Jacobs ladder', 'Ski Erg']);
  });

  it('saves minutes and machine, uses them next time, and exports them', async () => {
    await importProgram(db, { rows: parseProgramCsv(CSV).rows, csv: CSV, name: 'Plan', startDate: '2027-01-04' });
    const p = (await activeProgram(db))!;
    const id = await startSession(db, p, 1, at('2027-01-04T17:00:00-07:00'));
    const items = async (i: number) => (await loadSession(db, i))!.session.items;
    let [, bike, easy] = await items(id);
    expect(bike).toMatchObject({ actualMin: 30, machine: 'Bike' });
    expect(easy).toMatchObject({ actualMin: 10, machine: null });
    await setTimed(db, id, bike.id, { actualMin: 25 });
    await setTimed(db, id, easy.id, { machine: 'Ski erg' });
    await setItemDone(db, id, bike.id, true);
    await setItemDone(db, id, easy.id, true);
    await finishSession(db, id, at('2027-01-04T18:00:00-07:00'));
    [, bike, easy] = await items(id);
    expect(bike).toMatchObject({ actualMin: 25, minutes: 30, done: true }); // the plan's minutes stay

    const sessions = await db.workoutSessions.toArray();
    expect(timedText(sessions[0])).toBe('Bike 25 min · Ski erg 10 min');
    const s = sessionsCsv(sessions, []).split('\r\n');
    expect(s[0]).toMatch(/,cardio,stretch$/);
    expect(s[1]).toMatch(/,Bike 25 min; Ski erg 10 min,$/);
    const rows = setsCsv(sessions, await db.workoutSets.toArray()).split('\r\n');
    expect(rows[0]).toMatch(/,minutes,machine$/);
    expect(rows.slice(1, 3)).toEqual(['2027-01-04,2027-01-04 17:00,Leg Day 1,Bike,,,,,min,,,no,0,,25,Bike', '2027-01-04,2027-01-04 17:00,Leg Day 1,Easy cardio,,,,,min,,,no,0,,10,Ski erg']);
    const back = await migrateBackup(parseBackup(backupToJson(await createBackup(db))));
    expect(back.workoutSessions).toEqual(sessions);

    const next = await startSession(db, p, 1, at('2027-01-11T17:00:00-07:00'));
    expect((await items(next)).slice(1).map((i) => [i.machine, i.actualMin])).toEqual([
      ['Bike', 30],
      ['Ski erg', 10],
    ]);
  });

  it('blank minutes stay blank; sessions from before D83 show the plan’s', () => {
    expect(actualMinutes({ minutes: 30, actualMin: null })).toBeNull();
    expect(actualMinutes({ minutes: 30 })).toBe(30);
    expect(timedText(session('2027-01-04', [{ name: 'Bike', minutes: 30 }]))).toBe('Bike 30 min');
  });
});

describe('stretch items (D87)', () => {
  const STRETCH = [
    ...CSV.split('\n').slice(0, 3),
    'stretch,1,1-4,Mon,Leg Day 1,4,After-lift stretch,,,,,,,,,,6,,,,',
    'stretch,1,1-4,Mon,Leg Day 1,5,Full routine,,,,,,,,,,15,,,,',
  ].join('\n');

  it('saves the minutes done, shows and exports ticked ones only, and starts from the plan again next time', async () => {
    await importProgram(db, { rows: parseProgramCsv(STRETCH).rows, csv: STRETCH, name: 'Plan', startDate: '2027-01-04' });
    const p = (await activeProgram(db))!;
    const id = await startSession(db, p, 1, at('2027-01-04T17:00:00-07:00'));
    const items = async (i: number) => (await loadSession(db, i))!.session.items.slice(1);
    const [bike, after, full] = await items(id);
    expect([after.actualMin, full.actualMin]).toEqual([6, 15]);
    expect(after).not.toHaveProperty('machine');
    await setTimed(db, id, bike.id, { actualMin: 25 });
    await setTimed(db, id, after.id, { actualMin: 4 });
    await setTimed(db, id, full.id, { actualMin: 9 }); // changed but never ticked
    await setItemDone(db, id, bike.id, true);
    await setItemDone(db, id, after.id, true);
    await finishSession(db, id, at('2027-01-04T18:00:00-07:00'));

    const sessions = await db.workoutSessions.toArray();
    expect(sessions[0].items[2]).toMatchObject({ actualMin: 4, minutes: 6, done: true });
    expect(timedText(sessions[0])).toBe('Bike 25 min · After-lift stretch 4 min');
    expect(sessionsCsv(sessions, []).split('\r\n')[1]).toMatch(/,Bike 25 min,After-lift stretch 4 min$/);
    expect(setsCsv(sessions, await db.workoutSets.toArray()).split('\r\n').filter(Boolean).slice(1)).toEqual([
      '2027-01-04,2027-01-04 17:00,Leg Day 1,Bike,,,,,min,,,no,0,,25,Bike',
      '2027-01-04,2027-01-04 17:00,Leg Day 1,After-lift stretch,,,,,min,,,no,0,,4,',
    ]);
    const back = await migrateBackup(parseBackup(backupToJson(await createBackup(db))));
    expect(back.workoutSessions).toEqual(sessions);

    const next = await startSession(db, p, 1, at('2027-01-11T17:00:00-07:00'));
    expect((await items(next)).map((i) => i.actualMin)).toEqual([30, 6, 15]); // the plan's, not last time's 25 / 4 / 9
  });

  it('a stretch ticked before D87 shows the plan’s minutes; a blank one only its name', () => {
    const s = (i: Partial<SessionItem>) => ({ items: [{ kind: 'stretch', name: 'After-lift stretch', done: true, minutes: 6, ...i }] }) as unknown as WorkoutSession;
    expect(timedText(s({}))).toBe('After-lift stretch 6 min');
    expect(timedText(s({ actualMin: null }))).toBe('After-lift stretch');
    expect(timedText(s({ done: false }))).toBe('');
  });
});

describe('minutes in zones per week (D84)', () => {
  const w = (date: string, hist: Record<number, number> | null, isStrength = false) => ({ labelId: `${date}${isStrength}`, date, startTs: null, isStrength, fit: hist ? { hrSeconds: hist } : null }) as unknown as Workout;
  // Max 185: Z1 93–110, Z2 111–129, Z3 130–147, Z4 148–166, Z5 ≥ 167.
  const workouts = [
    w('2026-12-14', { 80: 600, 100: 300, 120: 1200, 150: 600 }), // Monday
    w('2026-12-20', { 120: 600, 170: 60 }), // Sunday
    w('2026-12-16', { 120: 1800, 135: 120 }, true), // strength
    w('2026-12-17', null),
    w('2026-12-13', { 120: 6000 }), // the Sunday before
    w('2026-12-21', { 120: 6000 }), // the Monday after
  ];
  const manual = [
    { date: '2026-12-18', minutes: 20 },
    { date: '2026-12-21', minutes: 99 },
  ];
  it('counts every workout Monday–Sunday, strength too; the goal is cardio only plus hand-entered', () => {
    const z = weekZones(workouts, '2026-12-17', 185, manual);
    expect(z).toEqual({ from: '2026-12-14', to: '2026-12-20', fit: [5, 60, 2, 10, 1], manualMin: 20, workouts: 4, withHr: 3, goalMin: 50 });
    expect(z.goalMin).toBe(weeklyZone2(workouts, '2026-12-20', 185, 1, manual)[0].minutes); // the Zone 2 card's number
  });
  it('an empty week, and one with only hand-entered minutes', () => {
    expect(weekZones(workouts, '2026-11-04', 185, manual)).toMatchObject({ fit: [0, 0, 0, 0, 0], manualMin: 0, workouts: 0, goalMin: null });
    expect(weekZones([], '2026-12-18', 185, manual)).toMatchObject({ fit: [0, 0, 0, 0, 0], manualMin: 20, goalMin: 20 });
  });
});

describe('weight calculator math (D86)', () => {
  it('works out sums, × and ÷ first', () => {
    const v = (s: string) => evaluate(s);
    expect(v('135+20')).toEqual({ value: 155 });
    expect(v('45+2×45+2×2.5')).toEqual({ value: 140 });
    expect(v('200−45÷2')).toEqual({ value: 177.5 });
    expect(v('90 / 2 * 3 - 5')).toEqual({ value: 130 });
    expect(v('0.1+0.2')).toEqual({ value: 0.3 });
    expect(v('.5+5.')).toEqual({ value: 5.5 });
    expect(v('5−5')).toEqual({ value: 0 });
  });
  it('bad input gives a message, never a number', () => {
    for (const bad of ['', '  ', '135+', '+5', '5++5', '1.2.3', '5÷0', '20−45', 'abc', '5lb', '(5)', '.', '9'.repeat(400)]) expect(evaluate(bad), bad).toHaveProperty('error');
  });
  it('keypad: a digit replaces the box’s weight, an operator adds to it', () => {
    const type = (start: CalcState, keys: string[]) => keys.reduce(pressKey, start).text;
    const box = { text: '135', fresh: true };
    const empty = { text: '', fresh: false };
    expect(type(box, ['+', '2', '0'])).toBe('135+20');
    expect(type(box, ['9', '5'])).toBe('95');
    expect(type(box, ['back'])).toBe('13');
    expect(type(box, ['clear', '5'])).toBe('5');
    expect(type(empty, ['+', '5', '+', '×', '2'])).toBe('5×2'); // no leading operator; the last operator wins
    expect(type(empty, ['.', '5', '.', '5'])).toBe('0.55');
    expect(type(empty, ['0', '0', '5'])).toBe('5');
    expect(type(empty, ['x'])).toBe('');
  });
});

describe('plates (D86)', () => {
  const side = (t: number, bar = 45, plates = DEFAULT_PLATES) => plateBreakdown(t, bar, plates).exact?.perSide;
  it('plates per side, heaviest first', () => {
    expect(side(155)).toEqual([45, 10]);
    expect(side(45)).toEqual([]);
    expect(side(320)).toEqual([45, 45, 45, 2.5]);
    expect(side(95, 35)).toEqual([25, 5]);
    expect(side(80, 25)).toEqual([25, 2.5]);
    expect(platesText([45, 45, 5])).toBe('2 × 45 + 5 each side');
    expect(platesText([])).toBe('just the bar');
  });
  it('the nearest loadable weights when it can’t be loaded', () => {
    expect(plateBreakdown(157, 45, DEFAULT_PLATES)).toEqual({ exact: null, below: { total: 155, perSide: [45, 10] }, above: { total: 160, perSide: [45, 10, 2.5] } });
    expect(plateBreakdown(30, 45, DEFAULT_PLATES)).toEqual({ exact: null, below: null, above: { total: 45, perSide: [] } });
    expect(plateBreakdown(46, 45, DEFAULT_PLATES)).toMatchObject({ below: { total: 45, perSide: [] }, above: { total: 50 } });
  });
  it('uses only the plates there are, even when heaviest-first would miss', () => {
    expect(side(45 + 140, 45, [45, 35])).toEqual([35, 35]);
    expect(plateBreakdown(155, 45, [45, 25])).toMatchObject({ exact: null, below: { total: 145, perSide: [25, 25] }, above: { total: 185, perSide: [45, 25] } });
    expect(plateBreakdown(155, 45, [])).toEqual({ exact: null, below: { total: 45, perSide: [] }, above: null });
    expect(side(47.5, 45, [1.25])).toEqual([1.25]);
  });
  it('agrees with a brute-force check', () => {
    const plates = [35, 10, 7.5];
    const ok = new Set<number>();
    for (let a = 0; a < 6; a++) for (let b = 0; b < 20; b++) for (let c = 0; c < 26; c++) ok.add(45 + 2 * (35 * a + 10 * b + 7.5 * c));
    const sorted = [...ok].sort((x, y) => x - y);
    for (let t = 45; t <= 300; t += 0.5) {
      const r = plateBreakdown(t, 45, plates);
      expect(!!r.exact, String(t)).toBe(ok.has(t));
      if (!r.exact) expect([r.below!.total, r.above!.total]).toEqual([sorted.filter((x) => x < t).at(-1), sorted.find((x) => x > t)]);
      for (const l of [r.exact, r.below, r.above]) if (l) expect(45 + 2 * l.perSide.reduce((x, y) => x + y, 0)).toBe(l.total);
    }
  });
  it('typed weights, saved plates, and the bar per exercise', async () => {
    expect([parseLb('1.25', 100), parseLb('0', 100), parseLb('0', 100, true), parseLb('x', 100), parseLb('101', 100)]).toEqual([1.25, null, 0, null, null]);
    expect(tidyPlates([5, 45, 5, 10])).toEqual([45, 10, 5]);
    expect(await getPlates(db)).toEqual(DEFAULT_PLATES);
    await savePlates(db, [2.5, 45, 1.25]);
    expect(await getPlates(db)).toEqual([45, 2.5, 1.25]);
    expect(defaultBar('EZ-bar curl')).toBe(25);
    expect(await getBar(db, 'Bench press')).toBe(45);
    await saveBar(db, 'Bench  Press', 35);
    expect(await getBar(db, 'bench press')).toBe(35);
    expect(await getBar(db, 'Back squat')).toBe(45);
  });
  it('"lb each" for a pair of dumbbells and one-arm dumbbell work', () => {
    const e = (load: 'dumbbells' | 'dumbbell' | 'barbell', perSide: boolean, exercise = 'X') => weightIsEach({ load, perSide, exercise });
    expect([e('dumbbells', false), e('dumbbell', true), e('dumbbell', false, 'One-arm row'), e('dumbbell', false, 'Goblet squat'), e('barbell', true)]).toEqual([true, true, true, false, false]);
  });
});
