// One list of everything trained (D74, D81), pure: COROS workouts, manual workouts and finished
// Phred lifting sessions. A session and the COROS workouts linked to it are ONE entry, so the
// list, days since, the Today tile, the weekly chart and gym days count it once.
import type { ManualWorkout, Workout, WorkoutSession, WorkoutSet } from '../db';
import { daysBetween } from '../logging/day';
import { isoDate } from '../util/time';
import { setVolume } from '../workouts/program';
import { corosSpan, linkOwners, linkedIds, sessionSpan } from '../workouts/links';
import { trainingLoadOf, weekOf, workoutDate, type WeekTotal } from './training';

interface Base {
  /** Unique per entry: "c:<labelId>", "m:<id>", "s:<id>". */
  key: string;
  date: string;
  /** Start in ms (null: unknown). */
  startMs: number | null;
  durationSec: number | null;
  /** For the sport chips. Sessions count as "Strength". */
  sport: string;
  /** COROS training load (linked workouts' sum for a session); null = none (manual workouts never). */
  load: number | null;
}

export type TrainingEntry =
  | (Base & { kind: 'coros'; workout: Workout })
  | (Base & { kind: 'manual'; manual: ManualWorkout })
  | (Base & { kind: 'session'; session: WorkoutSession; linked: Workout[]; setsDone: number; lb: number });

const sumLoad = (ws: Workout[]) => ws.reduce<number | null>((t, w) => {
  const l = trainingLoadOf(w);
  return l == null ? t : (t ?? 0) + l;
}, null);

/** Total ms covered by a set of intervals (overlaps counted once, gaps not counted). */
export function unionMs(spans: { start: number; end: number }[]): number {
  const s = [...spans].sort((a, b) => a.start - b.start);
  let total = 0;
  let cur: { start: number; end: number } | null = null;
  for (const x of s) {
    if (!cur || x.start > cur.end) {
      if (cur) total += cur.end - cur.start;
      cur = { ...x };
    } else cur.end = Math.max(cur.end, x.end);
  }
  if (cur) total += cur.end - cur.start;
  return total;
}

export function corosEntry(w: Workout): TrainingEntry {
  return { kind: 'coros', key: `c:${w.labelId}`, date: workoutDate(w), startMs: w.startTs != null ? w.startTs * 1000 : null, durationSec: w.durationSec, sport: w.sportName, load: trainingLoadOf(w), workout: w };
}

export function manualEntry(m: ManualWorkout): TrainingEntry {
  return { kind: 'manual', key: `m:${m.id}`, date: m.date, startMs: Date.parse(m.start), durationSec: m.durationMin * 60, sport: m.type, load: null, manual: m };
}

/**
 * A finished session with its linked COROS workouts. Its time = the session's span joined with the
 * linked workouts' (overlaps once, gaps between them not counted).
 */
export function sessionEntry(s: WorkoutSession, linked: Workout[], sets: WorkoutSet[]): TrainingEntry {
  const own = sessionSpan(s);
  const spans = [own, ...linked.map(corosSpan).filter((x): x is { start: number; end: number } => !!x)];
  const done = sets.filter((x) => x.sessionId === s.id && x.done);
  const start = Math.min(...spans.map((x) => x.start));
  return {
    kind: 'session',
    key: `s:${s.id}`,
    date: s.date,
    startMs: start,
    durationSec: Math.round(unionMs(spans) / 1000),
    sport: 'Strength',
    load: sumLoad(linked),
    session: s,
    linked,
    setsDone: done.length,
    lb: done.reduce((t, x) => t + setVolume(x), 0),
  };
}

/** Newest first: by date, then start. */
export const entryNewestFirst = (a: TrainingEntry, b: TrainingEntry) => b.date.localeCompare(a.date) || (b.startMs ?? 0) - (a.startMs ?? 0) || b.key.localeCompare(a.key);

/**
 * Every entry, newest first: finished sessions (each with its linked COROS workouts), unlinked
 * COROS workouts and manual workouts. Sessions still in progress aren't listed.
 */
export function trainingEntries(workouts: Workout[], manual: ManualWorkout[], sessions: WorkoutSession[], sets: WorkoutSet[]): TrainingEntry[] {
  const done = sessions.filter((s) => s.status === 'done');
  const owners = linkOwners(done);
  const byId = new Map(workouts.map((w) => [w.labelId, w]));
  const out: TrainingEntry[] = [];
  for (const s of done) {
    const linked = linkedIds(s).filter((id) => owners.get(id) === s).map((id) => byId.get(id)).filter((w): w is Workout => !!w);
    out.push(sessionEntry(s, linked, sets));
  }
  for (const w of workouts) if (!owners.has(w.labelId)) out.push(corosEntry(w));
  for (const m of manual) out.push(manualEntry(m));
  return out.sort(entryNewestFirst);
}

export interface EntryFilter {
  sport: string;
  count: number;
}

/** One chip per sport, most entries first. */
export function entryFilters(entries: TrainingEntry[]): EntryFilter[] {
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(e.sport, (counts.get(e.sport) ?? 0) + 1);
  return [...counts.entries()].map(([sport, count]) => ({ sport, count })).sort((a, b) => b.count - a.count || a.sport.localeCompare(b.sport));
}

/** The last `weeks` Monday-start weeks (oldest first) ending with today's: count, minutes, COROS training load. */
export function weeklyEntryTotals(entries: TrainingEntry[], today: string, weeks = 8): WeekTotal[] {
  const thisWeek = weekOf(today);
  const [y, m, d] = thisWeek.split('-').map(Number);
  const out: WeekTotal[] = [];
  for (let i = weeks - 1; i >= 0; i--) out.push({ weekStart: new Date(Date.UTC(y, m - 1, d - 7 * i)).toISOString().slice(0, 10), count: 0, minutes: 0, load: null });
  const byWeek = new Map(out.map((w) => [w.weekStart, w]));
  for (const e of entries) {
    const wk = byWeek.get(weekOf(e.date));
    if (!wk) continue;
    wk.count++;
    wk.minutes += (e.durationSec ?? 0) / 60;
    if (e.load != null) wk.load = (wk.load ?? 0) + e.load;
  }
  for (const w of out) w.minutes = Math.round(w.minutes);
  return out;
}

export type EntriesTile = { kind: 'today'; entries: TrainingEntry[] } | { kind: 'last'; entry: TrainingEntry; daysSince: number } | { kind: 'none' };

/** Today's entries (oldest first), else the last one and the calendar days since it (yesterday = 1), else none. */
export function entriesTile(entries: TrainingEntry[], now = new Date()): EntriesTile {
  const today = isoDate(now);
  const todays = entries.filter((e) => e.date === today).sort((a, b) => -entryNewestFirst(a, b));
  if (todays.length) return { kind: 'today', entries: todays };
  const past = entries.filter((e) => e.date < today).sort(entryNewestFirst);
  if (!past.length) return { kind: 'none' };
  return { kind: 'last', entry: past[0], daysSince: daysBetween(past[0].date, today) };
}

/** The entry's name: the session's day name, the manual type, or the COROS sport. */
export function entryTitle(e: TrainingEntry): string {
  if (e.kind === 'session') return e.session.dayName || 'Lifting';
  if (e.kind === 'manual') return e.manual.type;
  return e.workout.sportName;
}

/**
 * Days that count as gym days (D80): finished sessions' dates and manual workouts marked
 * "Counts as a gym day" (gymDaysByWeek counts each date once).
 */
export function gymDaySources(sessions: Pick<WorkoutSession, 'date' | 'status'>[], manual: Pick<ManualWorkout, 'date' | 'gymDay'>[]): { date: string; status: string }[] {
  return [...sessions.map((s) => ({ date: s.date, status: s.status })), ...manual.filter((m) => m.gymDay).map((m) => ({ date: m.date, status: 'done' }))];
}

/** Manual Zone 2 estimates (date + minutes) for the Zone 2 card and the consistency page. */
export const manualZone2 = (manual: ManualWorkout[]) => manual.filter((m) => m.zone2Min != null && m.zone2Min > 0).map((m) => ({ date: m.date, minutes: m.zone2Min! }));
