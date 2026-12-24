// Reading and writing saved meals (D72, Dexie). Changes on the Saved meal screen
// are written at once; every delete can be undone.
import type { FoodLog, HealthDB, Meal, Portion, SavedMeal, SavedMealItem } from '../db';
import { dayOf } from '../logging/day';
import { isoWithOffset } from '../util/time';
import { entryKind } from './food';
import { itemValues, resolveItems } from './meals';
import { notifyFood } from './store';

export async function createMeal(db: HealthDB, name: string, items: SavedMealItem[], now = new Date()): Promise<number> {
  const stamp = isoWithOffset(now);
  const id = (await db.savedMeals.add({ name: name.trim(), items, useCount: 0, lastUsedAt: '', source: 'manual', createdAt: stamp, updatedAt: stamp })) as number;
  notifyFood();
  return id;
}

/** Changes one meal inside a transaction, so quick edits never overwrite each other. */
async function changeMeal(db: HealthDB, id: number, change: (m: SavedMeal) => Partial<SavedMeal>): Promise<void> {
  await db.transaction('rw', db.savedMeals, async () => {
    const m = await db.savedMeals.get(id);
    if (m) await db.savedMeals.update(id, { ...change(m), updatedAt: isoWithOffset(new Date()) });
  });
  notifyFood();
}

export const renameMeal = (db: HealthDB, id: number, name: string) => changeMeal(db, id, () => ({ name: name.trim() }));

export const updateMealItem = (db: HealthDB, id: number, itemId: string, patch: Partial<Pick<SavedMealItem, 'amount' | 'portion'>>) =>
  changeMeal(db, id, (m) => ({ items: m.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) }));

/** Adds an item at the end, or at `index` (Undo of a removal). */
export const addMealItem = (db: HealthDB, id: number, item: SavedMealItem, index?: number) =>
  changeMeal(db, id, (m) => {
    const items = [...m.items];
    items.splice(index ?? items.length, 0, item);
    return { items };
  });

export const removeMealItem = (db: HealthDB, id: number, itemId: string) => changeMeal(db, id, (m) => ({ items: m.items.filter((i) => i.id !== itemId) }));

export async function deleteMeal(db: HealthDB, id: number): Promise<SavedMeal | undefined> {
  const row = await db.savedMeals.get(id);
  await db.savedMeals.delete(id);
  notifyFood();
  return row;
}

export async function restoreMeal(db: HealthDB, row: SavedMeal): Promise<void> {
  await db.savedMeals.put(row);
  notifyFood();
}

/** A checked item on the review screen, with the amount to log this time. */
export interface MealPick {
  itemId: string;
  amount: number;
  portion: Portion;
}

export interface MealLogResult {
  mealId: number;
  logIds: number[];
}

/**
 * "Add all": one normal food entry per pick, each with its own nutrient snapshot (D50), all or
 * nothing. Missing foods are skipped. The saved meal itself keeps its amounts. Null: nothing to log.
 */
export async function logMeal(db: HealthDB, mealId: number, picks: MealPick[], to: { meal: Meal; at: string }, now = new Date()): Promise<MealLogResult | null> {
  const stamp = isoWithOffset(now);
  const later = (a: string) => (to.at > a ? to.at : a);
  const logIds = await db.transaction('rw', db.savedMeals, db.foods, db.foodLogs, async () => {
    const saved = await db.savedMeals.get(mealId);
    if (!saved) return [];
    const ids: number[] = [];
    for (const r of resolveItems(saved, await db.foods.toArray())) {
      const pick = picks.find((p) => p.itemId === r.item.id);
      if (!pick || !r.food) continue;
      const v = itemValues(r, pick.amount, pick.portion);
      if (!v) throw new Error(`The amount of ${r.name} can’t be worked out.`);
      const log: FoodLog = {
        date: dayOf(to.at),
        at: to.at,
        meal: to.meal,
        foodId: r.library?.id ?? null,
        foodName: r.library?.name ?? r.name,
        kind: r.library ? entryKind(r.library) : 'estimate',
        ...v,
        source: 'manual',
        createdAt: stamp,
        updatedAt: stamp,
      };
      ids.push((await db.foodLogs.add(log)) as number);
      if (r.library) {
        const f = (await db.foods.get(r.library.id!))!;
        await db.foods.update(f.id!, { useCount: f.useCount + 1, lastUsedAt: later(f.lastUsedAt) });
      }
    }
    if (ids.length) await db.savedMeals.update(mealId, { useCount: saved.useCount + 1, lastUsedAt: later(saved.lastUsedAt) });
    return ids;
  });
  notifyFood();
  return logIds.length ? { mealId, logIds } : null;
}

/** Undo of "Add all": removes the entries it made and takes back the use counts. */
export async function undoLogMeal(db: HealthDB, r: MealLogResult): Promise<void> {
  await db.transaction('rw', db.savedMeals, db.foods, db.foodLogs, async () => {
    for (const id of r.logIds) {
      const log = await db.foodLogs.get(id);
      if (!log) continue; // already deleted by hand
      await db.foodLogs.delete(id);
      const f = log.foodId != null ? await db.foods.get(log.foodId) : undefined;
      if (f) await db.foods.update(f.id!, { useCount: Math.max(0, f.useCount - 1) });
    }
    const m = await db.savedMeals.get(r.mealId);
    if (m) await db.savedMeals.update(r.mealId, { useCount: Math.max(0, m.useCount - 1) });
  });
  notifyFood();
}
