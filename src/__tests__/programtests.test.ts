import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, type Workout } from '../db';
import { backupToJson, createBackup, hasManualData, migrateBackup, parseBackup, previewRows, restoreRows } from '../backup/backup';
import { allCsvFiles, testsCsv } from '../backup/csv';
import { hrefFor, parseHash } from '../router';
import { zone2Between } from '../training/zones';
import { PROGRAM_CSV_FULL_HEADER, PROGRAM_CSV_HEADER, dayPlan, daysOfWeek, parseProgramCsv, programSummary, type TestSpec } from '../workouts/program';
import { activeProgram, finishSession, importProgram, startSession } from '../workouts/store';
import { consistencyOf, saveConsistency, saveTestResult, undoTestSave } from '../workouts/testStore';
import {
  anyDayTests,
  consistencyProgress,
  DEFAULT_CONSISTENCY,
  goalsMet,
  gymDaysByWeek,
  mmSs,
  nextTest,
  parseMmSs,
  parseTestValue,
  programTests,
  programWeekRange,
  scheduleText,
  testDate,
  testsForDay,
  testStatus,
  testTarget,
  testValueText,
} from '../workouts/tests';

if (typeof globalThis.localStorage === 'undefined') {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}

const HEADER = PROGRAM_CSV_FULL_HEADER.join(',');
/** A test row: the existing columns phase, weeks, weekday, name, notes + the 7 test columns. */
function test(phase: string, weeks: string, weekday: string, name: string, notes: string, ...t: string[]) {
  const f = Array(28).fill('');
  f[0] = 'test';
  f[1] = phase;
  f[2] = weeks;
  f[3] = weekday.includes(',') ? `"${weekday}"` : weekday;
  f[6] = name;
  f[20] = notes.includes(',') || notes.includes(';') ? `"${notes}"` : notes;
  t.forEach((v, i) => (f[21 + i] = v));
  return f.join(',');
}
const EX = 'exercise,1,1-12,Mon,Leg Day 1,1,Back squat,3,6,8,reps,no,barbell,,10,,,,,,';
const EX_THU = 'exercise,1,1-12,Thu,Leg Day 2,1,Deadlift,3,5,5,reps,no,barbell,,10,,,,,,';
const PLAN = [
  HEADER,
  EX,
  EX_THU,
  test('1', '2', 'Mon', 'Heavy 5 squat', '1 rep left; first exercise of the day', 'squat5', 'baseline', 'lb', 'higher', 'pct', '10', '15'),
  test('3', '12', 'Thu', 'Heavy 5 squat', '', 'squat5', 'retest', 'lb', 'higher', 'pct', '10', '15'),
  test('1', '1', '', 'Toe reach', 'Straight legs; inches past toes, negative if short', 'toe', 'baseline', 'in', 'higher', 'abs', '2', '2'),
  test('1', '2', 'Wed', '2000 m row', '', 'row2k', 'baseline', 'time', 'lower', 'pct', '5', '5'),
  test('1', '1', '', 'Toe-touch hold 30 s', '', 'toehold', 'baseline', 'yesno', 'higher', 'yes', '', ''),
].join('\n');
const START = '2027-01-04'; // a Monday

const spec = (s: Partial<TestSpec>): TestSpec => ({ key: 'k', role: 'baseline', measure: 'lb', better: 'higher', goalType: 'pct', goalLow: 10, goalHigh: 15, ...s });

describe('program CSV: test rows (D80)', () => {
  it('reads test rows with the new columns', () => {
    const p = parseProgramCsv(PLAN);
    expect(p.error).toBeUndefined();
    expect(p.bad).toEqual([]);
    expect(p.rows).toHaveLength(7);
    const squat = p.rows[2];
    expect(squat).toMatchObject({ kind: 'test', phase: '1', weekFrom: 2, weekTo: 2, weekdays: [1], name: 'Heavy 5 squat', notes: '1 rep left; first exercise of the day' });
    expect(squat.test).toEqual({ key: 'squat5', role: 'baseline', measure: 'lb', better: 'higher', goalType: 'pct', goalLow: 10, goalHigh: 15 });
    expect(p.rows[3].test).toMatchObject({ role: 'retest' });
    expect(p.rows[4]).toMatchObject({ weekdays: [], weekFrom: 1 });
    expect(p.rows[4].test).toMatchObject({ measure: 'in', goalType: 'abs', goalLow: 2, goalHigh: 2 });
    expect(p.rows[5].test).toMatchObject({ measure: 'time', better: 'lower' });
    expect(p.rows[6].test).toMatchObject({ measure: 'yesno', goalType: 'yes', goalLow: null, goalHigh: null });
    expect(programSummary(p.rows)).toMatchObject({ tests: 4, days: 2, exercises: 2, weeks: 12 });
  });

  it('tests are not workout items: days and day plans ignore them', () => {
    const { rows } = parseProgramCsv(PLAN);
    expect(daysOfWeek(rows, 1).map((d) => d.weekday)).toEqual([1, 4]); // no Wednesday from the row test
    expect(dayPlan(rows, 2, 1)!.rows.map((r) => r.name)).toEqual(['Back squat']);
    expect(dayPlan(rows, 2, 3)).toBeNull();
  });

  it('old program files without the test columns still import', () => {
    const old = [PROGRAM_CSV_HEADER.join(','), EX].join('\n');
    const p = parseProgramCsv(old);
    expect(p.error).toBeUndefined();
    expect(p.bad).toEqual([]);
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0].test).toBeUndefined();
    // …but a test row in such a file says what's missing.
    const t = parseProgramCsv([PROGRAM_CSV_HEADER.join(','), EX, 'test,1,2,Mon,,,Squat,,,,,,,,,,,,,,'].join('\n'));
    expect(t.bad[0].reasons[0]).toMatch(/test rows need the columns test_key,test_role/);
  });

  it('lists every problem of a test row, and pairs that don\u2019t fit', () => {
    const p = parseProgramCsv(
      [
        HEADER,
        test('1', '1', 'Mon,Tue', '', '', '', 'first', 'kg', 'up', 'lots', 'x', ''),
        test('1', '1', '', 'Hold', '', 'h', 'baseline', 'yesno', '', 'pct', '5', ''),
        test('1', '1', '', 'Row', '', 'r', 'baseline', 'time', 'lower', 'pct', '10', '5'),
        test('1', '1', '', 'Beat it', '', 'b', 'baseline', 'reps', 'higher', 'beat', '3', ''),
        test('3', '12', 'Thu', 'Lonely retest', '', 'nobase', 'retest', 'lb', 'higher', 'pct', '10', '15'),
        test('1', '4', 'Mon', 'Squat', '', 'sq', 'baseline', 'lb', 'higher', 'pct', '10', '15'),
        test('1', '2', 'Mon', 'Squat again', '', 'sq', 'baseline', 'lb', 'higher', 'pct', '10', '15'),
        test('1', '1', 'Thu', 'Squat retest', '', 'sq', 'retest', 'lb', 'higher', 'abs', '10', ''),
      ].join('\n'),
    );
    const by = (line: number) => p.bad.find((b) => b.line === line)?.reasons ?? [];
    expect(by(2)).toEqual([
      'a test row can name one weekday (blank = any day that week)',
      'no name',
      'no test_key',
      'test_role "first" should be baseline or retest',
      'unknown measure "kg" (use lb, reps, m, time, in, yesno)',
      'better "up" should be higher or lower',
      'goal_type "lots" should be pct, abs, beat or yes',
    ]);
    expect(by(3)).toEqual(['measure yesno needs goal_type yes']);
    expect(by(4)).toEqual(['goal_low 10 is above goal_high 5']);
    expect(by(5)).toEqual(['goal_type beat takes no goal_low / goal_high']);
    expect(by(6)).toEqual(['a retest needs a baseline row with test_key "nobase"']);
    expect(by(8)).toEqual(['test_key "sq" already has a baseline (line 7)']);
    expect(by(9)[0]).toMatch(/differ from the baseline \(line 7\)/);
    expect(by(9)[1]).toMatch(/comes before the baseline/);
    expect(p.rows.map((r) => r.line)).toEqual([7]);
  });
});

describe('values', () => {
  it('mm:ss', () => {
    expect(parseMmSs('7:36')).toBe(456);
    expect(parseMmSs('07:05')).toBe(425);
    expect(parseMmSs('1:02:03')).toBe(3723);
    expect(parseMmSs('7:36.4')).toBeCloseTo(456.4);
    expect(parseMmSs('7:60')).toBeNull();
    expect(parseMmSs('1:60:00')).toBeNull();
    expect(parseMmSs('456')).toBeNull();
    expect(parseMmSs('7.36')).toBeNull();
    expect(mmSs(456)).toBe('7:36');
    expect(mmSs(425)).toBe('7:05');
    expect(mmSs(3723)).toBe('1:02:03');
    expect(mmSs(456.4)).toBe('7:36.4');
  });

  it('negative and decimal inches, and the other measures', () => {
    expect(parseTestValue('in', '-1.5')).toEqual({ value: -1.5 });
    expect(parseTestValue('in', '−2')).toEqual({ value: -2 });
    expect(parseTestValue('in', '.5')).toEqual({ value: 0.5 });
    expect(parseTestValue('in', '3')).toEqual({ value: 3 });
    expect(parseTestValue('in', '--1')).toHaveProperty('error');
    expect(parseTestValue('lb', '-5')).toHaveProperty('error');
    expect(parseTestValue('lb', '227.5')).toEqual({ value: 227.5 });
    expect(parseTestValue('m', '2,000')).toEqual({ value: 2000 });
    expect(parseTestValue('reps', '12')).toEqual({ value: 12 });
    expect(parseTestValue('reps', '12.5')).toEqual({ error: 'Reps are a whole number.' });
    expect(parseTestValue('time', '7:36')).toEqual({ value: 456 });
    expect(parseTestValue('time', '7m36')).toHaveProperty('error');
    expect(parseTestValue('yesno', 'Yes')).toEqual({ value: 1 });
    expect(parseTestValue('yesno', 'no')).toEqual({ value: 0 });
    expect(parseTestValue('lb', '')).toEqual({ error: 'Type the result.' });
    expect(testValueText('in', -1.5)).toBe('−1.5 in');
    expect(testValueText('m', 2000)).toBe('2,000 m');
    expect(testValueText('time', 456)).toBe('7:36');
    expect(testValueText('yesno', 1)).toBe('Yes');
  });
});

describe('targets and status', () => {
  it('pct, higher: 225 lb +10–15%', () => {
    const t = testTarget(spec({}), 225)!;
    expect(t).toMatchObject({ need: 247.5, low: 247.5, high: 258.8 });
    expect(t.text).toBe('247.5–258.8 lb (+10–15%)');
    expect(testStatus(spec({}), 225, 247.5)).toBe('met');
    expect(testStatus(spec({}), 225, 245)).toBe('notMet');
    expect(testStatus(spec({}), 225, 265)).toBe('met'); // above the range still counts
  });

  it('pct, lower: a 2k row 5% faster', () => {
    const s = spec({ measure: 'time', better: 'lower', goalLow: 5, goalHigh: 5 });
    const t = testTarget(s, 480)!; // 8:00
    expect(t.need).toBe(456);
    expect(t.text).toBe('7:36 (5% faster)');
    expect(testStatus(s, 480, 456)).toBe('met');
    expect(testStatus(s, 480, 450)).toBe('met');
    expect(testStatus(s, 480, 457)).toBe('notMet');
    const r = testTarget(spec({ measure: 'time', better: 'lower', goalLow: 5, goalHigh: 10 }), 480)!;
    expect([r.low, r.high, r.need]).toEqual([432, 456, 456]);
    expect(r.text).toBe('7:12–7:36 (5–10% faster)');
  });

  it('abs, higher and lower, with negative inches', () => {
    const toe = spec({ measure: 'in', goalType: 'abs', goalLow: 2, goalHigh: 2 });
    expect(testTarget(toe, -1.5)!.text).toBe('0.5 in (+2 in)');
    expect(testStatus(toe, -1.5, 0.5)).toBe('met');
    expect(testStatus(toe, -1.5, 0)).toBe('notMet');
    const pct = spec({ measure: 'in', goalLow: 50, goalHigh: 50 });
    expect(testTarget(pct, -2)!.need).toBe(-1); // percent of the baseline's size, toward better
    const lower = spec({ measure: 'time', better: 'lower', goalType: 'abs', goalLow: 10, goalHigh: 20 });
    expect(testTarget(lower, 480)!.text).toBe('7:40–7:50 (10–20 s faster)');
    expect(testStatus(lower, 480, 470)).toBe('met');
    expect(testStatus(lower, 480, 471)).toBe('notMet');
    const reps = spec({ measure: 'reps', goalType: 'abs', goalLow: 2, goalHigh: 4 });
    expect(testTarget(reps, 8)!.text).toBe('10–12 reps (+2–4 reps)');
  });

  it('beat: any improvement, either way', () => {
    const up = spec({ goalType: 'beat', goalLow: null, goalHigh: null });
    expect(testTarget(up, 225)!.text).toBe('over 225 lb');
    expect(testStatus(up, 225, 225)).toBe('notMet');
    expect(testStatus(up, 225, 225.5)).toBe('met');
    const down = spec({ measure: 'time', better: 'lower', goalType: 'beat', goalLow: null, goalHigh: null });
    expect(testTarget(down, 480)!.text).toBe('under 8:00');
    expect(testStatus(down, 480, 479)).toBe('met');
    expect(testStatus(down, 480, 480)).toBe('notMet');
  });

  it('yes: the retest must be Yes', () => {
    const y = spec({ measure: 'yesno', goalType: 'yes', goalLow: null, goalHigh: null });
    expect(testTarget(y, null)!.text).toBe('Yes');
    expect(testStatus(y, null, null)).toBe('waiting');
    expect(testStatus(y, 0, null)).toBe('set');
    expect(testStatus(y, 0, 1)).toBe('met');
    expect(testStatus(y, 0, 0)).toBe('notMet');
  });

  it('waiting for baseline → target set', () => {
    expect(testTarget(spec({}), null)).toBeNull();
    expect(testStatus(spec({}), null, null)).toBe('waiting');
    expect(testStatus(spec({}), null, 250)).toBe('waiting');
    expect(testStatus(spec({}), 225, null)).toBe('set');
  });
});

describe('where tests show', () => {
  const { rows } = parseProgramCsv(PLAN);

  it('weekday tests on their day of their program week, never before the start date', () => {
    expect(testDate(START, 2, 1)).toBe('2027-01-11');
    expect(testDate(START, 12, 4)).toBe('2027-03-25');
    expect(testsForDay(rows, START, '2027-01-11', 1, 2).map((r) => r.name)).toEqual(['Heavy 5 squat']);
    expect(testsForDay(rows, START, '2027-01-04', 1, 1)).toEqual([]);
    expect(testsForDay(rows, START, '2027-03-25', 4, 12).map((r) => r.test!.role)).toEqual(['retest']);
    // Trying week 2 before the program starts: no test cards.
    expect(testsForDay(rows, START, '2027-01-02', 1, 2)).toEqual([]);
    // Weeks after the plan's last week don't repeat its tests.
    expect(testsForDay(rows, START, '2027-04-01', 4, 13)).toEqual([]);
  });

  it('any-day tests show during their week only', () => {
    expect(anyDayTests(rows, START, '2027-01-03')).toEqual([]); // before the start
    expect(anyDayTests(rows, START, '2027-01-04').map((r) => r.name)).toEqual(['Toe reach', 'Toe-touch hold 30 s']);
    expect(anyDayTests(rows, START, '2027-01-10').map((r) => r.name)).toEqual(['Toe reach', 'Toe-touch hold 30 s']);
    expect(anyDayTests(rows, START, '2027-01-11')).toEqual([]); // week 2
    const multi = parseProgramCsv([HEADER, test('1', '2-3', '', 'Plank', '', 'pl', 'baseline', 'time', 'higher', 'beat', '', '')].join('\n')).rows;
    expect(anyDayTests(multi, START, '2027-01-08')).toEqual([]);
    expect(anyDayTests(multi, START, '2027-01-12')).toHaveLength(1);
    expect(anyDayTests(multi, START, '2027-01-24')).toHaveLength(1);
    expect(anyDayTests(multi, START, '2027-01-25')).toEqual([]);
    expect(scheduleText(multi[0], START)).toBe('Weeks 2–3 · any day');
  });

  it('next test and goals met', () => {
    const results: { testKey: string; role: 'baseline' | 'retest'; value: number; date: string }[] = [];
    expect(nextTest(rows, START, '2027-01-02', results)).toMatchObject({ date: '2027-01-04', text: 'week 1' });
    results.push({ testKey: 'toe', role: 'baseline', value: -1, date: '2027-01-05' }, { testKey: 'toehold', role: 'baseline', value: 0, date: '2027-01-05' });
    expect(nextTest(rows, START, '2027-01-05', results)).toMatchObject({ date: '2027-01-11', text: 'Mon Jan 11' });
    expect(nextTest(rows, START, '2027-01-05', results)!.row.name).toBe('Heavy 5 squat');
    const tests = programTests(rows);
    expect(tests.map((t) => t.key)).toEqual(['squat5', 'toe', 'row2k', 'toehold']);
    expect(tests[0].retest?.weekFrom).toBe(12);
    expect(goalsMet(tests, results)).toEqual({ met: 0, total: 4 });
    results.push({ testKey: 'squat5', role: 'baseline', value: 225, date: '2027-01-11' }, { testKey: 'squat5', role: 'retest', value: 250, date: '2027-03-25' });
    expect(goalsMet(tests, results)).toEqual({ met: 1, total: 4 });
  });
});

describe('consistency', () => {
  const sessions = (dates: string[], status = 'done') => dates.map((date) => ({ date, status }));

  it('gym days per program week; pre-start workouts count in no week', () => {
    const s = sessions(['2026-12-30', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-04', '2027-01-05', '2027-01-07', '2027-01-08', '2027-01-12']);
    s.push({ date: '2027-01-13', status: 'active' }); // in progress: not a gym day yet
    const weeks = gymDaysByWeek(s, START, 12, '2027-01-13');
    expect(weeks[0]).toMatchObject({ week: 1, from: '2027-01-04', to: '2027-01-10', gymDays: 4, future: false, current: false });
    expect(weeks[1]).toMatchObject({ week: 2, gymDays: 1, current: true });
    expect(weeks[2]).toMatchObject({ gymDays: 0, future: true });
    expect(weeks.reduce((t, w) => t + w.gymDays, 0)).toBe(5);
    const p = consistencyProgress(weeks, DEFAULT_CONSISTENCY, '2027-01-13');
    expect(p).toMatchObject({ met: 1, sofar: 2, left: 11, reachable: true, done: false });
  });

  it('counts the goal "4+ days in at least 10 of 12 weeks"', () => {
    const dates: string[] = [];
    for (let w = 1; w <= 12; w++) {
      const { from } = programWeekRange(START, w);
      const n = w <= 9 ? 4 : w === 10 ? 3 : 5;
      for (let d = 0; d < n; d++) dates.push(new Date(Date.parse(from + 'T12:00:00Z') + d * 86400000).toISOString().slice(0, 10));
    }
    const end = '2027-04-01';
    const weeks = gymDaysByWeek(sessions(dates), START, 12, end);
    const p = consistencyProgress(weeks, DEFAULT_CONSISTENCY, end);
    expect(p).toMatchObject({ met: 11, sofar: 12, done: true });
    // Three missed weeks by week 3 of 12: 10 can't be reached any more.
    const early = gymDaysByWeek(sessions([]), START, 12, '2027-01-25');
    expect(consistencyProgress(early, DEFAULT_CONSISTENCY, '2027-01-25')).toMatchObject({ met: 0, sofar: 4, left: 9, reachable: false });
  });

  it('Zone 2 minutes between two dates, from the existing zone math', () => {
    const w = (labelId: string, date: string, hr: Record<number, number>, isStrength = false) =>
      ({ labelId, date, start: `${date}T08:00:00-07:00`, isStrength, fit: { hrSeconds: hr } }) as unknown as Workout;
    const max = 200; // zone 2 = 120–139 bpm
    const list = [w('1', '2027-01-03', { 125: 600 }), w('2', '2027-01-05', { 125: 3600, 150: 600 }), w('3', '2027-01-06', { 130: 1200 }, true), w('4', '2027-01-07', {})];
    delete (list[3] as { fit?: unknown }).fit;
    expect(zone2Between(list, '2027-01-04', '2027-01-10', max)).toEqual({ minutes: 60, workouts: 2, withHr: 1, manualMin: 0 });
    expect(zone2Between(list, '2027-01-11', '2027-01-17', max)).toEqual({ minutes: null, workouts: 0, withHr: 0, manualMin: 0 });
  });
});

describe('store, backup and tests.csv', () => {
  let db: HealthDB;
  let n = 0;
  beforeEach(async () => {
    db = new HealthDB(`programtests-${n++}`);
    await db.open();
    localStorage.clear();
  });

  async function program() {
    const { rows } = parseProgramCsv(PLAN);
    await importProgram(db, { rows, csv: PLAN, name: 'Plan v1', startDate: START });
    return (await activeProgram(db))!;
  }

  it('saves one result per test and role (replacing), Undo puts the old one back, and none count as lb lifted', async () => {
    const p = await program();
    const first = await saveTestResult(db, { programId: p.id!, testKey: 'Squat5', role: 'baseline', name: 'Heavy 5 squat', measure: 'lb', value: 225, at: '2027-01-11T17:10:00-07:00' }, new Date('2027-01-11T17:10:00-07:00'));
    expect(first.before).toBeNull();
    const second = await saveTestResult(db, { programId: p.id!, testKey: 'squat5', role: 'baseline', name: 'Heavy 5 squat', measure: 'lb', value: 230, at: '2027-01-11T17:20:00-07:00' });
    expect(second.id).toBe(first.id);
    expect(second.before?.value).toBe(225);
    const rows = await db.testResults.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ testKey: 'squat5', value: 230, date: '2027-01-11', source: 'manual', sessionId: null });
    await undoTestSave(db, second.id, second.before);
    expect((await db.testResults.get(first.id))!.value).toBe(225);
    expect(await db.workoutSets.count()).toBe(0);
    expect(await hasManualData(db)).toBe(true);
  });

  it('consistency goals live on the program and are editable', async () => {
    const p = await program();
    expect(consistencyOf(p)).toEqual(DEFAULT_CONSISTENCY);
    await saveConsistency(db, p.id!, { daysPerWeek: 3, weeksNeeded: 8, zone2Min: 150 });
    expect(consistencyOf(await db.programs.get(p.id!))).toEqual({ daysPerWeek: 3, weeksNeeded: 8, zone2Min: 150 });
  });

  it('a workout before the start date is kept but is no gym day', async () => {
    const p = await program();
    const id = await startSession(db, p, 1, new Date('2027-01-02T10:00:00-07:00'));
    await finishSession(db, id, new Date('2027-01-02T11:00:00-07:00'));
    const sessions = await db.workoutSessions.toArray();
    expect(sessions).toHaveLength(1);
    expect(gymDaysByWeek(sessions, p.startDate, 12, '2027-01-05').every((w) => w.gymDays === 0)).toBe(true);
  });

  it('backup round trip, tests.csv, and an older (v16) backup restores with no results', async () => {
    const p = await program();
    await saveTestResult(db, { programId: p.id!, testKey: 'squat5', role: 'baseline', name: 'Heavy 5 squat', measure: 'lb', value: 225, at: '2027-01-11T17:10:00-07:00' });
    await saveTestResult(db, { programId: p.id!, testKey: 'row2k', role: 'baseline', name: '2000 m row', measure: 'time', value: 456, at: '2027-01-13T07:00:00-07:00', sessionId: 4 });
    await saveTestResult(db, { programId: p.id!, testKey: 'toe', role: 'baseline', name: 'Toe reach', measure: 'in', value: -1.5, at: '2027-01-05T07:00:00-07:00' });
    await saveTestResult(db, { programId: p.id!, testKey: 'toehold', role: 'baseline', name: 'Toe-touch hold 30 s', measure: 'yesno', value: 0, at: '2027-01-05T07:05:00-07:00' });
    await saveConsistency(db, p.id!, { daysPerWeek: 3, weeksNeeded: 9, zone2Min: 100 });

    const b = await createBackup(db, new Date('2027-01-14T08:00:00Z'));
    expect(b.tables.testResults).toHaveLength(4);
    const rows = await migrateBackup(parseBackup(backupToJson(b)));
    const fresh = new HealthDB(`programtests-restore-${n++}`);
    await fresh.open();
    await restoreRows(fresh, rows, b.exportedAt);
    expect(await fresh.testResults.toArray()).toEqual(await db.testResults.toArray());
    expect(await fresh.programs.toArray()).toEqual(await db.programs.toArray());
    expect(previewRows(rows).find((r) => r.table === 'testResults')).toMatchObject({ label: 'Program test results', count: 4, from: '2027-01-05', to: '2027-01-13' });
    fresh.close();

    const old = { ...b, schemaVersion: 16, tables: Object.fromEntries(Object.entries(b.tables).filter(([k]) => !['testResults', 'manualWorkouts', 'linkDismissals', 'savedMeals'].includes(k))) };
    const oldRows = await migrateBackup(parseBackup(JSON.stringify(old)));
    expect(oldRows.testResults).toEqual([]);
    expect(oldRows.programs).toHaveLength(1);

    const csv = testsCsv(await db.testResults.toArray(), await db.programs.toArray()).split('\r\n');
    expect(csv[0].replace(/^\uFEFF/, '')).toBe('date,time,program,test,test_key,role,measure,result,value');
    expect(csv.slice(1, 5)).toEqual([
      '2027-01-05,2027-01-05 07:00,Plan v1,Toe reach,toe,baseline,in,-1.5 in,-1.5',
      '2027-01-05,2027-01-05 07:05,Plan v1,Toe-touch hold 30 s,toehold,baseline,yesno,No,0',
      '2027-01-11,2027-01-11 17:10,Plan v1,Heavy 5 squat,squat5,baseline,lb,225 lb,225',
      '2027-01-13,2027-01-13 07:00,Plan v1,2000 m row,row2k,baseline,time,7:36,456',
    ]);
    expect(allCsvFiles({ water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [] }).map((f) => f.name)).toContain('tests.csv');
  });
});

describe('route', () => {
  it('Training goals lives in Training', () => {
    expect(parseHash('#/training/program/goals').page).toEqual({ name: 'trainingGoals' });
    expect(hrefFor(parseHash('#/training/program/goals'))).toBe('#/training/program/goals');
  });
});
