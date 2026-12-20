// Reading and writing weigh-ins (source "manual"). One per date (D38).
import { useEffect, useState } from 'react';
import type { HealthDB, WeightEntry } from '../db';
import { GOALS_EVENT, loadGoals, type Goals } from '../goals';
import { atLocal, hhmmOf } from '../logging/day';
import { isoWithOffset } from '../util/time';
import { round1 } from './weight';

const EVENT = 'phred:weights-changed';
export const WEIGHTS_EVENT = EVENT;
const notify = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(EVENT));

export const weightOn = (db: HealthDB, date: string) => db.weights.where('date').equals(date).first();

/** All weigh-ins, oldest first. */
export const listWeights = (db: HealthDB) => db.weights.orderBy('date').toArray();

/** The time stored with a weigh-in: now for today, else that date at the current clock time. */
export function weighInTime(date: string, now = new Date()): string {
  const nowIso = isoWithOffset(now);
  return nowIso.slice(0, 10) === date ? nowIso : atLocal(date, hhmmOf(nowIso));
}

/**
 * Saves the weigh-in for a date. If that date already has one it is replaced
 * (the screen asks first; createdAt is kept). `time`: "HH:mm" picked on the sheet
 * (D70); without it, `weighInTime`. Returns the entry's id.
 */
export async function saveWeight(db: HealthDB, date: string, lb: number, now = new Date(), time?: string): Promise<number> {
  const stamp = isoWithOffset(now);
  const id = await db.transaction('rw', db.weights, async () => {
    const existing = await weightOn(db, date);
    const row: WeightEntry = {
      date,
      lb: round1(lb),
      time: time ? atLocal(date, time) : weighInTime(date, now),
      source: 'manual',
      createdAt: existing?.createdAt ?? stamp,
      updatedAt: stamp,
    };
    if (existing?.id != null) {
      await db.weights.put({ ...row, id: existing.id });
      return existing.id;
    }
    return (await db.weights.add(row)) as number;
  });
  notify();
  return id;
}

/**
 * Edits a weigh-in (weight, date and/or time "HH:mm"). Moving it onto a date that
 * already has one replaces that one (the screen asks first).
 */
export async function updateWeight(db: HealthDB, id: number, date: string, lb: number, now = new Date(), time?: string): Promise<void> {
  await db.transaction('rw', db.weights, async () => {
    const row = await db.weights.get(id);
    if (!row) return;
    const other = await weightOn(db, date);
    if (other && other.id !== id) await db.weights.delete(other.id!);
    const moved = row.date !== date;
    await db.weights.put({
      ...row,
      date,
      lb: round1(lb),
      time: time ? atLocal(date, time) : moved ? weighInTime(date, now) : row.time,
      updatedAt: isoWithOffset(now),
    });
  });
  notify();
}

export async function deleteWeight(db: HealthDB, id: number): Promise<WeightEntry | undefined> {
  const row = await db.weights.get(id);
  await db.weights.delete(id);
  notify();
  return row;
}

/** Puts a deleted weigh-in back (Undo). */
export async function restoreWeight(db: HealthDB, row: WeightEntry): Promise<void> {
  if (await weightOn(db, row.date)) return; // the date was filled again meanwhile
  await db.weights.put(row);
  notify();
}

export interface WeightData {
  weights: WeightEntry[];
  goals: Goals;
}

/** Weigh-ins and goals, reloaded when either changes. */
export function useWeights(db: HealthDB, version = 0): WeightData | null {
  const [data, setData] = useState<WeightData | null>(null);
  useEffect(() => {
    const load = () => Promise.all([listWeights(db), loadGoals(db)]).then(([weights, goals]) => setData({ weights, goals }));
    load();
    window.addEventListener(EVENT, load);
    window.addEventListener(GOALS_EVENT, load);
    return () => {
      window.removeEventListener(EVENT, load);
      window.removeEventListener(GOALS_EVENT, load);
    };
  }, [db, version]);
  return data;
}
