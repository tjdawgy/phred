// Manual workouts (D74), Dexie side. Changes fire the lifting event so every training screen reloads.
import type { HealthDB, ManualWorkout } from '../db';
import { dayOf } from '../logging/day';
import { isoWithOffset } from '../util/time';
import type { ManualValues } from './manual';
import { notifyLifting } from './store';

export interface ManualInput extends ManualValues {
  start: string; // ISO with offset
  notes: string;
  gymDay: boolean;
}

export async function addManual(db: HealthDB, m: ManualInput, now = new Date()): Promise<number> {
  const at = isoWithOffset(now);
  const id = (await db.manualWorkouts.add({ ...m, notes: m.notes.trim(), date: dayOf(m.start), source: 'manual', createdAt: at, updatedAt: at })) as number;
  notifyLifting();
  return id;
}

/** Saves an edit; returns the row as it was (for Undo). */
export async function updateManual(db: HealthDB, id: number, m: ManualInput, now = new Date()): Promise<ManualWorkout | null> {
  const before = (await db.manualWorkouts.get(id)) ?? null;
  if (!before) return null;
  await db.manualWorkouts.put({ ...before, ...m, notes: m.notes.trim(), date: dayOf(m.start), updatedAt: isoWithOffset(now) });
  notifyLifting();
  return before;
}

export async function deleteManual(db: HealthDB, id: number): Promise<ManualWorkout | null> {
  const row = (await db.manualWorkouts.get(id)) ?? null;
  if (row) await db.manualWorkouts.delete(id);
  notifyLifting();
  return row;
}

/** Undo: the same row back (an add's Undo deletes it). */
export async function restoreManual(db: HealthDB, row: ManualWorkout) {
  await db.manualWorkouts.put(row);
  notifyLifting();
}
