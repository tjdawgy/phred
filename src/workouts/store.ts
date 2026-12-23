// Training program + lifting log, Dexie side (D73, D76–D78). Every change is written at once,
// so nothing is lost if iOS closes the app mid-workout; the session in progress reopens.
import { useCallback, useEffect, useState } from 'react';
import type { HealthDB, ManualWorkout, Program, WorkoutSession, WorkoutSet } from '../db';
import { dayOf } from '../logging/day';
import { isoDate, isoWithOffset } from '../util/time';
import {
  dayPreview,
  exerciseKey,
  loggedName,
  setVolume,
  weekRange,
  type Load,
  type PlanRow,
  type RepUnit,
  type SessionItem,
} from './program';
import { defaultMachine } from './cardio';

const EVENT = 'phred:lifting-changed';
export const LIFTING_EVENT = EVENT;
const notify = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(EVENT));
/** Tells every training screen to reload (manual workouts and links use it too). */
export const notifyLifting = notify;

/** localStorage key: the session in progress, read at launch (synchronously) to reopen it. */
export const ACTIVE_WORKOUT_KEY = 'phred.activeWorkout';
function rememberActive(id: number | null) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (id == null) localStorage.removeItem(ACTIVE_WORKOUT_KEY);
    else localStorage.setItem(ACTIVE_WORKOUT_KEY, String(id));
  } catch {
    /* private mode: the Training tab still offers Resume */
  }
}
export function rememberedActive(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(ACTIVE_WORKOUT_KEY);
  } catch {
    return null;
  }
}

// ---- programs

export const activeProgram = (db: HealthDB) => db.programs.where('status').equals('active').first();

/**
 * Import: `replaceId` replaces that program's plan (name and start date too); otherwise a new
 * program becomes the active one and the old active one is retired. Sessions and sets are never
 * touched (history is linked by exercise name).
 */
export async function importProgram(
  db: HealthDB,
  p: { rows: PlanRow[]; csv: string; name: string; startDate: string; replaceId?: number | null },
  now = new Date(),
): Promise<number> {
  const at = isoWithOffset(now);
  const id = await db.transaction('rw', db.programs, async () => {
    if (p.replaceId != null) {
      const old = await db.programs.get(p.replaceId);
      if (old) {
        await db.programs.update(p.replaceId, { rows: p.rows, csv: p.csv, name: p.name, startDate: p.startDate, updatedAt: at });
        return p.replaceId;
      }
    }
    for (const a of await db.programs.where('status').equals('active').toArray()) await db.programs.update(a.id!, { status: 'retired', retiredAt: at, updatedAt: at });
    return (await db.programs.add({ name: p.name, startDate: p.startDate, status: 'active', rows: p.rows, csv: p.csv, retiredAt: null, source: 'import', createdAt: at, updatedAt: at })) as number;
  });
  notify();
  return id;
}

export async function updateProgram(db: HealthDB, id: number, patch: Partial<Pick<Program, 'name' | 'startDate'>>) {
  await db.programs.update(id, { ...patch, updatedAt: isoWithOffset() });
  notify();
}

export async function retireProgram(db: HealthDB, id: number) {
  const at = isoWithOffset();
  await db.programs.update(id, { status: 'retired', retiredAt: at, updatedAt: at });
  notify();
}

/** Makes a retired program the active one (the active one is retired). */
export async function activateProgram(db: HealthDB, id: number) {
  const at = isoWithOffset();
  await db.transaction('rw', db.programs, async () => {
    for (const a of await db.programs.where('status').equals('active').toArray()) if (a.id !== id) await db.programs.update(a.id!, { status: 'retired', retiredAt: at, updatedAt: at });
    await db.programs.update(id, { status: 'active', retiredAt: null, updatedAt: at });
  });
  notify();
}

// ---- sessions

export const activeSession = (db: HealthDB) => db.workoutSessions.where('status').equals('active').first();

/** The last session (other than `exceptSessionId`) with done sets for this exercise. */
export async function lastSetsFor(db: HealthDB, name: string, exceptSessionId?: number): Promise<{ date: string; sessionId: number; sets: WorkoutSet[] } | null> {
  const sets = (await db.workoutSets.where('exerciseKey').equals(exerciseKey(name)).toArray()).filter((s) => s.done && s.sessionId !== exceptSessionId);
  if (!sets.length) return null;
  const sessions = new Map((await db.workoutSessions.bulkGet([...new Set(sets.map((s) => s.sessionId))])).filter(Boolean).map((s) => [s!.id!, s!]));
  let best: WorkoutSession | null = null;
  for (const s of sessions.values()) if (!best || s.startedAt > best.startedAt) best = s;
  if (!best) return null;
  return { date: best.date, sessionId: best.id!, sets: sets.filter((s) => s.sessionId === best!.id).sort((a, b) => a.idx - b.idx) };
}

/** Weight to prefill for set n: last time's set n, else its last set; bodyweight 0; band none. */
export function prefillWeight(load: Load | null, last: WorkoutSet[] | undefined, n: number): number | null {
  if (load === 'band') return null;
  const w = last?.length ? (last[Math.min(n, last.length - 1)].weightLb ?? null) : null;
  if (w != null) return w;
  return load === 'bodyweight' ? 0 : null;
}

function newSet(sessionId: number, date: string, item: SessionItem, idx: number, weightLb: number | null): WorkoutSet {
  const name = loggedName(item);
  return {
    sessionId,
    date,
    itemId: item.id,
    exercise: name,
    exerciseKey: exerciseKey(name),
    idx,
    weightLb,
    reps: null,
    repsLeft: null,
    unit: item.unit,
    load: item.load,
    perSide: item.perSide,
    done: false,
    loggedAt: null,
    source: 'manual',
  };
}

/**
 * Start: the program's day for the chosen weekday (its plan week from the start date; before the
 * start date, week 1) → the session and a blank set row per set (weights from last time).
 */
export async function startSession(db: HealthDB, program: Program, weekday: number, now = new Date(), week?: number): Promise<number> {
  const date = isoDate(now);
  const { week: w, day, items: planned } = dayPreview(program.rows, program.startDate, date, weekday, week);
  if (!day) throw new Error('That day has nothing planned.');
  // Cardio (D83) and stretches (D87) always start with the plan's minutes, never last time's; cardio also gets a default machine.
  const before = planned.some((i) => i.kind === 'cardio') ? await db.workoutSessions.toArray() : [];
  const items = planned.map((i) => {
    if (i.kind === 'cardio') return { ...i, actualMin: i.minutes, machine: defaultMachine(i.name, before) };
    return i.kind === 'stretch' ? { ...i, actualMin: i.minutes } : i;
  });
  const lasts = new Map<string, WorkoutSet[]>();
  for (const i of items) if (i.kind === 'exercise') lasts.set(i.id, (await lastSetsFor(db, loggedName(i)))?.sets ?? []);
  const at = isoWithOffset(now);
  const id = await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    const sid = (await db.workoutSessions.add({
      date,
      status: 'active',
      startedAt: at,
      endedAt: null,
      programId: program.id ?? null,
      programName: program.name,
      week: w,
      phase: day.phase,
      dayName: day.dayName,
      weekday,
      weekNotes: day.settings.notes,
      items,
      source: 'manual',
      createdAt: at,
      updatedAt: at,
    })) as number;
    const rows: WorkoutSet[] = [];
    for (const i of items) for (let n = 0; n < i.sets; n++) rows.push(newSet(sid, date, i, n, prefillWeight(i.load, lasts.get(i.id), n)));
    if (rows.length) await db.workoutSets.bulkAdd(rows);
    return sid;
  });
  rememberActive(id);
  notify();
  return id;
}

export interface SessionData {
  session: WorkoutSession;
  sets: WorkoutSet[];
}

export async function loadSession(db: HealthDB, id: number): Promise<SessionData | null> {
  const session = await db.workoutSessions.get(id);
  if (!session) return null;
  const sets = (await db.workoutSets.where('sessionId').equals(id).toArray()).sort((a, b) => a.idx - b.idx || a.id! - b.id!);
  return { session, sets };
}

/** A set's typed values or ✓. Written as typed. */
export async function updateSet(db: HealthDB, id: number, patch: Partial<Pick<WorkoutSet, 'weightLb' | 'reps' | 'repsLeft' | 'done'>>, now = new Date()) {
  const extra: Partial<WorkoutSet> = {};
  if (patch.done === true) extra.loggedAt = isoWithOffset(now);
  if (patch.done === false) extra.loggedAt = null;
  await db.workoutSets.update(id, { ...patch, ...extra });
  notify();
}

async function updateItem(db: HealthDB, sessionId: number, itemId: string, patch: Partial<SessionItem>) {
  await db.transaction('rw', db.workoutSessions, async () => {
    const s = await db.workoutSessions.get(sessionId);
    if (!s) return;
    await db.workoutSessions.update(sessionId, { items: s.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)), updatedAt: isoWithOffset() });
  });
  notify();
}

export const setSkipped = (db: HealthDB, sessionId: number, itemId: string, skipped: boolean) => updateItem(db, sessionId, itemId, { skipped });
export const setItemNote = (db: HealthDB, sessionId: number, itemId: string, note: string) => updateItem(db, sessionId, itemId, { note });
export const setItemDone = (db: HealthDB, sessionId: number, itemId: string, done: boolean) => updateItem(db, sessionId, itemId, { done });

/** A cardio item's minutes and machine (D83), or a stretch's minutes (D87). */
export const setTimed = (db: HealthDB, sessionId: number, itemId: string, patch: Partial<Pick<SessionItem, 'actualMin' | 'machine'>>) => updateItem(db, sessionId, itemId, patch);

/** Add a set: a copy of the item's last set's weight. */
export async function addSet(db: HealthDB, sessionId: number, itemId: string): Promise<void> {
  await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    const s = await db.workoutSessions.get(sessionId);
    const item = s?.items.find((i) => i.id === itemId);
    if (!s || !item) return;
    const sets = (await db.workoutSets.where('sessionId').equals(sessionId).toArray()).filter((x) => x.itemId === itemId).sort((a, b) => a.idx - b.idx);
    const prev = sets[sets.length - 1];
    await db.workoutSets.add(newSet(sessionId, s.date, item, (prev?.idx ?? -1) + 1, prev ? prev.weightLb : prefillWeight(item.load, undefined, 0)));
  });
  notify();
}

export async function removeSet(db: HealthDB, setId: number) {
  await db.workoutSets.delete(setId);
  notify();
}

/**
 * Swap to the plan's alternative (or back). Sets are then logged under that name, with its own
 * history: not-done sets take its last weights.
 */
export async function swapItem(db: HealthDB, sessionId: number, itemId: string, swapped: boolean) {
  const s = await db.workoutSessions.get(sessionId);
  const item = s?.items.find((i) => i.id === itemId);
  if (!s || !item || (swapped && !item.swapName)) return;
  const next = { ...item, swapped };
  const name = loggedName(next);
  const last = (await lastSetsFor(db, name, sessionId))?.sets;
  await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    await db.workoutSessions.update(sessionId, { items: s.items.map((i) => (i.id === itemId ? next : i)), updatedAt: isoWithOffset() });
    const sets = (await db.workoutSets.where('sessionId').equals(sessionId).toArray()).filter((x) => x.itemId === itemId).sort((a, b) => a.idx - b.idx);
    for (const [n, x] of sets.entries())
      await db.workoutSets.update(x.id!, { exercise: name, exerciseKey: exerciseKey(name), ...(x.done ? {} : { weightLb: prefillWeight(item.load, last, n) }) });
  });
  notify();
}

/** "Try +10 lb": the not-done sets get the new weight. */
export async function applyWeight(db: HealthDB, sessionId: number, itemId: string, weightLb: number) {
  await db.transaction('rw', db.workoutSets, async () => {
    for (const x of await db.workoutSets.where('sessionId').equals(sessionId).toArray()) if (x.itemId === itemId && !x.done) await db.workoutSets.update(x.id!, { weightLb });
  });
  notify();
}

/** An exercise that isn't in the plan, added at the end. */
export async function addExtra(db: HealthDB, sessionId: number, e: { name: string; load: Load; unit: RepUnit; perSide: boolean; sets: number }): Promise<string | null> {
  const name = e.name.trim().replace(/\s+/g, ' ');
  if (!name) return null;
  const s = await db.workoutSessions.get(sessionId);
  if (!s) return null;
  const last = (await lastSetsFor(db, name, sessionId))?.sets;
  const id = `x${Date.now().toString(36)}`;
  const item: SessionItem = {
    id,
    kind: 'exercise',
    name,
    swapName: '',
    swapReason: '',
    swapped: false,
    order: Math.max(0, ...s.items.map((i) => i.order)) + 1,
    pair: '',
    sets: e.sets,
    repsLow: null,
    repsHigh: null,
    unit: e.unit,
    perSide: e.perSide,
    load: e.load,
    stepLb: null,
    repsLeft: '',
    minutes: null,
    optional: false,
    easy: false,
    notes: '',
    extra: true,
    skipped: false,
    done: false,
    note: '',
  };
  await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    await db.workoutSessions.update(sessionId, { items: [...s.items, item], updatedAt: isoWithOffset() });
    const rows: WorkoutSet[] = [];
    for (let n = 0; n < e.sets; n++) rows.push(newSet(sessionId, s.date, item, n, prefillWeight(e.load, last, n)));
    await db.workoutSets.bulkAdd(rows);
  });
  notify();
  return id;
}

/** Removes an exercise added during the session (and its sets). */
export async function removeExtra(db: HealthDB, sessionId: number, itemId: string) {
  await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    const s = await db.workoutSessions.get(sessionId);
    if (!s) return;
    await db.workoutSessions.update(sessionId, { items: s.items.filter((i) => i.id !== itemId), updatedAt: isoWithOffset() });
    for (const x of await db.workoutSets.where('sessionId').equals(sessionId).toArray()) if (x.itemId === itemId) await db.workoutSets.delete(x.id!);
  });
  notify();
}

/** Finish: the end time is the Finish tap. */
export async function finishSession(db: HealthDB, id: number, now = new Date()) {
  const at = isoWithOffset(now);
  await db.workoutSessions.update(id, { status: 'done', endedAt: at, updatedAt: at });
  if (rememberedActive() === String(id)) rememberActive(null);
  notify();
}

/** Change a session's start and end (D70 picker). The date (and its sets' dates) follow the start. */
export async function moveSession(db: HealthDB, id: number, startedAt: string, endedAt: string | null) {
  const date = dayOf(startedAt);
  await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    await db.workoutSessions.update(id, { startedAt, endedAt, date, updatedAt: isoWithOffset() });
    await db.workoutSets.where('sessionId').equals(id).modify({ date });
  });
  notify();
}

export async function deleteSession(db: HealthDB, id: number): Promise<SessionData | null> {
  const data = await loadSession(db, id);
  if (!data) return null;
  await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    await db.workoutSets.where('sessionId').equals(id).delete();
    await db.workoutSessions.delete(id);
  });
  if (rememberedActive() === String(id)) rememberActive(null);
  notify();
  return data;
}

/** Undo a delete: the same rows back. */
export async function restoreSession(db: HealthDB, data: SessionData) {
  await db.transaction('rw', db.workoutSessions, db.workoutSets, async () => {
    await db.workoutSessions.put(data.session);
    await db.workoutSets.bulkPut(data.sets);
  });
  if (data.session.status === 'active') rememberActive(data.session.id!);
  notify();
}

// ---- history and volume

export interface HistoryEntry {
  session: WorkoutSession;
  sets: WorkoutSet[];
}

/** Every session with done sets of this exercise, newest first. */
export async function exerciseHistory(db: HealthDB, name: string): Promise<HistoryEntry[]> {
  const sets = (await db.workoutSets.where('exerciseKey').equals(exerciseKey(name)).toArray()).filter((s) => s.done);
  const ids = [...new Set(sets.map((s) => s.sessionId))];
  const sessions = (await db.workoutSessions.bulkGet(ids)).filter((s): s is WorkoutSession => !!s);
  return sessions
    .map((session) => ({ session, sets: sets.filter((s) => s.sessionId === session.id).sort((a, b) => a.idx - b.idx) }))
    .sort((a, b) => (a.session.startedAt < b.session.startedAt ? 1 : -1));
}

/** Lb lifted Monday–Sunday of the week containing `today` (done sets only). */
export async function weekVolume(db: HealthDB, today: string): Promise<number> {
  const { from, to } = weekRange(today);
  const sets = await db.workoutSets.where('date').between(from, to, true, true).toArray();
  return sets.filter((s) => s.done).reduce((t, s) => t + setVolume(s), 0);
}

/** Every exercise name logged before (for the "add exercise" suggestions). */
export async function loggedExerciseNames(db: HealthDB): Promise<string[]> {
  const seen = new Map<string, string>();
  await db.workoutSets.each((s) => {
    if (!seen.has(s.exerciseKey)) seen.set(s.exerciseKey, s.exercise);
  });
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// ---- hooks

export interface LiftingData {
  program: Program | null;
  retired: Program[];
  active: WorkoutSession | null;
  sessions: WorkoutSession[];
  /** Manual workouts (D74), for the gym days. */
  manual: ManualWorkout[];
  weekLb: number;
}

export async function loadLifting(db: HealthDB, today = isoDate(new Date())): Promise<LiftingData> {
  const programs = await db.programs.toArray();
  const sessions = (await db.workoutSessions.toArray()).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  return {
    program: programs.find((p) => p.status === 'active') ?? null,
    retired: programs.filter((p) => p.status === 'retired').sort((a, b) => ((a.retiredAt ?? '') < (b.retiredAt ?? '') ? 1 : -1)),
    active: sessions.find((s) => s.status === 'active') ?? null,
    sessions,
    manual: await db.manualWorkouts.toArray(),
    weekLb: await weekVolume(db, today),
  };
}

export function useLifting(db: HealthDB): LiftingData | null {
  const [data, setData] = useState<LiftingData | null>(null);
  const load = useCallback(() => {
    loadLifting(db).then(setData);
  }, [db]);
  useEffect(() => {
    load();
    window.addEventListener(EVENT, load);
    return () => window.removeEventListener(EVENT, load);
  }, [load]);
  return data;
}
