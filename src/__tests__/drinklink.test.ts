// Drinks linked to foods (D65). Tests run in America/Denver (vite.config.ts).
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, STORES, type Food } from '../db';
import { backupToJson, createBackup, migrateBackup, parseBackup, restoreRows } from '../backup/backup';
import { caffeineCsv, foodLogCsv } from '../backup/csv';
import { defaultPortion, foodDay, totals } from '../food/food';
import { dayNutrition } from '../food/panel';
import { deleteFood, deleteLog, ensureFood, FoodInUseError, restoreLog, updateLog, usedFoodIds } from '../food/store';
import { mapUsdaFood, type FoodData } from '../food/usda';
import { loadGoals } from '../goals';
import { linkedEntryValues, linkProblem, mealAfterMove, portionFlOz, scaleLog, withoutCaffeine } from '../logging/drinkLink';
import {
  addCaffeine,
  caffeineFromForm,
  deleteCaffeine,
  editDrink,
  prefillFor,
  recentDrinks,
  restoreCaffeine,
  setDrinkLink,
  updateCaffeine,
  waterTotal,
} from '../logging/store';

const CAN = '1 can (473 ml)';
const celsius: FoodData = {
  name: 'Celsius Sparkling Orange',
  brand: 'Celsius',
  kind: 'custom',
  fdcId: null,
  usdaDataType: null,
  basis: 'perServing',
  servingGrams: 473,
  nutrients: { energy_kcal: 10, carbs: 2, sugars: 0, vitamin_c: 60, caffeine: 200 },
  portions: [
    { label: CAN, grams: 473, servings: 1 },
    { label: 'g', grams: 1 },
  ],
  barcode: null,
  source: 'manual',
};

const at = (hhmm: string, date = '2026-12-17') => `${date}T${hhmm}:00-07:00`;
const drink = (mg: number, time: string, extra: Partial<{ oz: number | null; countsAsWater: boolean; name: string }> = {}) => ({
  drinkName: extra.name ?? 'Celsius',
  mg,
  oz: extra.oz ?? null,
  countsAsWater: extra.countsAsWater ?? false,
  time,
});

let db: HealthDB;
let foodId: number;
let drinkId: number;

/** A drink logged once (unlinked), then linked: 1 can = 200 mg. */
async function linkedSetup() {
  foodId = await ensureFood(db, celsius);
  await addCaffeine(db, drink(200, at('08:00', '2026-12-16')));
  drinkId = (await db.drinks.toArray())[0].id!;
  await setDrinkLink(db, drinkId, { foodId, portionLabel: CAN, amount: 1, mg: 200 });
}

beforeEach(async () => {
  db = new HealthDB(`link-${Math.random()}`);
});

describe('pure parts', () => {
  it('no caffeine in the linked entry; servings follow the mg', () => {
    const link = { foodId: 1, portionLabel: CAN, amount: 1, mg: 200 };
    const v = linkedEntryValues(celsius, link, 100)!;
    expect(v.amount).toBe(0.5);
    expect(v.nutrients).toEqual({ energy_kcal: 5, carbs: 1, sugars: 0, vitamin_c: 30 });
    expect(linkedEntryValues(celsius, { ...link, portionLabel: 'gone' }, 100)).toBeNull();
    expect(withoutCaffeine({ caffeine: 1, carbs: 2 })).toEqual({ carbs: 2 });
    expect(scaleLog({ amount: 1, grams: 473, factor: 1, nutrients: { carbs: 2, caffeine: 5 } }, 2)).toEqual({ amount: 2, grams: 946, factor: 2, nutrients: { carbs: 4 } });
  });

  it('meal follows a time move only if it was the default', () => {
    expect(mealAfterMove('lunch', at('12:30'), at('19:00'))).toBe('dinner');
    expect(mealAfterMove('snack', at('12:30'), at('19:00'))).toBe('snack');
  });

  it('serving volume from the portion label', () => {
    expect(portionFlOz(CAN, 1)).toBe(16);
    expect(portionFlOz('1 bottle (16 fl oz)', 2)).toBe(32);
    expect(portionFlOz('1 serving', 1)).toBeNull();
  });
});

describe('logging a linked drink', () => {
  it('creates both entries, pointing at each other; meal from the time', async () => {
    await linkedSetup();
    const id = await addCaffeine(db, drink(200, at('12:30')));
    const e = (await db.caffeineEntries.get(id))!;
    expect(e.foodLogId).not.toBeNull();
    const log = (await db.foodLogs.get(e.foodLogId!))!;
    expect(log).toMatchObject({ caffeineEntryId: id, foodId, meal: 'lunch', date: '2026-12-17', at: at('12:30'), amount: 1, portionLabel: CAN });
    expect(log.nutrients).toEqual({ energy_kcal: 10, carbs: 2, sugars: 0, vitamin_c: 60 });
    expect((await db.drinks.get(drinkId))!.foodLink).toEqual({ foodId, portionLabel: CAN, amount: 1, mg: 200 }); // kept after the log updates the drink
    expect((await db.foods.get(foodId))!.useCount).toBe(1);
  });

  it('caffeine is not double counted in Food totals and the panel', async () => {
    await linkedSetup();
    await addCaffeine(db, drink(200, at('12:30')));
    const logs = await db.foodLogs.where('date').equals('2026-12-17').toArray();
    expect(totals(logs).caffeine).toBeUndefined();
    expect(totals(logs).energy_kcal).toBe(10);
    const day = dayNutrition(logs, [], [], '2026-12-17', { includeSupplements: true });
    expect(day.totals.caffeine).toBeUndefined();
    expect(day.rows.find((r) => r.key === 'caffeine')).toBeUndefined();
    expect(day.totals.vitamin_c).toBe(60);
    const fd = foodDay('2026-12-17', logs, await loadGoals(db), day.totals);
    expect(fd.meals.lunch.totals.carbs).toBe(2);
  });

  it('a different mg logs that share of a serving', async () => {
    await linkedSetup();
    const id = await addCaffeine(db, drink(100, at('09:00')));
    const log = (await db.foodLogs.get((await db.caffeineEntries.get(id))!.foodLogId!))!;
    expect(log.amount).toBe(0.5);
    expect(log.meal).toBe('breakfast');
    expect(log.nutrients.energy_kcal).toBe(5);
  });

  it('unlinked drinks are unchanged: no food entry', async () => {
    const id = await addCaffeine(db, drink(95, at('07:00'), { name: 'Coffee' }));
    expect((await db.caffeineEntries.get(id))!.foodLogId).toBeNull();
    expect(await db.foodLogs.count()).toBe(0);
    expect((await db.drinks.toArray())[0].foodLink).toBeNull();
    const none = await addCaffeine(db, drink(50, at('08:00'), { name: '' }));
    expect((await db.caffeineEntries.get(none))!.drinkId).toBeNull();
    expect(await db.foodLogs.count()).toBe(0);
  });

  it('unlinking stops the food entries; past ones stay', async () => {
    await linkedSetup();
    await addCaffeine(db, drink(200, at('10:00')));
    const old = await setDrinkLink(db, drinkId, null);
    expect(old?.foodId).toBe(foodId);
    await addCaffeine(db, drink(200, at('11:00')));
    expect(await db.foodLogs.count()).toBe(1);
  });

  it('a deleted linked food: only caffeine is logged', async () => {
    await linkedSetup();
    await db.foods.delete(foodId);
    const id = await addCaffeine(db, drink(200, at('10:00')));
    expect((await db.caffeineEntries.get(id))!.foodLogId).toBeNull();
    expect(await db.foodLogs.count()).toBe(0);
  });
});

describe('edits and deletes stay in sync', () => {
  it('editing the caffeine log rescales and moves the food entry', async () => {
    await linkedSetup();
    const id = await addCaffeine(db, drink(200, at('12:30'), { oz: 16, countsAsWater: true }));
    await updateCaffeine(db, id, 400, at('19:00'));
    const e = (await db.caffeineEntries.get(id))!;
    expect(e.oz).toBe(32);
    const log = (await db.foodLogs.get(e.foodLogId!))!;
    expect(log).toMatchObject({ amount: 2, factor: 2, grams: 946, meal: 'dinner', at: at('19:00') });
    expect(log.nutrients).toEqual({ energy_kcal: 20, carbs: 4, sugars: 0, vitamin_c: 120 });
  });

  it('editing the food entry rescales and moves the caffeine log', async () => {
    await linkedSetup();
    const id = await addCaffeine(db, drink(200, at('12:30'), { oz: 16 }));
    const logId = (await db.caffeineEntries.get(id))!.foodLogId!;
    const v = linkedEntryValues(celsius, { foodId, portionLabel: CAN, amount: 1.5, mg: 200 }, 200)!;
    await updateLog(db, logId, { ...v, nutrients: { ...v.nutrients, caffeine: 300 }, meal: 'lunch', at: at('13:15') });
    const e = (await db.caffeineEntries.get(id))!;
    expect(e).toMatchObject({ mg: 300, oz: 24, time: at('13:15'), date: '2026-12-17' });
    expect((await db.foodLogs.get(logId))!.nutrients.caffeine).toBeUndefined();
  });

  it('deleting the caffeine log deletes the food entry; Undo puts both back', async () => {
    await linkedSetup();
    const id = await addCaffeine(db, drink(200, at('12:30')));
    const removed = (await deleteCaffeine(db, id))!;
    expect(removed.foodLog).toBeDefined();
    expect(await db.caffeineEntries.get(id)).toBeUndefined();
    expect(await db.foodLogs.count()).toBe(0);
    await restoreCaffeine(db, removed);
    const e = (await db.caffeineEntries.get(id))!;
    expect((await db.foodLogs.get(e.foodLogId!))!.caffeineEntryId).toBe(id);
  });

  it('deleting the food entry deletes the caffeine log; Undo puts both back', async () => {
    await linkedSetup();
    const id = await addCaffeine(db, drink(200, at('12:30')));
    const logId = (await db.caffeineEntries.get(id))!.foodLogId!;
    const removed = (await deleteLog(db, logId))!;
    expect(removed.caffeine?.id).toBe(id);
    expect(await db.caffeineEntries.get(id)).toBeUndefined();
    await restoreLog(db, removed);
    expect((await db.caffeineEntries.get(id))!.foodLogId).toBe(logId);
    expect((await db.foodLogs.get(logId))!.caffeineEntryId).toBe(id);
  });

  it('unlinked edits and deletes touch only their own entry', async () => {
    const id = await addCaffeine(db, drink(95, at('07:00'), { name: 'Coffee', oz: 8 }));
    await updateCaffeine(db, id, 190, at('08:00'));
    expect(await db.caffeineEntries.get(id)).toMatchObject({ mg: 190, oz: 8, time: at('08:00') });
    const removed = (await deleteCaffeine(db, id))!;
    expect(removed.foodLog).toBeUndefined();
    await restoreCaffeine(db, removed);
    expect(await db.caffeineEntries.count()).toBe(1);
  });
});

describe('the linked food in the library', () => {
  it('can’t be deleted while linked, and counts as used', async () => {
    await linkedSetup();
    expect((await usedFoodIds(db)).has(foodId)).toBe(true);
    await expect(deleteFood(db, foodId)).rejects.toBeInstanceOf(FoodInUseError);
    await setDrinkLink(db, drinkId, null);
    expect((await usedFoodIds(db)).has(foodId)).toBe(false);
    await deleteFood(db, foodId);
  });

  it('ensureFood reuses a USDA food by fdcId, and a stored food by id', async () => {
    const usda = { ...celsius, kind: 'usda' as const, fdcId: 123, source: 'USDA' as const };
    const a = await ensureFood(db, usda);
    expect(await ensureFood(db, usda)).toBe(a);
    const stored = (await db.foods.get(a)) as Food;
    expect(await ensureFood(db, stored)).toBe(a);
    expect(await db.foods.count()).toBe(1);
  });
});

describe('Counts toward water (per drink, off by default)', () => {
  it('off by default; on adds the drink’s fl oz to water', async () => {
    await addCaffeine(db, drink(200, at('08:00'), { oz: 16 }));
    const d = (await db.drinks.toArray())[0];
    expect(d.countsAsWater).toBe(false);
    expect(prefillFor('celsius', [d])?.countsAsWater).toBe(false);
    expect(await editDrink(db, d.id!, 'Celsius', 200, { oz: 16, countsAsWater: true })).toBeNull();
    const on = (await db.drinks.get(d.id!))!;
    expect(on).toMatchObject({ oz: 16, countsAsWater: true });
    const form = prefillFor('Celsius', [on])!;
    expect(form.countsAsWater).toBe(true);
    const c = caffeineFromForm({ name: 'Celsius', mg: form.mg, oz: form.oz, countsAsWater: form.countsAsWater, time: '12:00' }, '2026-12-17')!;
    await addCaffeine(db, c);
    const all = await db.caffeineEntries.toArray();
    expect(waterTotal('2026-12-17', [], all)).toBe(16);
    expect(waterTotal('2026-12-16', [], all)).toBe(0);
  });

  it('needs fl oz: without it, it stays off', async () => {
    await addCaffeine(db, drink(200, at('08:00')));
    const d = (await db.drinks.toArray())[0];
    await editDrink(db, d.id!, 'Celsius', 200, { oz: null, countsAsWater: true });
    expect((await db.drinks.get(d.id!))!.countsAsWater).toBe(false);
  });

  it('linking sets the drink’s fl oz from the serving when it had none', async () => {
    await linkedSetup();
    await setDrinkLink(db, drinkId, { foodId, portionLabel: CAN, amount: 1, mg: 200 }, portionFlOz(CAN, 1));
    expect((await db.drinks.get(drinkId))!.oz).toBe(16);
    expect((await db.drinks.get(drinkId))!.countsAsWater).toBe(false);
  });
});

describe('migration to version 13', () => {
  it('a version-12 database: drinks get foodLink null, entries null partner ids', async () => {
    const name = `v12-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 12; v++) old.version(v).stores(STORES[v]);
    await old.table('drinks').add({ key: 'coffee', name: 'Coffee', mg: 95, oz: 8, countsAsWater: true, lastUsedAt: at('07:00'), uses: 1, source: 'manual' });
    await old.table('caffeineEntries').add({ time: at('07:00'), date: '2026-12-17', mg: 95, drinkId: 1, drinkName: 'Coffee', oz: 8, countsAsWater: true, source: 'manual' });
    await old.table('foodLogs').add({ date: '2026-12-17', at: at('08:00'), meal: 'breakfast', foodId: null, foodName: 'Toast', kind: 'estimate', amount: 1, portionLabel: 'serving', grams: null, factor: 1, nutrients: { energy_kcal: 80 }, source: 'manual', createdAt: at('08:00'), updatedAt: at('08:00') });
    old.close();
    const fresh = new HealthDB(name);
    expect(fresh.verno).toBe(19);
    expect((await fresh.drinks.toArray())[0].foodLink).toBeNull();
    expect((await fresh.caffeineEntries.toArray())[0].foodLogId).toBeNull();
    expect((await fresh.foodLogs.toArray())[0].caffeineEntryId).toBeNull();
    // unlinked drinks keep working after the upgrade
    await addCaffeine(fresh, drink(95, at('09:00'), { name: 'Coffee', oz: 8, countsAsWater: true }));
    expect(await fresh.foodLogs.count()).toBe(1);
  });
});

describe('backup and CSV', () => {
  it('the link and both partner ids round-trip', async () => {
    await linkedSetup();
    const id = await addCaffeine(db, drink(200, at('12:30')));
    const file = parseBackup(backupToJson(await createBackup(db)));
    expect(file.schemaVersion).toBe(19);
    const fresh = new HealthDB(`link-restore-${Math.random()}`);
    await restoreRows(fresh, await migrateBackup(file), file.exportedAt);
    expect((await fresh.drinks.get(drinkId))!.foodLink).toEqual({ foodId, portionLabel: CAN, amount: 1, mg: 200 });
    const e = (await fresh.caffeineEntries.get(id))!;
    expect((await fresh.foodLogs.get(e.foodLogId!))!.caffeineEntryId).toBe(id);
    // and the sync still works after a restore
    await updateCaffeine(fresh, id, 100, at('12:30'));
    expect((await fresh.foodLogs.get(e.foodLogId!))!.amount).toBe(0.5);
  });

  it('caffeine.csv names the linked food; food_log.csv has the linked caffeine mg', async () => {
    await linkedSetup();
    await addCaffeine(db, drink(200, at('12:30')));
    const caffeine = await db.caffeineEntries.toArray();
    const logs = await db.foodLogs.toArray();
    const c = caffeineCsv(caffeine, logs).replace(/^\uFEFF/, '').split('\r\n');
    expect(c[0]).toBe('date,time,drink,mg,fl_oz,counts_as_water,linked_food');
    expect(c[1]).toBe('2026-12-16,08:00,Celsius,200,,no,');
    expect(c[2]).toBe('2026-12-17,12:30,Celsius,200,,no,Celsius Sparkling Orange');
    const f = foodLogCsv(logs, await db.foods.toArray(), caffeine).replace(/^\uFEFF/, '').split('\r\n');
    expect(f[0].endsWith(',linked_caffeine_mg,source')).toBe(true);
    expect(f[1].endsWith(',200,manual')).toBe(true);
  });
});

// ---------------------------------------------------------------- the Add sheet's three ways in (bug fix, Dec 2026)
describe('logging a linked drink from the Add sheet: every path finds the link', () => {
  /** What the sheet sends after a pick (suggestion or chip): the drink's prefill, as typed into the form. */
  const viaPick = async (name: string, time: string) => {
    const drinks = await db.drinks.toArray();
    const known = prefillFor(name, drinks)!;
    return caffeineFromForm({ name: known.name, mg: known.mg, oz: known.oz, countsAsWater: known.countsAsWater, time }, '2026-12-17')!;
  };
  /** What the sheet sends when the name is typed (prefill as you type, like setName). */
  const viaTyping = async (typed: string, time: string) => {
    const known = prefillFor(typed, await db.drinks.toArray());
    return caffeineFromForm({ name: typed, mg: known?.mg ?? '150', oz: known?.oz ?? '', countsAsWater: known?.countsAsWater ?? false, time }, '2026-12-17')!;
  };
  const foodEntryFor = async (id: number) => {
    const e = (await db.caffeineEntries.get(id))!;
    return e.foodLogId == null ? null : (await db.foodLogs.get(e.foodLogId))!;
  };

  beforeEach(async () => {
    foodId = await ensureFood(db, { ...celsius, name: 'Monster Ultra White' });
    // Logged a few times before linking, then those entries are deleted.
    const a = await addCaffeine(db, drink(150, at('07:00', '2026-12-16'), { name: 'White Monster' }));
    const b = await addCaffeine(db, drink(150, at('09:00', '2026-12-16'), { name: 'White Monster' }));
    drinkId = (await db.drinks.toArray())[0].id!;
    await setDrinkLink(db, drinkId, { foodId, portionLabel: CAN, amount: 1, mg: 150, portion: celsius.portions[0] });
    await deleteCaffeine(db, a);
    await deleteCaffeine(db, b);
  });

  for (const typed of ['White Monster', 'White monster', 'white monster', '  WHITE   monster  ']) {
    it(`typed name "${typed}" matches the linked drink (case and spacing ignored)`, async () => {
      const id = await addCaffeine(db, await viaTyping(typed, '12:30'));
      expect(await db.drinks.count()).toBe(1);
      const d = (await db.drinks.get(drinkId))!;
      expect(d.name).toBe('White Monster'); // the drink keeps its name
      expect(d.foodLink?.foodId).toBe(foodId); // deleting earlier entries didn't touch the link
      expect((await db.caffeineEntries.get(id))!.drinkName).toBe('White Monster');
      const log = (await foodEntryFor(id))!;
      expect(log).toMatchObject({ foodId, meal: 'lunch', amount: 1, caffeineEntryId: id });
      expect(log.nutrients.caffeine).toBeUndefined();
    });
  }

  it('tapped suggestion → food entry', async () => {
    const id = await addCaffeine(db, await viaPick('White Monster', '08:15'));
    expect((await foodEntryFor(id))?.meal).toBe('breakfast');
  });

  it('Recent chip → food entry', async () => {
    const chip = recentDrinks(await db.drinks.toArray())[0];
    expect(chip.name).toBe('White Monster');
    const id = await addCaffeine(db, await viaPick(chip.name, '19:45'));
    expect((await foodEntryFor(id))?.meal).toBe('dinner');
    expect(totals(await db.foodLogs.toArray()).energy_kcal).toBe(10);
  });

  it('the food’s serving renamed after linking: the saved portion still works', async () => {
    await db.foods.update(foodId, { portions: [{ label: '1 can, 16 oz', grams: 473, servings: 1 }] });
    const id = await addCaffeine(db, await viaPick('White Monster', '12:00'));
    expect((await foodEntryFor(id))?.amount).toBe(1);
    expect(linkProblem((await db.drinks.get(drinkId))!.foodLink, await db.foods.get(foodId))).toBeNull();
  });

  it('a label that differs only in case or spacing still matches', async () => {
    await db.foods.update(foodId, { portions: [{ label: '1 CAN (473 ml) ', grams: 473, servings: 1 }] });
    await setDrinkLink(db, drinkId, { foodId, portionLabel: CAN, amount: 1, mg: 150 }); // an older link with no saved portion
    const id = await addCaffeine(db, await viaPick('White Monster', '12:00'));
    expect(await foodEntryFor(id)).not.toBeNull();
  });

  it('a link that can’t work says why (and caffeine is still logged)', async () => {
    await setDrinkLink(db, drinkId, { foodId, portionLabel: 'gone', amount: 1, mg: 150 });
    const food = await db.foods.get(foodId);
    expect(linkProblem((await db.drinks.get(drinkId))!.foodLink, food)).toMatch(/serving no longer matches/);
    expect(linkProblem({ foodId: 999, portionLabel: CAN, amount: 1, mg: 150 }, undefined)).toMatch(/deleted/);
    const id = await addCaffeine(db, await viaPick('White Monster', '12:00'));
    expect(await foodEntryFor(id)).toBeNull();
    expect(await db.caffeineEntries.count()).toBe(1);
  });

  it('a real USDA drink (serving in ml) links and logs', async () => {
    const raw = JSON.parse(readFileSync(new URL('./fixtures/usda/branded-monster-ml.json', import.meta.url), 'utf8'));
    const usda = mapUsdaFood(raw)!;
    const id2 = await ensureFood(db, usda);
    const portion = defaultPortion(usda).portion;
    await setDrinkLink(db, drinkId, { foodId: id2, portionLabel: portion.label, amount: 1, mg: 150, portion }, portionFlOz(portion.label, 1));
    expect((await db.drinks.get(drinkId))!.oz).toBe(8.1); // 240 ml
    const id = await addCaffeine(db, await viaPick('White Monster', '15:30'));
    const log = (await foodEntryFor(id))!;
    expect(log).toMatchObject({ foodId: id2, portionLabel: portion.label, meal: 'dinner' });
    expect(log.nutrients.vitamin_b12).toBe(6);
  });

  it('the same USDA food already in the library: the link uses the library copy', async () => {
    const raw = JSON.parse(readFileSync(new URL('./fixtures/usda/branded-monster-ml.json', import.meta.url), 'utf8'));
    const usda = mapUsdaFood(raw)!;
    const first = await ensureFood(db, usda);
    await db.foods.update(first, { portions: [{ label: 'old label', grams: null, servings: 1 }] }); // an older copy
    const portion = defaultPortion(usda).portion;
    expect(await ensureFood(db, usda)).toBe(first);
    await setDrinkLink(db, drinkId, { foodId: first, portionLabel: portion.label, amount: 1, mg: 150, portion });
    const id = await addCaffeine(db, await viaPick('White Monster', '12:00'));
    expect(await foodEntryFor(id)).not.toBeNull();
  });
});
