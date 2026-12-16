// Reading and writing the manual water/caffeine logs (all source "manual").
// The drinks library builds itself from what's logged: nothing is seeded.
import { useEffect, useState } from 'react';
import type { CaffeineEntry, Drink, HealthDB, WaterEntry } from '../db';
import { drinkKey } from '../migrations';
import { isoWithOffset } from '../util/time';
import { atLocal, dayOf } from './day';

export { drinkKey };

/** Shown for an entry logged with only mg. */
export const NO_NAME = 'Caffeine';
export const displayName = (e: Pick<CaffeineEntry, 'drinkName'>) => e.drinkName.trim() || NO_NAME;

// ---- change notifications, so every screen reloads after an edit
const EVENT = 'phred:logs-changed';
export const notifyChanged = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(EVENT));

/** A number that goes up whenever logs or drinks change. */
export function useLogsVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const on = () => setV((x) => x + 1);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return v;
}

// ---- the Add sheets' forms
/** A typed amount: a number > 0 (comma or dot decimals), else null. */
export function parseAmount(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export interface WaterForm {
  amount: string; // as typed
  time: string; // "HH:mm" today
}

/** Water form → entry values, or null if the amount or time isn't valid. */
export function waterFromForm(f: WaterForm, today: string): { oz: number; time: string } | null {
  const oz = parseAmount(f.amount);
  if (oz == null || !/^\d{2}:\d{2}$/.test(f.time)) return null;
  return { oz, time: atLocal(today, f.time) };
}

export interface CaffeineForm {
  name: string; // optional
  mg: string;
  oz: string; // optional
  countsAsWater: boolean;
  time: string; // "HH:mm" today
}

export interface NewCaffeine {
  drinkName: string; // '' = just mg (shown as "Caffeine")
  mg: number;
  oz: number | null;
  countsAsWater: boolean;
  time: string;
}

/** Caffeine form → entry values, or null if mg, fl oz or time isn't valid. */
export function caffeineFromForm(f: CaffeineForm, today: string): NewCaffeine | null {
  const mg = parseAmount(f.mg);
  const oz = f.oz.trim() === '' ? null : parseAmount(f.oz);
  if (mg == null || (f.oz.trim() !== '' && oz == null) || !/^\d{2}:\d{2}$/.test(f.time)) return null;
  return {
    drinkName: f.name.trim().replace(/\s+/g, ' '),
    mg,
    oz,
    countsAsWater: f.countsAsWater && oz != null,
    time: atLocal(today, f.time),
  };
}

/** Values to prefill when a known drink name is picked or typed (case-insensitive), else null. */
export function prefillFor(name: string, drinks: Drink[]): Pick<CaffeineForm, 'mg' | 'oz' | 'countsAsWater'> & { name: string } | null {
  const key = drinkKey(name);
  const d = key ? drinks.find((x) => x.key === key) : undefined;
  if (!d) return null;
  return { name: d.name, mg: String(d.mg), oz: d.oz == null ? '' : String(d.oz), countsAsWater: d.countsAsWater };
}

/** Autocomplete: drinks whose name contains the typed text (starts-with first), max 5. */
export function suggestDrinks(text: string, drinks: Drink[]): Drink[] {
  const q = drinkKey(text);
  if (!q) return [];
  return drinks
    .filter((d) => d.key.includes(q) && d.key !== q)
    .sort((a, b) => Number(b.key.startsWith(q)) - Number(a.key.startsWith(q)) || b.uses - a.uses)
    .slice(0, 5);
}

// ---- recent chips (optional shortcuts; tapping fills the form)
export const RECENT_DAYS = 30;
export const RECENT_MIN_ENTRIES = 3; // chips stay hidden until a few entries exist

/** Up to 4 most-used water amounts in the last 30 days (ties: most recent first). */
export function recentAmounts(entries: Pick<WaterEntry, 'oz' | 'time'>[], now = new Date(), max = 4): number[] {
  const since = now.getTime() - RECENT_DAYS * 86400000;
  const recent = entries.filter((e) => new Date(e.time).getTime() >= since);
  if (recent.length < RECENT_MIN_ENTRIES) return [];
  const stats = new Map<number, { count: number; last: number }>();
  for (const e of recent) {
    const s = stats.get(e.oz) ?? { count: 0, last: 0 };
    s.count++;
    s.last = Math.max(s.last, new Date(e.time).getTime());
    stats.set(e.oz, s);
  }
  return [...stats.entries()]
    .sort(([, a], [, b]) => b.count - a.count || b.last - a.last)
    .slice(0, max)
    .map(([oz]) => oz);
}

/** Up to 3 most recently logged drinks. */
export function recentDrinks(drinks: Drink[], max = 3): Drink[] {
  return drinks
    .filter((d) => d.lastUsedAt)
    .sort((a, b) => new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime())
    .slice(0, max);
}

// ---- entries
export async function addWater(db: HealthDB, oz: number, time = isoWithOffset()): Promise<number> {
  const id = await db.waterEntries.add({ time, date: dayOf(time), oz, source: 'manual' });
  notifyChanged();
  return id as number;
}

/**
 * Log caffeine. A named drink also updates the drinks library with these
 * values (so next time they're prefilled). Just mg → no library entry.
 */
export async function addCaffeine(db: HealthDB, c: NewCaffeine): Promise<number> {
  const name = c.drinkName.trim();
  const countsAsWater = c.countsAsWater && c.oz != null;
  const id = await db.transaction('rw', db.caffeineEntries, db.drinks, async () => {
    let drinkId: number | null = null;
    if (name) {
      const key = drinkKey(name);
      const prev = await db.drinks.where('key').equals(key).first();
      const lastUsedAt = prev?.lastUsedAt && new Date(prev.lastUsedAt) > new Date(c.time) ? prev.lastUsedAt : c.time;
      const isLatest = lastUsedAt === c.time;
      const row: Drink = {
        key,
        name: isLatest || !prev ? name : prev.name,
        mg: isLatest || !prev ? c.mg : prev.mg,
        oz: isLatest || !prev ? c.oz : prev.oz,
        countsAsWater: isLatest || !prev ? countsAsWater : prev.countsAsWater,
        lastUsedAt,
        uses: (prev?.uses ?? 0) + 1,
        source: 'manual',
      };
      drinkId = prev?.id != null ? (await db.drinks.put({ ...row, id: prev.id }), prev.id) : ((await db.drinks.add(row)) as number);
    }
    return db.caffeineEntries.add({
      time: c.time,
      date: dayOf(c.time),
      mg: c.mg,
      drinkId,
      drinkName: name,
      oz: c.oz,
      countsAsWater,
      source: 'manual',
    });
  });
  notifyChanged();
  return id as number;
}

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

// ---- drinks library (rename, change default mg, delete)
export async function listDrinks(db: HealthDB): Promise<Drink[]> {
  return (await db.drinks.toArray()).sort((a, b) => a.name.localeCompare(b.name));
}

/** Returns an error message, or null when saved. Renaming also renames that drink's past entries. */
export async function editDrink(db: HealthDB, id: number, name: string, mg: number): Promise<string | null> {
  const clean = name.trim().replace(/\s+/g, ' ');
  const key = drinkKey(clean);
  if (!key) return 'Give the drink a name.';
  const result = await db.transaction('rw', db.drinks, db.caffeineEntries, async () => {
    const clash = await db.drinks.where('key').equals(key).first();
    if (clash && clash.id !== id) return `You already have a drink called "${clash.name}".`;
    await db.drinks.update(id, { name: clean, key, mg });
    await db.caffeineEntries.where('drinkId').equals(id).modify({ drinkName: clean });
    return null;
  });
  notifyChanged();
  return result;
}

/** Removes a drink from the list. Logged entries keep their name. */
export async function deleteDrink(db: HealthDB, id: number) {
  await db.transaction('rw', db.drinks, db.caffeineEntries, async () => {
    await db.drinks.delete(id);
    await db.caffeineEntries.where('drinkId').equals(id).modify({ drinkId: null });
  });
  notifyChanged();
}

/** Water entries from the last 30 days (for the Recent chips). */
export async function recentWater(db: HealthDB, now = new Date()): Promise<WaterEntry[]> {
  const since = new Date(now.getTime() - RECENT_DAYS * 86400000);
  return db.waterEntries.where('date').aboveOrEqual(dayOf(isoWithOffset(since))).toArray();
}
