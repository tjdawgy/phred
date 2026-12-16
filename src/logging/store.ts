// Reading and writing the manual water/caffeine logs (all source "manual").
import { useEffect, useState } from 'react';
import type { CaffeineEntry, CaffeineTarget, DrinkPreset, HealthDB, WaterEntry, WaterTarget } from '../db';
import { isoDate, isoWithOffset } from '../util/time';
import { dayOf } from './day';
import { DEFAULT_CAFFEINE, DEFAULT_WATER, targetFor } from './targets';

export const BOTTLES_KEY = 'water.bottles';
export const SEEDED_KEY = 'logging.seeded';
export const DEFAULT_BOTTLES = [8, 16, 20, 32];

export const SEED_DRINKS: Omit<DrinkPreset, 'id'>[] = [
  { name: 'Brewed coffee', mg: 95, oz: 8, countsAsWater: true, order: 0, note: 'edit to match your label', source: 'manual' },
  { name: 'Espresso shot', mg: 63, oz: null, countsAsWater: false, order: 1, note: 'edit to match your label', source: 'manual' },
  { name: 'Energy drink', mg: 160, oz: 16, countsAsWater: false, order: 2, note: 'edit to match your label', source: 'manual' },
];

// ---- change notifications, so every screen reloads after an edit
const EVENT = 'phred:logs-changed';
export const notifyChanged = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(EVENT));

/** A number that goes up whenever logs, drinks or targets change. */
export function useLogsVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const on = () => setV((x) => x + 1);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return v;
}

/** First run: the three example drinks, default bottles and targets. Runs once. */
export async function ensureDefaults(db: HealthDB): Promise<void> {
  await db.transaction('rw', db.settings, db.drinkPresets, db.targets, async () => {
    if (await db.settings.get(SEEDED_KEY)) return;
    await db.drinkPresets.bulkAdd(SEED_DRINKS.map((d) => ({ ...d })));
    if ((await db.targets.where('kind').equals('water').count()) === 0) await db.targets.add({ ...DEFAULT_WATER });
    if ((await db.targets.where('kind').equals('caffeine').count()) === 0) await db.targets.add({ ...DEFAULT_CAFFEINE });
    if (!(await db.settings.get(BOTTLES_KEY))) await db.settings.put({ key: BOTTLES_KEY, value: DEFAULT_BOTTLES });
    await db.settings.put({ key: SEEDED_KEY, value: true });
  });
}

// ---- entries
export async function addWater(db: HealthDB, oz: number, time = isoWithOffset()): Promise<number> {
  const id = await db.waterEntries.add({ time, date: dayOf(time), oz, source: 'manual' });
  notifyChanged();
  return id as number;
}

export async function addCaffeine(
  db: HealthDB,
  e: { mg: number; drinkName: string; drinkId?: number | null; oz?: number | null; countsAsWater?: boolean },
  time = isoWithOffset(),
): Promise<number> {
  const id = await db.caffeineEntries.add({
    time,
    date: dayOf(time),
    mg: e.mg,
    drinkId: e.drinkId ?? null,
    drinkName: e.drinkName,
    oz: e.oz ?? null,
    countsAsWater: !!e.countsAsWater && e.oz != null,
    source: 'manual',
  });
  notifyChanged();
  return id as number;
}

export const addDrink = (db: HealthDB, d: DrinkPreset, time?: string) =>
  addCaffeine(db, { mg: d.mg, drinkName: d.name, drinkId: d.id ?? null, oz: d.oz, countsAsWater: d.countsAsWater }, time);

export async function updateWater(db: HealthDB, id: number, oz: number, time: string) {
  await db.waterEntries.update(id, { oz, time, date: dayOf(time) });
  notifyChanged();
}

export async function updateCaffeine(db: HealthDB, id: number, mg: number, time: string) {
  await db.caffeineEntries.update(id, { mg, time, date: dayOf(time) });
  notifyChanged();
}

export async function deleteWater(db: HealthDB, id: number) {
  await db.waterEntries.delete(id);
  notifyChanged();
}

export async function deleteCaffeine(db: HealthDB, id: number) {
  await db.caffeineEntries.delete(id);
  notifyChanged();
}

const byTime = <T extends { time: string }>(a: T, b: T) => new Date(a.time).getTime() - new Date(b.time).getTime();

export async function waterOn(db: HealthDB, dates: string[]): Promise<WaterEntry[]> {
  return (await db.waterEntries.where('date').anyOf(dates).toArray()).sort(byTime);
}

export async function caffeineOn(db: HealthDB, dates: string[]): Promise<CaffeineEntry[]> {
  return (await db.caffeineEntries.where('date').anyOf(dates).toArray()).sort(byTime);
}

/** Water oz from a caffeine drink that "counts as water". */
export const waterFromDrink = (e: CaffeineEntry) => (e.countsAsWater && e.oz != null ? e.oz : 0);

/** A day's water total: water entries plus drinks that count as water. */
export function waterTotal(date: string, water: WaterEntry[], caffeine: CaffeineEntry[]): number {
  return (
    water.filter((w) => w.date === date).reduce((s, w) => s + w.oz, 0) +
    caffeine.filter((c) => c.date === date).reduce((s, c) => s + waterFromDrink(c), 0)
  );
}

// ---- drinks
export async function listDrinks(db: HealthDB): Promise<DrinkPreset[]> {
  return db.drinkPresets.orderBy('order').toArray();
}

export async function saveDrink(db: HealthDB, d: DrinkPreset) {
  const clean: DrinkPreset = { ...d, countsAsWater: d.countsAsWater && d.oz != null, source: 'manual' };
  delete clean.note; // edited → no longer an unedited example
  if (clean.id != null) await db.drinkPresets.put(clean);
  else {
    const last = await db.drinkPresets.orderBy('order').last();
    await db.drinkPresets.add({ ...clean, order: (last?.order ?? -1) + 1 });
  }
  notifyChanged();
}

export async function deleteDrink(db: HealthDB, id: number) {
  await db.drinkPresets.delete(id);
  notifyChanged();
}

/** Move a drink up (-1) or down (+1) in the list. */
export async function moveDrink(db: HealthDB, id: number, dir: -1 | 1) {
  const list = await listDrinks(db);
  const i = list.findIndex((d) => d.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await db.transaction('rw', db.drinkPresets, () => Promise.all(list.map((d, k) => db.drinkPresets.update(d.id!, { order: k }))));
  notifyChanged();
}

// ---- bottle sizes
export async function getBottles(db: HealthDB): Promise<number[]> {
  const v = (await db.settings.get(BOTTLES_KEY))?.value;
  return Array.isArray(v) ? (v as number[]) : DEFAULT_BOTTLES;
}

export async function setBottles(db: HealthDB, bottles: number[]) {
  await db.settings.put({ key: BOTTLES_KEY, value: bottles });
  notifyChanged();
}

// ---- targets (each save is a version starting today; same-day saves update it)
export async function waterTargets(db: HealthDB): Promise<WaterTarget[]> {
  return (await db.targets.where('kind').equals('water').toArray()) as WaterTarget[];
}

export async function caffeineTargets(db: HealthDB): Promise<CaffeineTarget[]> {
  return (await db.targets.where('kind').equals('caffeine').toArray()) as CaffeineTarget[];
}

export async function saveTarget(db: HealthDB, t: Omit<WaterTarget, 'id' | 'startDate'> | Omit<CaffeineTarget, 'id' | 'startDate'>, today = isoDate(new Date())) {
  const versions = await db.targets.where('kind').equals(t.kind).toArray();
  const current = targetFor(versions, today);
  const row = { ...t, startDate: today, source: 'manual' as const };
  if (current && current.startDate === today && current.id != null) await db.targets.put({ ...row, id: current.id } as WaterTarget | CaffeineTarget);
  else await db.targets.add(row as WaterTarget | CaffeineTarget);
  notifyChanged();
}
