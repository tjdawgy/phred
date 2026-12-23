// Training program (D73) and lifting log math (D76, D77), pure.
// Program CSV → plan rows (row-by-row problems, nothing guessed) → the day for a date →
// the session's items; target text, "Last:" text, the add-weight hint, lb lifted.
import { parseCsv } from '../labs/import';
import { daysBetween } from '../logging/day';
import { addDays } from '../weight/weight';

export const PROGRAM_CSV_HEADER = [
  'kind',
  'phase',
  'weeks',
  'weekday',
  'day_name',
  'order',
  'name',
  'sets',
  'reps_low',
  'reps_high',
  'unit',
  'per_side',
  'load',
  'pair',
  'step_lb',
  'reps_left',
  'minutes',
  'optional',
  'easy',
  'swap',
  'notes',
] as const;
/** Test columns (D80), appended after notes. Optional: older program files without them still import. */
export const TEST_CSV_COLUMNS = ['test_key', 'test_role', 'measure', 'better', 'goal_type', 'goal_low', 'goal_high'] as const;
/** The full header, as written by hand or shown in the format help. */
export const PROGRAM_CSV_FULL_HEADER = [...PROGRAM_CSV_HEADER, ...TEST_CSV_COLUMNS] as const;
type Column = (typeof PROGRAM_CSV_FULL_HEADER)[number];

export const PLAN_KINDS = ['week', 'exercise', 'cardio', 'stretch', 'test'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export const LOADS = ['barbell', 'dumbbell', 'dumbbells', 'cable', 'machine', 'kettlebell', 'bodyweight', 'band'] as const;
export type Load = (typeof LOADS)[number];
export const REP_UNITS = ['reps', 'steps', 'sec'] as const;
export type RepUnit = (typeof REP_UNITS)[number];

export const TEST_MEASURES = ['lb', 'reps', 'm', 'time', 'in', 'yesno'] as const;
export type TestMeasure = (typeof TEST_MEASURES)[number];
export const TEST_GOAL_TYPES = ['pct', 'abs', 'beat', 'yes'] as const;
export type TestGoalType = (typeof TEST_GOAL_TYPES)[number];

/** A test row's own fields (D80). The baseline and retest of one test share `key`. */
export interface TestSpec {
  key: string;
  role: 'baseline' | 'retest';
  measure: TestMeasure;
  better: 'higher' | 'lower';
  goalType: TestGoalType;
  /** pct: percent; abs: units of the measure (time: seconds). null for beat / yes. */
  goalLow: number | null;
  goalHigh: number | null;
}

/** Rows that are part of a day's workout (not week settings, not tests). */
export const isDayItem = (r: Pick<PlanRow, 'kind'>) => r.kind === 'exercise' || r.kind === 'cardio' || r.kind === 'stretch';

/** One row of the program, read and checked. Fields a kind doesn't use are blank/null. */
export interface PlanRow {
  line: number;
  kind: PlanKind;
  phase: string;
  weekFrom: number;
  weekTo: number;
  /** 0 = Sun … 6 = Sat. Exercise/cardio/stretch rows: exactly one. Week rows: [] = every day. */
  weekdays: number[];
  dayName: string;
  order: number;
  name: string;
  sets: number | null;
  repsLow: number | null;
  repsHigh: number | null;
  unit: RepUnit;
  perSide: boolean;
  load: Load | null;
  pair: string;
  stepLb: number | null;
  /** Target reps left, as written ("2-3"); '' = none. */
  repsLeft: string;
  minutes: number | null;
  optional: boolean;
  easy: boolean;
  swap: string;
  notes: string;
  /** Test rows only (D80). Weekday [] = any day that week. */
  test?: TestSpec;
}

export interface BadPlanRow {
  line: number;
  text: string;
  reasons: string[];
}

export interface ParsedProgram {
  rows: PlanRow[];
  bad: BadPlanRow[];
  /** A problem with the whole text (no header, missing columns): nothing else is read. */
  error?: string;
}

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Monday-first order for lists. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

function parseWeekday(s: string): number | null {
  const t = s.trim().toLowerCase().slice(0, 3);
  const i = WEEKDAY_SHORT.findIndex((d) => d.toLowerCase() === t);
  return i >= 0 && s.trim().length >= 3 ? i : null;
}

function parseWeeks(s: string): [number, number] | null {
  const m = s.trim().match(/^(\d+)\s*(?:[-–]\s*(\d+))?$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] != null ? Number(m[2]) : a;
  return a >= 1 && b >= a ? [a, b] : null;
}

function yesNo(s: string): boolean | null {
  const t = s.trim().toLowerCase();
  if (t === '' || t === 'no' || t === 'n') return false;
  if (t === 'yes' || t === 'y') return true;
  return null;
}

const posInt = (s: string) => (/^\d+$/.test(s.trim()) && Number(s) > 0 ? Number(s) : null);
const nonNegNum = (s: string) => (/^\d+(\.\d+)?$/.test(s.trim()) ? Number(s) : null);

/** "2", "2-3", "4+" → itself (tidied); else null. */
export function parseRepsLeft(s: string): string | null {
  const t = s.trim();
  if (t === '') return '';
  const m = t.match(/^(\d+)\s*(?:([-–])\s*(\d+)|(\+))?$/);
  if (!m) return null;
  if (m[3] != null) return Number(m[3]) >= Number(m[1]) ? `${m[1]}-${m[3]}` : null;
  return m[4] ? `${m[1]}+` : m[1];
}

/** "Goblet squat to a box (knee)" → name and reason. */
export function parseSwap(s: string): { name: string; reason: string } | null {
  const t = s.trim();
  if (!t) return null;
  const m = t.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  return m && m[1] ? { name: m[1].trim(), reason: m[2].trim() } : { name: t, reason: '' };
}

/** Exercise history is linked by name: trimmed, spaces collapsed, any case. */
export const exerciseKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The program CSV → checked rows. A row with any problem is listed with every reason. */
export function parseProgramCsv(text: string): ParsedProgram {
  const all = parseCsv(text);
  if (!all.length) return { rows: [], bad: [], error: 'There is nothing to read. Paste the program text (CSV with a header line).' };
  const header = all[0].fields.map((h) => h.trim().toLowerCase());
  const missing = PROGRAM_CSV_HEADER.filter((c) => !header.includes(c));
  if (missing.length)
    return {
      rows: [],
      bad: [],
      error: header.includes('kind')
        ? `The header line is missing: ${missing.join(', ')}.`
        : `The first line must be the header: ${PROGRAM_CSV_HEADER.join(',')}`,
    };
  const idx = Object.fromEntries(PROGRAM_CSV_FULL_HEADER.map((c) => [c, header.indexOf(c)])) as Record<Column, number>;
  const rows: PlanRow[] = [];
  const bad: BadPlanRow[] = [];
  for (const r of all.slice(1)) {
    const text = r.fields.join(',');
    if (r.fields.length > header.length) {
      bad.push({ line: r.line, text, reasons: [`${r.fields.length} columns, the header has ${header.length} (a comma inside a field needs "quotes")`] });
      continue;
    }
    const get = (c: Column) => (idx[c] < 0 ? '' : (r.fields[idx[c]] ?? '')).trim();
    const reasons: string[] = [];
    const kind = get('kind').toLowerCase() as PlanKind;
    if (!PLAN_KINDS.includes(kind)) {
      bad.push({ line: r.line, text, reasons: [`kind "${get('kind')}" isn't week, exercise, cardio, stretch or test`] });
      continue;
    }
    const phase = get('phase');
    if (!phase) reasons.push('no phase');
    const weeks = parseWeeks(get('weeks'));
    if (!weeks) reasons.push(get('weeks') ? `weeks "${get('weeks')}" should look like 1-4 or 8` : 'no weeks');
    const dayParts = get('weekday') ? get('weekday').split(/[,;/\s]+/).filter(Boolean) : [];
    const weekdays: number[] = [];
    for (const p of dayParts) {
      const d = parseWeekday(p);
      if (d == null) reasons.push(`weekday "${p}" isn't Mon, Tue, Wed, Thu, Fri, Sat or Sun`);
      else if (!weekdays.includes(d)) weekdays.push(d);
    }
    const base = {
      line: r.line,
      kind,
      phase,
      weekFrom: weeks?.[0] ?? 0,
      weekTo: weeks?.[1] ?? 0,
      weekdays,
      dayName: get('day_name'),
      order: 0,
      name: get('name'),
      sets: null,
      repsLow: null,
      repsHigh: null,
      unit: 'reps' as RepUnit,
      perSide: false,
      load: null,
      pair: '',
      stepLb: null,
      repsLeft: '',
      minutes: null,
      optional: false,
      easy: false,
      swap: get('swap'),
      notes: get('notes'),
    };
    const row: PlanRow = { ...base };
    const rl = parseRepsLeft(get('reps_left'));
    if (rl == null) reasons.push(`reps_left "${get('reps_left')}" should look like 2 or 2-3`);
    else row.repsLeft = rl;
    if (kind === 'test') {
      if (dayParts.length > 1) reasons.push('a test row can name one weekday (blank = any day that week)');
      if (!row.name) reasons.push('no name');
      const spec = readTestSpec(get, reasons, idx.test_key >= 0);
      if (spec) row.test = spec;
    } else if (kind === 'week') {
      const easy = yesNo(get('easy'));
      if (easy == null) reasons.push(`easy "${get('easy')}" should be yes, no or blank`);
      else row.easy = easy;
    } else {
      if (dayParts.length === 0) reasons.push('no weekday');
      else if (dayParts.length > 1) reasons.push('only week rows can list several weekdays');
      if (!row.dayName) reasons.push('no day_name');
      if (!row.name) reasons.push('no name');
      const order = nonNegNum(get('order'));
      if (order == null) reasons.push(get('order') ? `order "${get('order')}" isn't a number` : 'no order');
      else row.order = order;
      const optional = yesNo(get('optional'));
      if (optional == null) reasons.push(`optional "${get('optional')}" should be yes, no or blank`);
      else row.optional = optional;
      if (kind === 'exercise') {
        const sets = posInt(get('sets'));
        if (sets == null) reasons.push(get('sets') ? `sets "${get('sets')}" isn't a whole number` : 'no sets');
        row.sets = sets;
        const lo = posInt(get('reps_low'));
        const hi = get('reps_high') ? posInt(get('reps_high')) : lo;
        if (lo == null) reasons.push(get('reps_low') ? `reps_low "${get('reps_low')}" isn't a whole number` : 'no reps_low');
        if (get('reps_high') && hi == null) reasons.push(`reps_high "${get('reps_high')}" isn't a whole number`);
        if (lo != null && hi != null && hi < lo) reasons.push(`reps_low ${lo} is above reps_high ${hi}`);
        row.repsLow = lo;
        row.repsHigh = hi;
        const unit = (get('unit').toLowerCase() || 'reps') as RepUnit;
        if (!REP_UNITS.includes(unit)) reasons.push(`unit "${get('unit')}" should be reps, steps or sec`);
        else row.unit = unit;
        const ps = yesNo(get('per_side'));
        if (ps == null) reasons.push(`per_side "${get('per_side')}" should be yes, no or blank`);
        else row.perSide = ps;
        const load = get('load').toLowerCase() as Load;
        if (!get('load')) reasons.push('no load');
        else if (!LOADS.includes(load)) reasons.push(`unknown load "${get('load')}" (use ${LOADS.join(', ')})`);
        else row.load = load;
        const pair = get('pair');
        if (pair && !/^[A-Za-z]$/.test(pair)) reasons.push(`pair "${pair}" should be one letter`);
        row.pair = pair.toUpperCase();
        if (get('step_lb')) {
          const step = nonNegNum(get('step_lb'));
          if (step == null || step === 0) reasons.push(`step_lb "${get('step_lb')}" should be a number of lb`);
          else row.stepLb = step;
        }
      } else {
        const min = nonNegNum(get('minutes'));
        if (min == null || min === 0) reasons.push(get('minutes') ? `minutes "${get('minutes')}" isn't a number` : 'no minutes');
        row.minutes = min;
      }
    }
    if (reasons.length) bad.push({ line: r.line, text, reasons });
    else rows.push(row);
  }
  checkTestPairs(rows, bad);
  // Rows that disagree with each other (only checked among rows that read fine).
  const items = rows.filter(isDayItem);
  for (let i = 0; i < items.length; i++)
    for (let j = 0; j < i; j++) {
      const a = items[j];
      const b = items[i];
      if (a.weekdays[0] !== b.weekdays[0] || a.weekTo < b.weekFrom || b.weekTo < a.weekFrom) continue;
      const day = WEEKDAY_SHORT[b.weekdays[0]];
      if (a.dayName !== b.dayName) addBad(bad, b, `${day} in week ${Math.max(a.weekFrom, b.weekFrom)} is "${a.dayName}" on line ${a.line} but "${b.dayName}" here`);
      else if (exerciseKey(a.name) === exerciseKey(b.name)) addBad(bad, b, `"${b.name}" is already on ${day} in these weeks (line ${a.line})`);
    }
  const badLines = new Set(bad.map((b) => b.line));
  bad.sort((a, b) => a.line - b.line);
  return { rows: rows.filter((r) => !badLines.has(r.line)), bad };
}

const nonNegNumber = (s: string) => (/^\d+(\.\d+)?$|^\.\d+$/.test(s.trim()) ? Number(s) : null);

/** A test row's test_key … goal_high, every problem listed. */
function readTestSpec(get: (c: Column) => string, reasons: string[], hasColumns: boolean): TestSpec | null {
  if (!hasColumns) {
    reasons.push(`test rows need the columns ${TEST_CSV_COLUMNS.join(',')} at the end of the header`);
    return null;
  }
  const n = reasons.length;
  const key = get('test_key');
  if (!key) reasons.push('no test_key');
  const role = get('test_role').toLowerCase();
  if (role !== 'baseline' && role !== 'retest') reasons.push(get('test_role') ? `test_role "${get('test_role')}" should be baseline or retest` : 'no test_role');
  const measure = get('measure').toLowerCase() as TestMeasure;
  if (!TEST_MEASURES.includes(measure)) reasons.push(get('measure') ? `unknown measure "${get('measure')}" (use ${TEST_MEASURES.join(', ')})` : 'no measure');
  const betterText = get('better').toLowerCase();
  let better: 'higher' | 'lower' = 'higher';
  if (betterText === 'higher' || betterText === 'lower') better = betterText;
  else if (betterText || measure !== 'yesno') reasons.push(betterText ? `better "${get('better')}" should be higher or lower` : 'no better (higher or lower)');
  const goalType = get('goal_type').toLowerCase() as TestGoalType;
  if (!TEST_GOAL_TYPES.includes(goalType)) reasons.push(get('goal_type') ? `goal_type "${get('goal_type')}" should be pct, abs, beat or yes` : 'no goal_type');
  let goalLow: number | null = null;
  let goalHigh: number | null = null;
  if (goalType === 'pct' || goalType === 'abs') {
    goalLow = nonNegNumber(get('goal_low'));
    if (goalLow == null) reasons.push(get('goal_low') ? `goal_low "${get('goal_low')}" isn't a number` : `goal_type ${goalType} needs goal_low`);
    goalHigh = get('goal_high') ? nonNegNumber(get('goal_high')) : goalLow;
    if (get('goal_high') && goalHigh == null) reasons.push(`goal_high "${get('goal_high')}" isn't a number`);
    if (goalLow != null && goalHigh != null && goalHigh < goalLow) reasons.push(`goal_low ${goalLow} is above goal_high ${goalHigh}`);
    if (goalLow === 0 && (goalHigh ?? 0) === 0) reasons.push('a goal of 0 is no change (use beat for any improvement)');
  } else if (goalType === 'beat' || goalType === 'yes') {
    if (get('goal_low') || get('goal_high')) reasons.push(`goal_type ${goalType} takes no goal_low / goal_high`);
  }
  if (goalType === 'yes' && TEST_MEASURES.includes(measure) && measure !== 'yesno') reasons.push('goal_type yes needs measure yesno');
  if (measure === 'yesno' && TEST_GOAL_TYPES.includes(goalType) && goalType !== 'yes') reasons.push('measure yesno needs goal_type yes');
  if (reasons.length > n) return null;
  return { key, role: role as TestSpec['role'], measure, better, goalType, goalLow, goalHigh };
}

const goalWords = (t: TestSpec) => `${t.measure}/${t.better}/${t.goalType}${t.goalLow != null ? ` ${t.goalLow}${t.goalHigh !== t.goalLow ? `-${t.goalHigh}` : ''}` : ''}`;

/** One baseline and at most one retest per test_key; a retest needs its baseline (same measure and goal) and comes after it. */
function checkTestPairs(rows: PlanRow[], bad: BadPlanRow[]) {
  const tests = rows.filter((r) => r.kind === 'test' && r.test);
  const keyOf = (r: PlanRow) => r.test!.key.toLowerCase();
  for (const r of tests) {
    const t = r.test!;
    const same = tests.filter((x) => x !== r && keyOf(x) === keyOf(r));
    const twin = same.find((x) => x.test!.role === t.role && x.line < r.line);
    if (twin) addBad(bad, r, `test_key "${t.key}" already has a ${t.role} (line ${twin.line})`);
    if (t.role !== 'retest') continue;
    const base = same.find((x) => x.test!.role === 'baseline');
    if (!base) {
      addBad(bad, r, `a retest needs a baseline row with test_key "${t.key}"`);
      continue;
    }
    if (goalWords(base.test!) !== goalWords(t)) addBad(bad, r, `measure, better or goal differ from the baseline (line ${base.line}): ${goalWords(base.test!)} there, ${goalWords(t)} here`);
    if (r.weekFrom < base.weekFrom) addBad(bad, r, `the retest (week ${r.weekFrom}) comes before the baseline (week ${base.weekFrom}, line ${base.line})`);
  }
}

function addBad(bad: BadPlanRow[], row: PlanRow, reason: string) {
  const b = bad.find((x) => x.line === row.line);
  if (b) b.reasons.push(reason);
  else bad.push({ line: row.line, text: '', reasons: [reason] });
}

/** A short summary for the import preview. */
export function programSummary(rows: PlanRow[]): { weeks: number; phases: string[]; days: number; exercises: number; tests: number } {
  const items = rows.filter(isDayItem);
  return {
    tests: new Set(rows.filter((r) => r.kind === 'test' && r.test).map((r) => r.test!.key.toLowerCase())).size,
    weeks: Math.max(0, ...rows.map((r) => r.weekTo)),
    phases: [...new Set(rows.map((r) => r.phase))],
    days: new Set(items.map((r) => `${r.weekdays[0]}|${r.dayName}`)).size,
    exercises: new Set(items.filter((r) => r.kind === 'exercise').map((r) => exerciseKey(r.name))).size,
  };
}

// ---- week → phase → day

export const weekdayOf = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/** Week 1 = the 7 days from the start date. Before the start: 0 or less. */
export const weekNumber = (start: string, date: string) => Math.floor(daysBetween(start, date) / 7) + 1;

export interface ProgramWeek {
  /** The week to show (1 before the start date, so you can try it). */
  week: number;
  /** The plan's week used: after the last week, the last week repeats. */
  planWeek: number;
  beforeStart: boolean;
  lastWeek: number;
}

export function programWeek(rows: PlanRow[], start: string, date: string): ProgramWeek {
  const n = weekNumber(start, date);
  const lastWeek = Math.max(1, ...rows.map((r) => r.weekTo));
  const week = Math.max(1, n);
  return { week, planWeek: Math.min(week, lastWeek), beforeStart: n < 1, lastWeek };
}

const inWeek = (r: PlanRow, week: number) => r.weekFrom <= week && week <= r.weekTo;

/** The days of a plan week, Monday first. */
export function daysOfWeek(rows: PlanRow[], planWeek: number): { weekday: number; dayName: string; phase: string }[] {
  const out: { weekday: number; dayName: string; phase: string }[] = [];
  for (const r of rows)
    if (isDayItem(r) && inWeek(r, planWeek) && !out.some((d) => d.weekday === r.weekdays[0])) out.push({ weekday: r.weekdays[0], dayName: r.dayName, phase: r.phase });
  return out.sort((a, b) => WEEK_ORDER.indexOf(a.weekday) - WEEK_ORDER.indexOf(b.weekday));
}

export interface WeekSettings {
  repsLeft: string;
  easy: boolean;
  notes: string[];
  phase: string | null;
}

/** Week rows for this week and weekday: rows for every day first, then rows naming this weekday override them. */
export function weekSettings(rows: PlanRow[], planWeek: number, weekday: number): WeekSettings {
  const weekRows = rows.filter((r) => r.kind === 'week' && inWeek(r, planWeek));
  const ordered = [...weekRows.filter((r) => r.weekdays.length === 0), ...weekRows.filter((r) => r.weekdays.includes(weekday))];
  const s: WeekSettings = { repsLeft: '', easy: false, notes: [], phase: null };
  for (const r of ordered) {
    if (r.repsLeft) s.repsLeft = r.repsLeft;
    if (r.easy) s.easy = true;
    if (r.notes) s.notes.push(r.notes);
    s.phase = r.phase;
  }
  return s;
}

export interface DayPlan {
  weekday: number;
  dayName: string;
  phase: string;
  settings: WeekSettings;
  rows: PlanRow[];
}

/** The plan for one weekday of a plan week; null = rest day. */
export function dayPlan(rows: PlanRow[], planWeek: number, weekday: number): DayPlan | null {
  const day = rows.filter((r) => isDayItem(r) && inWeek(r, planWeek) && r.weekdays[0] === weekday).sort((a, b) => a.order - b.order || a.line - b.line);
  if (!day.length) return null;
  const settings = weekSettings(rows, planWeek, weekday);
  return { weekday, dayName: day[0].dayName, phase: day[0].phase || settings.phase || '', settings, rows: day };
}

/** The phase of a week (week rows first, else the week's exercises). */
export function phaseOf(rows: PlanRow[], planWeek: number): string {
  return rows.find((r) => r.kind === 'week' && inWeek(r, planWeek))?.phase ?? rows.find((r) => isDayItem(r) && inWeek(r, planWeek))?.phase ?? '';
}

// ---- session items

/** One thing to do in a session: a snapshot of its plan row, plus what happened. */
export interface SessionItem {
  id: string;
  kind: 'exercise' | 'cardio' | 'stretch';
  /** The plan's name. */
  name: string;
  /** The swap from the plan ('' = none); when `swapped`, sets are logged under swapName. */
  swapName: string;
  swapReason: string;
  swapped: boolean;
  order: number;
  pair: string;
  /** Sets to do (easy days: half, rounded up). */
  sets: number;
  repsLow: number | null;
  repsHigh: number | null;
  unit: RepUnit;
  perSide: boolean;
  load: Load | null;
  stepLb: number | null;
  repsLeft: string;
  minutes: number | null;
  optional: boolean;
  easy: boolean;
  notes: string;
  /** Added during the session (not in the plan). */
  extra: boolean;
  skipped: boolean;
  /** Cardio / stretch checkbox. */
  done: boolean;
  /** Your note for this exercise in this session. */
  note: string;
  /** Cardio (D83), stretch (D87): minutes done (starts as the plan's; null = left blank). Missing = a session from before that. */
  actualMin?: number | null;
  /** Cardio (D83): the machine used; null = not picked. */
  machine?: string | null;
}

/** The name sets are logged under (the swap's own name when swapped). */
export const loggedName = (i: SessionItem) => (i.swapped && i.swapName ? i.swapName : i.name);

/** Easy weeks/days show half the sets, rounded up. */
export const easySets = (sets: number) => Math.ceil(sets / 2);

export function sessionItems(day: DayPlan): SessionItem[] {
  return day.rows.map((r, n) => {
    const swap = parseSwap(r.swap);
    return {
      id: `p${n + 1}`,
      kind: r.kind as SessionItem['kind'],
      name: r.name,
      swapName: swap?.name ?? '',
      swapReason: swap?.reason ?? '',
      swapped: false,
      order: r.order,
      pair: r.pair,
      sets: r.kind === 'exercise' ? (day.settings.easy ? easySets(r.sets ?? 1) : (r.sets ?? 1)) : 0,
      repsLow: r.repsLow,
      repsHigh: r.repsHigh,
      unit: r.unit,
      perSide: r.perSide,
      load: r.load,
      stepLb: r.stepLb,
      // The week's default reps left is for rep sets; a row's own value always applies.
      repsLeft: r.kind === 'exercise' ? r.repsLeft || (r.unit === 'reps' ? day.settings.repsLeft : '') : '',
      minutes: r.minutes,
      optional: r.optional,
      easy: day.settings.easy,
      notes: r.notes,
      extra: false,
      skipped: false,
      done: false,
      note: '',
    };
  });
}

export interface DayPreview {
  /** The week shown (and stored on a session started from it). */
  week: number;
  /** The plan's week used (after the last week, the last week repeats). */
  planWeek: number;
  /** null = nothing planned that weekday (rest day). */
  day: DayPlan | null;
  /** Exactly the items Start would put in the session. */
  items: SessionItem[];
}

/**
 * The day for a weekday in a program week (default: the week `today` falls in; before the start
 * date, week 1). Shared by the read-only preview and Start, so the preview is what Start creates.
 */
export function dayPreview(rows: PlanRow[], startDate: string, today: string, weekday: number, week?: number): DayPreview {
  const pw = programWeek(rows, startDate, today);
  const w = week != null && week >= 1 ? Math.floor(week) : pw.week;
  const planWeek = Math.min(w, pw.lastWeek);
  const day = dayPlan(rows, planWeek, weekday);
  return { week: w, planWeek, day, items: day ? sessionItems(day) : [] };
}

/** Items in order; exercises with the same pair letter are one group (placed where the first one is). */
export function groupItems(items: SessionItem[]): { pair: string; items: SessionItem[] }[] {
  const groups: { pair: string; items: SessionItem[] }[] = [];
  for (const i of items) {
    const g = i.pair ? groups.find((x) => x.pair === i.pair) : undefined;
    if (g) g.items.push(i);
    else groups.push({ pair: i.pair, items: [i] });
  }
  return groups;
}

const unitWord = (u: RepUnit) => (u === 'sec' ? 's' : u === 'steps' ? 'steps' : '');

/** "3 × 6–8 · 2 reps left", "2 × 12–15 steps per side", "2 × 15–20 s per side". */
export function targetText(i: SessionItem): string {
  if (i.kind !== 'exercise') return i.minutes != null ? `${i.minutes} min` : '';
  const range = i.repsLow == null ? '' : i.repsHigh != null && i.repsHigh !== i.repsLow ? `${i.repsLow}–${i.repsHigh}` : `${i.repsLow}`;
  const u = unitWord(i.unit);
  const parts = [`${i.sets} × ${range}${u ? ` ${u}` : ''}${i.perSide ? ' per side' : ''}`];
  if (i.repsLeft) parts.push(`${i.repsLeft.replace('-', '–')} reps left`);
  if (i.easy) parts.push('about 10% lighter');
  return parts.join(' · ');
}

/** Placeholder for the reps box: "6–8". */
export const repsPlaceholder = (i: Pick<SessionItem, 'repsLow' | 'repsHigh'>) =>
  i.repsLow == null ? '' : i.repsHigh != null && i.repsHigh !== i.repsLow ? `${i.repsLow}–${i.repsHigh}` : `${i.repsLow}`;

// ---- sets, last time, hint, volume

/** What a logged set needs for the text and math. */
export interface SetLike {
  weightLb: number | null;
  reps: number | null;
  unit: RepUnit;
  load: Load | null;
  perSide: boolean;
}

const lb = (n: number) => String(Math.round(n * 100) / 100);
/** Weight shown for a set; null = none to show (band, or bodyweight with nothing added). */
function weightText(s: SetLike): string | null {
  if (s.load === 'band') return null;
  if (s.load === 'bodyweight') return s.weightLb ? `BW+${lb(s.weightLb)}` : null;
  return s.weightLb == null ? null : lb(s.weightLb);
}
const repsText = (s: SetLike) => (s.reps == null ? '—' : String(s.reps));

/** "185 × 8, 8, 7"; mixed weights "185 × 8, 190 × 7"; no weight "15, 15 s". */
export function setsText(sets: SetLike[]): string {
  if (!sets.length) return '';
  const weights = sets.map(weightText);
  const u = unitWord(sets[0].unit);
  const tail = u ? ` ${u}` : '';
  if (weights.every((w) => w == null)) return sets.map(repsText).join(', ') + tail;
  if (weights.every((w) => w === weights[0])) return `${weights[0]} × ${sets.map(repsText).join(', ')}${tail}`;
  return sets.map((s, n) => (weights[n] == null ? repsText(s) : `${weights[n]} × ${repsText(s)}`)).join(', ') + tail;
}

/** "Jan 5" (this year) or "Jan 5, 2026". */
export function shortDay(date: string, today: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const s = new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return date.slice(0, 4) === today.slice(0, 4) ? s : `${s}, ${y}`;
}

/** "Last: 185 × 8, 8, 7 · Jan 5". */
export function lastText(last: { date: string; sets: SetLike[] } | null, today: string): string | null {
  if (!last || !last.sets.length) return null;
  return `Last: ${setsText(last.sets)} · ${shortDay(last.date, today)}`;
}

/**
 * "Try +10 lb": every set last time reached the top of the rep range, and the exercise
 * has a step. Not on easy days. `to` = last time's heaviest set + step.
 */
export function weightHint(item: SessionItem, last: { sets: SetLike[] } | null): { step: number; to: number } | null {
  if (item.kind !== 'exercise' || item.stepLb == null || item.easy || item.swapped || item.repsHigh == null || !last) return null;
  const sets = last.sets.filter((s) => s.reps != null);
  if (!sets.length || !sets.every((s) => (s.reps ?? 0) >= item.repsHigh!)) return null;
  const top = Math.max(...sets.map((s) => s.weightLb ?? 0));
  return { step: item.stepLb, to: top + item.stepLb };
}

/**
 * Lb lifted in one set = weight × reps, × 2 for "dumbbells" (one in each hand), × 2 for
 * per-side exercises. Bodyweight counts only the added weight (the weight field); bands
 * and timed sets (sec) count 0.
 */
export function setVolume(s: SetLike): number {
  if (s.load === 'band' || s.unit === 'sec' || s.weightLb == null || s.reps == null) return 0;
  return s.weightLb * s.reps * (s.load === 'dumbbells' ? 2 : 1) * (s.perSide ? 2 : 1);
}

/** Whether the weight box means one dumbbell of a pair, or the one dumbbell of a one-arm exercise ("lb each", D86). */
export const weightIsEach = (s: { load: Load | null; perSide: boolean; exercise: string }) =>
  s.load === 'dumbbells' || (s.load === 'dumbbell' && (s.perSide || /\b(one|single|1)[ -]arm(ed)?\b/i.test(s.exercise)));

/** Best set: the heaviest weight (more reps break ties); with no weights, the most reps. */
export function bestSet<T extends SetLike>(sets: T[]): T | null {
  let best: T | null = null;
  for (const s of sets) {
    if (s.reps == null) continue;
    if (!best) best = s;
    else {
      const w = s.weightLb ?? 0;
      const bw = best.weightLb ?? 0;
      if (w > bw || (w === bw && s.reps > (best.reps ?? 0))) best = s;
    }
  }
  return best;
}

/** Monday–Sunday around a date. */
export function weekRange(date: string): { from: string; to: string } {
  const back = (weekdayOf(date) + 6) % 7;
  const from = addDays(date, -back);
  return { from, to: addDays(from, 6) };
}

/** "6,240" (whole lb). */
export const lbText = (n: number) => Math.round(n).toLocaleString('en-US');

/** "Mon Jan 4". */
export function startText(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${WEEKDAY_SHORT[dt.getDay()]} ${dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** The Monday on or after a date (a sensible start for a new program). */
export function nextMonday(date: string): string {
  const wd = weekdayOf(date);
  return addDays(date, (8 - wd) % 7);
}

/** Header text: "Leg Day 1 · Week 3 · Phase 1" (phases written as numbers get "Phase "). */
export function dayTitle(dayName: string, week: number, phase: string): string {
  const ph = phase ? (/^\d+$/.test(phase) ? `Phase ${phase}` : phase) : '';
  return [dayName, `Week ${week}`, ph].filter(Boolean).join(' · ');
}
