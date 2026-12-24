// Reading and writing foods and food logs (Dexie). The library builds itself
// from what's logged (D32, D49): saving an entry adds its food automatically.
import { useEffect, useState } from 'react';
import type { CaffeineEntry, Food, FoodLog, HealthDB, Meal, Nutrients, Portion, ProviderApproval, SavedMeal, SavedMealItem, SupplementItem, SupplementLog } from '../db';
import { SUPPLEMENTS_EVENT } from '../supplements/store';
import { GOALS_EVENT, loadGoals, type Goals } from '../goals';
import { dayOf } from '../logging/day';
import { viewDay } from '../logging/when';
import { addDays } from '../weight/weight';
import { isoDate, isoWithOffset } from '../util/time';
import { CLAUDE_SOURCE, claudeFood, type ClaudeItem } from './claudeImport';
import { entryKind, entryValues } from './food';
import type { FoodData } from './usda';

export const FOOD_EVENT = 'phred:food-changed';
export const notifyFood = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(FOOD_EVENT));
const notify = notifyFood;

/** The USDA key lives in settings on the phone only. Never in a backup (D18, D49). */
export const USDA_KEY_SETTING = 'usda.apiKey';

export async function getUsdaKey(db: HealthDB): Promise<string> {
  const v = (await db.settings.get(USDA_KEY_SETTING))?.value;
  return typeof v === 'string' ? v : '';
}

export async function setUsdaKey(db: HealthDB, key: string): Promise<void> {
  const k = key.trim();
  if (k) await db.settings.put({ key: USDA_KEY_SETTING, value: k });
  else await db.settings.delete(USDA_KEY_SETTING);
  notify();
}

/** A food to log: one already in the library, or new data (a USDA pick). */
export type FoodInput = Food | FoodData;
const isStored = (f: FoodInput): f is Food & { id: number } => (f as Food).id != null;

export function newFoodRow(data: FoodData, stamp: string): Food {
  return { ...data, hidden: false, lastUsedAt: '', useCount: 0, createdAt: stamp, updatedAt: stamp };
}

export interface LogResult {
  logId: number;
  foodId: number;
  /** True when this log added the food to the library (Undo removes it again). */
  createdFood: boolean;
}

/**
 * Logs a food and adds it to the library if it isn't there (a USDA food is
 * matched by fdcId). Updates the food's last-used time and count.
 */
export async function logFood(
  db: HealthDB,
  input: { food: FoodInput; portion: Portion; amount: number; meal: Meal; at: string },
  now = new Date(),
): Promise<LogResult> {
  const v = entryValues(input.food, input.portion, input.amount);
  if (!v) throw new Error('That amount can’t be worked out for this food.');
  const stamp = isoWithOffset(now);
  const result = await db.transaction('rw', db.foods, db.foodLogs, async () => {
    let food: Food | undefined;
    let createdFood = false;
    if (isStored(input.food)) food = await db.foods.get(input.food.id);
    else if (input.food.fdcId != null) food = await db.foods.where('fdcId').equals(input.food.fdcId).first();
    if (!food) {
      const row = newFoodRow(isStored(input.food) ? stripId(input.food) : input.food, stamp);
      food = { ...row, id: (await db.foods.add(row)) as number };
      createdFood = true;
    }
    await db.foods.update(food.id!, {
      lastUsedAt: input.at > food.lastUsedAt ? input.at : food.lastUsedAt,
      useCount: food.useCount + 1,
      hidden: false,
    });
    const log: FoodLog = {
      date: dayOf(input.at),
      at: input.at,
      meal: input.meal,
      foodId: food.id!,
      foodName: food.name,
      kind: entryKind(food),
      ...v,
      source: 'manual',
      createdAt: stamp,
      updatedAt: stamp,
    };
    const logId = (await db.foodLogs.add(log)) as number;
    return { logId, foodId: food.id!, createdFood };
  });
  notify();
  return result;
}

function stripId(f: Food): FoodData {
  const { name, brand, kind, fdcId, usdaDataType, basis, servingGrams, nutrients, portions, barcode, source } = f;
  return { name, brand, kind, fdcId, usdaDataType, basis, servingGrams, nutrients, portions, barcode, source };
}

/** Undo of logFood: removes the log, and the food too if the log added it (and no saved meal uses it by now). */
export async function undoLogFood(db: HealthDB, r: LogResult): Promise<void> {
  await db.transaction('rw', db.foods, db.foodLogs, db.savedMeals, async () => {
    await db.foodLogs.delete(r.logId);
    const inMeal = async () => (await db.savedMeals.filter((m) => m.items.some((i) => i.foodId === r.foodId)).count()) > 0;
    if (r.createdFood && (await db.foodLogs.where('foodId').equals(r.foodId).count()) === 0 && !(await inMeal())) await db.foods.delete(r.foodId);
    else {
      const f = await db.foods.get(r.foodId);
      if (f) await db.foods.update(r.foodId, { useCount: Math.max(0, f.useCount - 1) });
    }
  });
  notify();
}

/** Quick estimate (eating out): one "serving" with whatever was typed. Saved to the library only if asked. */
export const ESTIMATE_PORTION: Portion = { label: 'serving', grams: null, servings: 1 };

export async function logEstimate(
  db: HealthDB,
  input: { name: string; nutrients: Nutrients; meal: Meal; at: string; saveToLibrary: boolean },
  now = new Date(),
): Promise<LogResult | { logId: number; foodId: null; createdFood: false }> {
  const data: FoodData = {
    name: input.name.trim() || 'Estimate',
    brand: null,
    kind: 'estimate',
    fdcId: null,
    usdaDataType: null,
    basis: 'perServing',
    servingGrams: null,
    nutrients: input.nutrients,
    portions: [ESTIMATE_PORTION],
    barcode: null,
    source: 'manual',
  };
  if (input.saveToLibrary) return logFood(db, { food: data, portion: ESTIMATE_PORTION, amount: 1, meal: input.meal, at: input.at }, now);
  const stamp = isoWithOffset(now);
  const logId = (await db.foodLogs.add({
    date: dayOf(input.at),
    at: input.at,
    meal: input.meal,
    foodId: null,
    foodName: data.name,
    kind: 'estimate',
    amount: 1,
    portionLabel: ESTIMATE_PORTION.label,
    grams: null,
    factor: 1,
    nutrients: { ...input.nutrients },
    source: 'manual',
    createdAt: stamp,
    updatedAt: stamp,
  })) as number;
  notify();
  return { logId, foodId: null, createdFood: false };
}

export interface ClaudeLogResult {
  logId: number;
  foodId: number | null;
}

/**
 * "Paste from Claude" (D88): one normal entry per item with its own snapshot (D50), all or nothing.
 * `save`: the item also goes to the library as a custom food.
 */
export async function logClaudeItems(
  db: HealthDB,
  picks: { item: ClaudeItem; save: boolean }[],
  to: { meal: Meal; at: string },
  now = new Date(),
): Promise<ClaudeLogResult[]> {
  const stamp = isoWithOffset(now);
  const out = await db.transaction('rw', db.foods, db.foodLogs, async () => {
    const results: ClaudeLogResult[] = [];
    for (const { item, save } of picks) {
      const foodId = save ? ((await db.foods.add({ ...newFoodRow(claudeFood(item), stamp), lastUsedAt: to.at, useCount: 1 })) as number) : null;
      const logId = (await db.foodLogs.add({
        date: dayOf(to.at),
        at: to.at,
        meal: to.meal,
        foodId,
        foodName: item.name,
        kind: 'estimate',
        amount: item.amount,
        portionLabel: item.unit,
        grams: item.grams,
        factor: 1, // one serving = the whole amount (claudeFood)
        nutrients: { ...item.nutrients },
        source: CLAUDE_SOURCE,
        createdAt: stamp,
        updatedAt: stamp,
      })) as number;
      results.push({ logId, foodId });
    }
    return results;
  });
  notify();
  return out;
}

/** Undo: removes the entries, and the foods they saved unless something else uses them by now. */
export async function undoClaudeItems(db: HealthDB, results: ClaudeLogResult[]): Promise<void> {
  await db.transaction('rw', db.foods, db.foodLogs, db.savedMeals, async () => {
    for (const { logId, foodId } of results) {
      if (foodId != null) await undoLogFood(db, { logId, foodId, createdFood: true });
      else await db.foodLogs.delete(logId);
    }
  });
  notify();
}

const LOGS_EVENT = 'phred:logs-changed'; // the water/caffeine screens (a linked drink's caffeine log changes too)
const notifyBoth = () => {
  notify();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LOGS_EVENT));
};

/**
 * Saves an edited entry (amount, portion, meal, time; the caller rescales the snapshot).
 * An entry logged with a linked drink (D65) keeps its caffeine log in step: mg and fl oz
 * scale with the entry's factor, and it moves to the same time. Caffeine stays out of the snapshot.
 */
export async function updateLog(db: HealthDB, id: number, changes: Partial<Omit<FoodLog, 'id'>>, now = new Date()): Promise<void> {
  const patch = { ...changes, updatedAt: isoWithOffset(now) };
  if (changes.at) patch.date = dayOf(changes.at);
  let linked = false;
  await db.transaction('rw', db.foodLogs, db.caffeineEntries, async () => {
    const log = await db.foodLogs.get(id);
    const e = log?.caffeineEntryId != null ? await db.caffeineEntries.get(log.caffeineEntryId) : undefined;
    if (log && e) {
      linked = true;
      if (patch.nutrients) {
        patch.nutrients = { ...patch.nutrients };
        delete patch.nutrients.caffeine;
      }
      const ratio = changes.factor != null && log.factor > 0 ? changes.factor / log.factor : 1;
      const time = changes.at ?? e.time;
      await db.caffeineEntries.update(e.id!, {
        mg: Math.round(e.mg * ratio * 10) / 10,
        oz: e.oz == null ? null : Math.round(e.oz * ratio * 10) / 10,
        time,
        date: dayOf(time),
      });
    }
    await db.foodLogs.update(id, patch);
  });
  if (linked) notifyBoth();
  else notify();
}

/** What a delete removed: the entry and its linked caffeine log (D65), for Undo. */
export interface DeletedLog {
  log: FoodLog;
  caffeine?: CaffeineEntry;
}

/** Deletes an entry and the caffeine log it was logged with (D65). Returns both for Undo. */
export async function deleteLog(db: HealthDB, id: number): Promise<DeletedLog | undefined> {
  const out = await db.transaction('rw', db.foodLogs, db.caffeineEntries, async () => {
    const log = await db.foodLogs.get(id);
    if (!log) return undefined;
    const caffeine = log.caffeineEntryId != null ? await db.caffeineEntries.get(log.caffeineEntryId) : undefined;
    await db.foodLogs.delete(id);
    if (caffeine) await db.caffeineEntries.delete(caffeine.id!);
    return caffeine ? { log, caffeine } : { log };
  });
  if (out?.caffeine) notifyBoth();
  else notify();
  return out;
}

/** Undo of a delete: puts the same rows back. */
export async function restoreLog(db: HealthDB, d: DeletedLog): Promise<void> {
  await db.transaction('rw', db.foodLogs, db.caffeineEntries, async () => {
    await db.foodLogs.put(d.log);
    if (d.caffeine) await db.caffeineEntries.put(d.caffeine);
  });
  if (d.caffeine) notifyBoth();
  else notify();
}

/** A food's library id: the stored one, the library copy of a USDA food (by fdcId), or a new row (D65: linking a drink). */
export async function ensureFood(db: HealthDB, input: FoodInput, now = new Date()): Promise<number> {
  const id = await db.transaction('rw', db.foods, async () => {
    if (isStored(input) && (await db.foods.get(input.id))) return input.id;
    if (!isStored(input) && input.fdcId != null) {
      const f = await db.foods.where('fdcId').equals(input.fdcId).first();
      if (f) return f.id!;
    }
    return (await db.foods.add(newFoodRow(isStored(input) ? stripId(input) : input, isoWithOffset(now)))) as number;
  });
  notify();
  return id;
}

// ---- library
/** Creates (id null) or updates one of your own foods. Past logs keep their snapshots. */
export async function saveCustomFood(db: HealthDB, id: number | null, data: FoodData, now = new Date()): Promise<number> {
  const stamp = isoWithOffset(now);
  let out: number;
  if (id == null) out = (await db.foods.add(newFoodRow(data, stamp))) as number;
  else {
    await db.foods.update(id, { ...data, updatedAt: stamp });
    out = id;
  }
  notify();
  return out;
}

export class FoodInUseError extends Error {}

/** Changes the items of every saved meal that `match` says to (inside the caller's transaction). */
async function mapMealItems(db: HealthDB, match: (i: SavedMealItem) => boolean, change: (i: SavedMealItem) => SavedMealItem): Promise<void> {
  for (const m of await db.savedMeals.filter((x) => x.items.some(match)).toArray())
    await db.savedMeals.update(m.id!, { items: m.items.map((i) => (match(i) ? change(i) : i)) });
}

/**
 * Deletes a food no log uses (else FoodInUseError: hide it instead). Returns the row for Undo.
 * Saved meals keep the item as "Missing food" (D72): its link is cleared, so another food can never take its place.
 */
export async function deleteFood(db: HealthDB, id: number): Promise<Food | undefined> {
  const row = await db.transaction('rw', db.foods, db.foodLogs, db.drinks, db.savedMeals, async () => {
    if ((await db.foodLogs.where('foodId').equals(id).count()) > 0) throw new FoodInUseError('This food is used in your log. Hide it instead.');
    if ((await db.drinks.filter((d) => d.foodLink?.foodId === id).count()) > 0) throw new FoodInUseError('A drink is linked to this food. Unlink it on the Caffeine screen first, or hide it.');
    const r = await db.foods.get(id);
    await db.foods.delete(id);
    await mapMealItems(db, (i) => i.foodId === id, (i) => ({ ...i, foodId: null, lostFoodId: id }));
    return r;
  });
  notify();
  return row;
}

export async function restoreFood(db: HealthDB, row: Food): Promise<void> {
  await db.transaction('rw', db.foods, db.savedMeals, async () => {
    await db.foods.put(row);
    await mapMealItems(db, (i) => i.foodId == null && i.lostFoodId === row.id, ({ lostFoodId, ...i }) => ({ ...i, foodId: lostFoodId! }));
  });
  notify();
}

export async function setFoodHidden(db: HealthDB, id: number, hidden: boolean): Promise<void> {
  await db.foods.update(id, { hidden });
  notify();
}

/** Sets (or clears, with '') a food's display name (D61). Every entry of the food shows it; numbers never change. */
export async function setFoodDisplayName(db: HealthDB, id: number, name: string, now = new Date()): Promise<void> {
  const t = name.trim();
  await db.foods.update(id, { displayName: t || null, updatedAt: isoWithOffset(now) });
  notify();
}

/** "Rename" on an entry: renames its library food, or (an estimate not in the library) the entry itself. */
export async function renameEntry(db: HealthDB, log: Pick<FoodLog, 'id' | 'foodId'>, name: string, now = new Date()): Promise<void> {
  if (log.foodId != null && (await db.foods.get(log.foodId))) return setFoodDisplayName(db, log.foodId, name, now);
  const t = name.trim();
  await db.foodLogs.update(log.id!, { displayName: t || null, updatedAt: isoWithOffset(now) });
  notify();
}

// ---- supplements in totals (D59) and provider-approved upper limits (D60)
export const INCLUDE_SUPPLEMENTS_SETTING = 'food.includeSupplements';

export async function getIncludeSupplements(db: HealthDB): Promise<boolean> {
  return (await db.settings.get(INCLUDE_SUPPLEMENTS_SETTING))?.value !== false;
}

export async function setIncludeSupplements(db: HealthDB, on: boolean): Promise<void> {
  await db.settings.put({ key: INCLUDE_SUPPLEMENTS_SETTING, value: on });
  notify();
}

/** Marks a nutrient's upper limit as provider-approved from `since` (silences the amber). */
export async function approveUpperLimit(db: HealthDB, key: string, since: string, now = new Date()): Promise<void> {
  await db.providerApprovals.put({ key, since, createdAt: isoWithOffset(now) });
  notify();
}

/** Undoes the mark. Returns the old row (for Undo). */
export async function removeApproval(db: HealthDB, key: string): Promise<ProviderApproval | undefined> {
  const row = await db.providerApprovals.get(key);
  await db.providerApprovals.delete(key);
  notify();
  return row;
}

export async function restoreApproval(db: HealthDB, row: ProviderApproval): Promise<void> {
  await db.providerApprovals.put(row);
  notify();
}

/** Ids of foods used by at least one log, or linked to a drink (D65). */
export async function usedFoodIds(db: HealthDB): Promise<Set<number>> {
  const ids = (await db.foodLogs.orderBy('foodId').uniqueKeys()) as number[];
  const linked = (await db.drinks.toArray()).map((d) => d.foodLink?.foodId);
  return new Set([...ids, ...linked].filter((x): x is number => typeof x === 'number'));
}

// ---- loading
export interface FoodScreenData {
  today: string;
  /** The day shown and added to (D70): today, or a past day picked on the Food tab. */
  day: string;
  foods: Food[];
  /** The day's logs and the day before's (for the overnight fast). */
  logs: FoodLog[];
  goals: Goals;
  usdaKey: string;
  /** The day's supplement logs and every item (for supplements in totals). */
  supplementLogs: SupplementLog[];
  supplementItems: SupplementItem[];
  approvals: ProviderApproval[];
  includeSupplements: boolean;
  savedMeals: SavedMeal[];
}

export async function loadFood(db: HealthDB, now = new Date(), day?: string): Promise<FoodScreenData> {
  const today = isoDate(now);
  const shown = viewDay(day, now);
  const before = addDays(shown, -1);
  const [foods, logs, goals, usdaKey, supplementLogs, supplementItems, approvals, includeSupplements, savedMeals] = await Promise.all([
    db.foods.toArray(),
    db.foodLogs.where('date').between(before, shown, true, true).toArray(),
    loadGoals(db),
    getUsdaKey(db),
    db.supplementLogs.where('date').equals(shown).toArray(),
    db.supplementItems.toArray(),
    db.providerApprovals.toArray(),
    getIncludeSupplements(db),
    db.savedMeals.toArray(),
  ]);
  return { today, day: shown, foods, logs, goals, usdaKey, supplementLogs, supplementItems, approvals, includeSupplements, savedMeals };
}

/** Food data, reloaded when foods, logs or goals change. `day`: the day shown (D70; default today). */
export function useFood(db: HealthDB, version = 0, day?: string): FoodScreenData | null {
  const [data, setData] = useState<FoodScreenData | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    const events = [FOOD_EVENT, GOALS_EVENT, SUPPLEMENTS_EVENT];
    for (const e of events) window.addEventListener(e, on);
    return () => {
      for (const e of events) window.removeEventListener(e, on);
    };
  }, []);
  useEffect(() => {
    let live = true;
    loadFood(db, new Date(), day).then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [db, version, tick, day]);
  return data;
}
