// Program tests and goal progress (D80), pure: result parsing and display per measure, the target
// from a baseline (pct / abs / beat / yes, higher or lower is better), status, where tests show
// (a weekday in a program week, or any day that week), and consistency per program week (gym days,
// Zone 2 minutes). Program weeks start on the program's start date; nothing before it counts.
import { addDays } from '../weight/weight';
import { weekNumber, weekdayOf, WEEKDAY_SHORT, type PlanRow, type TestMeasure, type TestSpec } from './program';

// ---- values

/** "7:36" / "1:02:03" / "7:36.4" → seconds; null when it isn't mm:ss. */
export function parseMmSs(text: string): number | null {
  const m = text.trim().match(/^(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (!m) return null;
  const h = m[1] != null ? Number(m[1]) : 0;
  const min = Number(m[2]);
  const sec = Number(m[3]);
  if (sec >= 60 || (m[1] != null && min >= 60)) return null;
  return h * 3600 + min * 60 + sec;
}

/** Seconds → "7:36", "1:02:03", "7:36.4". */
export function mmSs(totalSec: number): string {
  const neg = totalSec < 0;
  let t = Math.round(Math.abs(totalSec) * 10) / 10;
  const h = Math.floor(t / 3600);
  t -= h * 3600;
  const m = Math.floor(t / 60);
  const s = Math.round((t - m * 60) * 10) / 10;
  const ss = (s < 10 ? '0' : '') + (Number.isInteger(s) ? String(s) : s.toFixed(1));
  return `${neg ? '−' : ''}${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${ss}`;
}

export const MEASURE_UNIT: Record<TestMeasure, string> = { lb: 'lb', reps: 'reps', m: 'm', time: '', in: 'in', yesno: '' };

/** What the result box asks for. */
export const MEASURE_HINT: Record<TestMeasure, string> = {
  lb: 'lb',
  reps: 'reps',
  m: 'meters',
  time: 'mm:ss',
  in: 'inches (negative if short)',
  yesno: '',
};

/** A typed result → its number (time: seconds; yes = 1, no = 0), or what's wrong. */
export function parseTestValue(measure: TestMeasure, text: string): { value: number } | { error: string } {
  const t = text.trim().replace(/,/g, '').replace(/^−/, '-');
  if (measure === 'yesno') {
    const y = t.toLowerCase();
    if (y === 'yes' || y === 'y') return { value: 1 };
    if (y === 'no' || y === 'n') return { value: 0 };
    return { error: 'Pick Yes or No.' };
  }
  if (!t) return { error: 'Type the result.' };
  if (measure === 'time') {
    const s = parseMmSs(t);
    return s == null || s <= 0 ? { error: 'Type the time as mm:ss, like 7:36.' } : { value: s };
  }
  if (measure === 'in') return /^-?(\d+(\.\d*)?|\.\d+)$/.test(t) ? { value: Number(t) } : { error: 'Type inches, like 2.5 or -1.5.' };
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return { error: `Type a number of ${MEASURE_HINT[measure]}.` };
  const v = Number(t);
  if (measure === 'reps' && !Number.isInteger(v)) return { error: 'Reps are a whole number.' };
  return { value: v };
}

const num = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return (r < 0 ? '−' : '') + Math.abs(r).toLocaleString('en-US', { maximumFractionDigits: 1 });
};

/** Just the number as typed back ("7:36", "-1.5", "Yes"), for an edit box. */
export function testValueInput(measure: TestMeasure, value: number): string {
  if (measure === 'yesno') return value ? 'Yes' : 'No';
  if (measure === 'time') return mmSs(value);
  return String(Math.round(value * 10) / 10);
}

/** "225 lb", "12 reps", "2,000 m", "7:36", "−1.5 in", "Yes". */
export function testValueText(measure: TestMeasure, value: number): string {
  if (measure === 'yesno') return value ? 'Yes' : 'No';
  if (measure === 'time') return mmSs(value);
  return `${num(value)} ${MEASURE_UNIT[measure]}`;
}

// ---- target and status

export interface TestTarget {
  /** Met when the retest reaches this (higher: ≥, lower: ≤). null for yes. */
  need: number | null;
  /** The range shown (low ≤ high), rounded like the measure. */
  low: number | null;
  high: number | null;
  /** beat: strictly better than the baseline. */
  strict: boolean;
  text: string;
}

/** Rounded like it's shown: time to the second, reps whole, others 0.1. */
export function roundFor(measure: TestMeasure, v: number): number {
  if (measure === 'time' || measure === 'reps') return Math.round(v);
  return Math.round(v * 10) / 10;
}

const span = (m: TestMeasure, a: number, b: number) => (a === b ? testValueText(m, a) : m === 'time' ? `${mmSs(a)}–${mmSs(b)}` : `${num(a)}–${num(b)} ${MEASURE_UNIT[m]}`.trim());
const range = (lo: number, hi: number, unit: string) => `${num(lo)}${hi !== lo ? `–${num(hi)}` : ''}${unit}`;

/**
 * The target from a baseline. pct: improve by goalLow–goalHigh percent (of the baseline's size);
 * abs: by goalLow–goalHigh units (time: seconds); beat: any improvement; yes: the retest is Yes.
 * "Lower is better" targets go down (a 2k row 5% faster = 5% less time).
 */
export function testTarget(spec: TestSpec, baseline: number | null): TestTarget | null {
  const m = spec.measure;
  if (spec.goalType === 'yes') return { need: null, low: null, high: null, strict: false, text: 'Yes' };
  if (baseline == null) return null;
  const sign = spec.better === 'lower' ? -1 : 1;
  if (spec.goalType === 'beat')
    return { need: baseline, low: null, high: null, strict: true, text: `${spec.better === 'lower' ? 'under' : 'over'} ${testValueText(m, baseline)}` };
  const lo = spec.goalLow ?? 0;
  const hi = spec.goalHigh ?? lo;
  const by = (amount: number) => roundFor(m, baseline + sign * (spec.goalType === 'pct' ? (Math.abs(baseline) * amount) / 100 : amount));
  const a = by(lo);
  const b = by(hi);
  const [low, high] = a <= b ? [a, b] : [b, a];
  const unit = spec.goalType === 'pct' ? '%' : m === 'time' ? ' s' : ` ${MEASURE_UNIT[m]}`;
  const how = spec.better === 'lower' ? `${range(lo, hi, unit)} ${m === 'time' ? 'faster' : 'lower'}` : `+${range(lo, hi, unit)}`;
  return { need: a, low, high, strict: false, text: `${span(m, low, high)} (${how})` };
}

export type TestStatus = 'waiting' | 'set' | 'met' | 'notMet';

export const STATUS_TEXT: Record<TestStatus, string> = { waiting: 'Waiting for baseline', set: 'Target set', met: 'Met', notMet: 'Not met' };

/** Waiting for baseline → Target set → Met / Not met once there's a retest. A yes goal needs no baseline number. */
export function testStatus(spec: TestSpec, baseline: number | null, retest: number | null): TestStatus {
  if (spec.goalType === 'yes') {
    if (retest != null) return retest ? 'met' : 'notMet';
    return baseline == null ? 'waiting' : 'set';
  }
  if (baseline == null) return 'waiting';
  if (retest == null) return 'set';
  const t = testTarget(spec, baseline)!;
  const need = t.need!;
  const better = spec.better === 'lower' ? (t.strict ? retest < need : retest <= need) : t.strict ? retest > need : retest >= need;
  return better ? 'met' : 'notMet';
}

// ---- tests of a program

export interface ProgramTest {
  /** test_key, lowercased (results are stored under it). */
  key: string;
  name: string;
  notes: string;
  spec: TestSpec;
  baseline: PlanRow | null;
  retest: PlanRow | null;
}

export const testKeyOf = (key: string) => key.trim().toLowerCase();

/** One entry per test_key, in the order the baselines appear. */
export function programTests(rows: PlanRow[]): ProgramTest[] {
  const out: ProgramTest[] = [];
  for (const r of rows) {
    if (r.kind !== 'test' || !r.test) continue;
    const key = testKeyOf(r.test.key);
    let t = out.find((x) => x.key === key);
    if (!t) out.push((t = { key, name: r.name, notes: r.notes, spec: r.test, baseline: null, retest: null }));
    if (r.test.role === 'baseline') {
      t.baseline = r;
      t.spec = r.test;
      t.name = r.name;
      if (r.notes) t.notes = r.notes;
    } else {
      t.retest = r;
      if (!t.notes) t.notes = r.notes;
    }
  }
  return out;
}

/** First and last day of program week w (week 1 = the 7 days from the start date). */
export function programWeekRange(start: string, week: number): { from: string; to: string } {
  const from = addDays(start, 7 * (week - 1));
  return { from, to: addDays(from, 6) };
}

/** The date of a weekday within program week w. */
export function testDate(start: string, week: number, weekday: number): string {
  const { from } = programWeekRange(start, week);
  return addDays(from, (weekday - weekdayOf(from) + 7) % 7);
}

const inWeek = (r: PlanRow, w: number) => r.weekFrom <= w && w <= r.weekTo;

/**
 * Tests on a weekday of a program week ("Test first" on that day's preview and workout).
 * None before the start date (`date` is the day it's done on), and the plan's last week doesn't
 * repeat its tests.
 */
export function testsForDay(rows: PlanRow[], start: string, date: string, weekday: number, week: number): PlanRow[] {
  if (date < start) return [];
  return rows.filter((r) => r.kind === 'test' && r.test && r.weekdays.length === 1 && r.weekdays[0] === weekday && inWeek(r, week));
}

/** "Any day" tests of the program week `today` falls in (none before the start date). */
export function anyDayTests(rows: PlanRow[], start: string, today: string): PlanRow[] {
  const w = weekNumber(start, today);
  if (w < 1) return [];
  return rows.filter((r) => r.kind === 'test' && r.test && r.weekdays.length === 0 && inWeek(r, w));
}

/** When a test row is scheduled: "Mon Jan 11" (weekday) or "Week 1 · any day". */
export function scheduleText(r: PlanRow, start: string): string {
  if (r.weekdays.length === 0) return r.weekFrom === r.weekTo ? `Week ${r.weekFrom} · any day` : `Weeks ${r.weekFrom}–${r.weekTo} · any day`;
  return shortDate(testDate(start, r.weekFrom, r.weekdays[0]));
}

/** "Mon Jan 11". */
export function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${WEEKDAY_SHORT[weekdayOf(date)]} ${new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

export interface ResultLike {
  testKey: string;
  role: 'baseline' | 'retest';
  value: number;
  date: string;
}

export const resultFor = <T extends ResultLike>(results: T[], key: string, role: 'baseline' | 'retest') => results.find((r) => r.testKey === testKeyOf(key) && r.role === role) ?? null;

/** The next test still to do from today: earliest scheduled date (any-day tests: their week's first day). */
export function nextTest(rows: PlanRow[], start: string, today: string, results: ResultLike[]): { row: PlanRow; date: string; text: string } | null {
  let best: { row: PlanRow; date: string; text: string } | null = null;
  for (const r of rows) {
    if (r.kind !== 'test' || !r.test || resultFor(results, r.test.key, r.test.role)) continue;
    let date: string | null = null;
    for (let w = r.weekFrom; w <= r.weekTo && !date; w++) {
      if (r.weekdays.length) {
        const d = testDate(start, w, r.weekdays[0]);
        if (d >= today) date = d;
      } else {
        const { from, to } = programWeekRange(start, w);
        if (to >= today) date = from > today ? from : today;
      }
    }
    if (!date) continue;
    const text = r.weekdays.length ? shortDate(date) : `week ${weekNumber(start, date)}`;
    if (!best || date < best.date) best = { row: r, date, text };
  }
  return best;
}

/** "N of M met": test keys met, of all test keys. */
export function goalsMet(tests: ProgramTest[], results: ResultLike[]): { met: number; total: number } {
  let met = 0;
  for (const t of tests) if (testStatus(t.spec, resultFor(results, t.key, 'baseline')?.value ?? null, resultFor(results, t.key, 'retest')?.value ?? null) === 'met') met++;
  return { met, total: tests.length };
}

// ---- consistency

/** Consistency goals (D80): editable on the Training goals page, stored on the program. These are only the starting values. */
export interface ConsistencyGoal {
  /** Gym days a week that make a week count. */
  daysPerWeek: number;
  /** Weeks (of the program's weeks) that must reach daysPerWeek. */
  weeksNeeded: number;
  /** Zone 2 minutes a week. */
  zone2Min: number;
}
export const DEFAULT_CONSISTENCY: ConsistencyGoal = { daysPerWeek: 4, weeksNeeded: 10, zone2Min: 120 };

export interface WeekConsistency {
  week: number;
  from: string;
  to: string;
  /** Days with a finished Phred workout. */
  gymDays: number;
  /** The week hasn't started yet. */
  future: boolean;
  /** Today falls in it. */
  current: boolean;
}

/**
 * Gym days per program week: distinct dates of finished sessions in the week. Sessions before the
 * start date belong to no week (they still count in history and lb lifted).
 */
export function gymDaysByWeek(sessions: { date: string; status: string }[], start: string, weeks: number, today: string): WeekConsistency[] {
  const days = new Set(sessions.filter((s) => s.status === 'done' && s.date >= start).map((s) => s.date));
  const out: WeekConsistency[] = [];
  for (let w = 1; w <= weeks; w++) {
    const { from, to } = programWeekRange(start, w);
    let gymDays = 0;
    for (const d of days) if (d >= from && d <= to) gymDays++;
    out.push({ week: w, from, to, gymDays, future: from > today, current: from <= today && today <= to });
  }
  return out;
}

/** Weeks so far (started ones) that reached the goal, and whether the goal can still be reached. */
export function consistencyProgress(weeks: WeekConsistency[], goal: ConsistencyGoal, today: string): { met: number; sofar: number; left: number; reachable: boolean; done: boolean } {
  const started = weeks.filter((w) => !w.future);
  const met = started.filter((w) => w.gymDays >= goal.daysPerWeek).length;
  // Past weeks that missed can't change; the current week and future weeks still can.
  const open = weeks.filter((w) => w.future || w.current).filter((w) => w.gymDays < goal.daysPerWeek).length;
  const last = weeks[weeks.length - 1];
  return { met, sofar: started.length, left: open, reachable: met + open >= goal.weeksNeeded, done: !!last && last.to < today };
}
