import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { backupToJson, createBackup, migrateBackup, parseBackup, previewRows, restoreRows } from '../backup/backup';
import { allCsvFiles, savedMealsCsv } from '../backup/csv';
import { HealthDB, type Food } from '../db';
import { defaultPortion } from '../food/food';
import { defaultMealName, estimateItem, foodItem, itemsFromLogs, itemValues, resolveItems, searchMeals } from '../food/meals';
import { addMealItem, createMeal, deleteMeal, logMeal, removeMealItem, renameMeal, restoreMeal, undoLogMeal, updateMealItem } from '../food/mealStore';
import { inFilter, searchFoods } from '../food/search';
import { deleteFood, deleteLog, loadFood, logEstimate, logFood, restoreFood, saveCustomFood, undoLogFood, updateLog } from '../food/store';
import { DISH_TYPE, mapSearchHits, mapUsdaFood, searchUsda, type FoodData } from '../food/usda';
import { addCaffeine, setDrinkLink } from '../logging/store';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/usda/${name}`, import.meta.url), 'utf8'));
const SOUP = fixture('survey-chicken-noodle-soup.json');
const DISHES = fixture('search-dishes-chicken-noodle-soup.json');
const WHOLE = fixture('search-whole-apple.json');
const BRANDED = fixture('search-branded-greek-yogurt.json');

const at = (t: string, d = '2026-12-20') => `${d}T${t}:00-07:00`;
const GRAM = { label: 'g', grams: 1 };
const CUP = { label: '1 cup', grams: 158 };
const custom = (name: string, extra: Partial<FoodData> = {}): FoodData => ({
  name,
  brand: null,
  kind: 'custom',
  fdcId: null,
  usdaDataType: null,
  basis: 'per100g',
  servingGrams: null,
  nutrients: { energy_kcal: 130, carbs: 28, iron: 1 },
  portions: [CUP, GRAM],
  barcode: null,
  source: 'manual',
  ...extra,
});

let db: HealthDB;
let rice: number;
let chicken: number;
beforeEach(async () => {
  db = new HealthDB(`meals-${Math.random()}`);
  chicken = await saveCustomFood(db, null, custom('Chicken', { nutrients: { energy_kcal: 165, protein: 31, carbs: 0 }, portions: [GRAM] }));
  rice = await saveCustomFood(db, null, custom('Rice'));
});
const get = async (id: number) => (await db.savedMeals.get(id))!;
const foods = () => db.foods.toArray();

/** Chicken 150 g, Rice 1.5 cups, an estimate (edited to 2 servings) and an energy drink, all in Dinner. */
async function dinner() {
  await logFood(db, { food: (await db.foods.get(chicken))!, portion: GRAM, amount: 150, meal: 'dinner', at: at('18:00') });
  await logFood(db, { food: (await db.foods.get(rice))!, portion: CUP, amount: 1.5, meal: 'dinner', at: at('18:01') });
  const e = await logEstimate(db, { name: 'Side salad', nutrients: { energy_kcal: 80, fiber: 2 }, meal: 'dinner', at: at('18:02'), saveToLibrary: false });
  await updateLog(db, e.logId, { amount: 2, factor: 2, nutrients: { energy_kcal: 160, fiber: 4 } });
  const can = { label: '1 can', grams: null, servings: 1 };
  const monster = await saveCustomFood(db, null, custom('Monster', { basis: 'perServing', portions: [can], nutrients: { energy_kcal: 10, caffeine: 160 } }));
  await addCaffeine(db, { mg: 160, drinkName: 'Monster', oz: null, countsAsWater: false, time: at('07:00') });
  const drink = (await db.drinks.toArray())[0];
  await setDrinkLink(db, drink.id!, { foodId: monster, portionLabel: '1 can', amount: 1, mg: 160, portion: can }, null);
  await addCaffeine(db, { mg: 160, drinkName: 'Monster', oz: null, countsAsWater: false, time: at('18:03') });
  const logs = (await db.foodLogs.toArray()).filter((l) => l.meal === 'dinner');
  expect(logs).toHaveLength(4);
  return logs;
}
const savedDinner = async () => {
  const { items } = itemsFromLogs(await dinner(), await foods());
  return createMeal(db, defaultMealName('dinner', items), items);
};
const picksOf = async (id: number) => resolveItems(await get(id), await foods()).map((r) => ({ itemId: r.item.id, amount: r.item.amount, portion: r.portion }));

describe('saving a meal', () => {
  it('keeps foods with amount and portion, estimates with their numbers; linked drinks are left out', async () => {
    const { items, drinks } = itemsFromLogs(await dinner(), await foods());
    expect(drinks).toBe(1);
    expect(items).toMatchObject([
      { kind: 'food', foodId: chicken, name: 'Chicken', amount: 150, portion: GRAM, nutrients: null },
      { kind: 'food', foodId: rice, name: 'Rice', amount: 1.5, portion: CUP, nutrients: null },
      { kind: 'estimate', foodId: null, name: 'Side salad', amount: 2, portion: { label: 'serving' }, nutrients: { energy_kcal: 80, fiber: 2 } },
    ]);
    expect(new Set(items.map((i) => i.id)).size).toBe(3);
    expect(defaultMealName('dinner', items)).toBe('Dinner: Chicken');
  });

  it('only a caffeine drink: nothing to save', async () => {
    const drinksOnly = (await dinner()).filter((l) => l.caffeineEntryId != null);
    expect(itemsFromLogs(drinksOnly, await foods())).toEqual({ items: [], drinks: 1 });
  });

  it("an entry whose portion the food no longer has keeps the entry's own portion", async () => {
    const logs = await dinner();
    await db.foods.update(rice, { portions: [GRAM] });
    const item = itemsFromLogs(logs, await foods()).items[1];
    expect(item.portion).toMatchObject({ label: '1 cup', grams: 158 });
    const [r] = resolveItems({ items: [item] }, await foods());
    expect(itemValues(r)!.grams).toBe(237);
    expect(r.portions.map((p) => p.label)).toEqual(['1 cup', 'g']);
  });
});

describe('logging a saved meal', () => {
  it('Add all: one normal entry per item, at the picked meal and time, and the use counts go up', async () => {
    const id = await savedDinner();
    const before = (await db.foods.get(rice))!.useCount;
    const caffeine = await db.caffeineEntries.count();
    const r = (await logMeal(db, id, await picksOf(id), { meal: 'lunch', at: at('12:30', '2026-12-21') }))!;
    const logs = (await db.foodLogs.bulkGet(r.logIds)).map((l) => l!);
    expect(logs).toMatchObject([
      { foodId: chicken, foodName: 'Chicken', kind: 'custom', amount: 150, portionLabel: 'g', grams: 150, meal: 'lunch', date: '2026-12-21', source: 'manual' },
      { foodId: rice, foodName: 'Rice', amount: 1.5, portionLabel: '1 cup', grams: 237 },
      { foodId: null, foodName: 'Side salad', kind: 'estimate', amount: 2, nutrients: { energy_kcal: 160, fiber: 4 } },
    ]);
    expect(logs[0].nutrients.energy_kcal).toBeCloseTo(247.5);
    expect(logs[1].nutrients.carbs).toBeCloseTo(66.36);
    expect(logs[1].nutrients.iron).toBeCloseTo(2.37); // the full nutrient profile, not just the macros
    expect((await db.foods.get(rice))!.useCount).toBe(before + 1);
    expect(await get(id)).toMatchObject({ useCount: 1, lastUsedAt: at('12:30', '2026-12-21') });
    expect(await db.caffeineEntries.count()).toBe(caffeine);
  });

  it('edited amounts and portions count, unchecked items are left out, the saved meal is unchanged', async () => {
    const id = await savedDinner();
    const before = (await get(id)).items;
    const [, riceP, salad] = await picksOf(id);
    const r = (await logMeal(db, id, [{ ...riceP, amount: 200, portion: GRAM }, { ...salad, amount: 0.5 }], { meal: 'dinner', at: at('19:00') }))!;
    const logs = (await db.foodLogs.bulkGet(r.logIds)).map((l) => l!);
    expect(logs.map((l) => [l.foodName, l.amount, l.portionLabel])).toEqual([['Rice', 200, 'g'], ['Side salad', 0.5, 'serving']]);
    expect(logs[0].nutrients.energy_kcal).toBeCloseTo(260);
    expect(logs[1].nutrients.energy_kcal).toBeCloseTo(40);
    expect((await get(id)).items).toEqual(before);
  });

  it('entries are independent snapshots: food edits, meal edits and other entries never change them', async () => {
    const id = await savedDinner();
    const to = { meal: 'dinner' as const, at: at('19:00') };
    const a = (await logMeal(db, id, await picksOf(id), to))!;
    const old = (await db.foodLogs.get(a.logIds[1]))!;
    await saveCustomFood(db, rice, custom('Rice', { nutrients: { energy_kcal: 999 } }));
    await updateMealItem(db, id, (await get(id)).items[1].id, { amount: 9 });
    await updateLog(db, a.logIds[0], { amount: 1, factor: 0.01, nutrients: { energy_kcal: 1.65 } });
    await deleteLog(db, a.logIds[2]);
    expect(await db.foodLogs.get(a.logIds[1])).toEqual(old);
    // Logged again: the food's new numbers and the meal's new amount; the first entries stay.
    const b = (await logMeal(db, id, await picksOf(id), to))!;
    expect((await db.foodLogs.get(b.logIds[1]))!.nutrients.energy_kcal).toBeCloseTo((999 * 9 * 158) / 100);
    expect(await db.foodLogs.get(a.logIds[1])).toEqual(old);
    await deleteMeal(db, id);
    expect(await db.foodLogs.get(a.logIds[1])).toEqual(old);
  });

  it('Undo removes exactly those entries and takes back the counts', async () => {
    const id = await savedDinner();
    const logs = await db.foodLogs.toArray();
    const count = (await db.foods.get(chicken))!.useCount;
    const r = (await logMeal(db, id, await picksOf(id), { meal: 'dinner', at: at('19:00') }))!;
    await undoLogMeal(db, r);
    expect(await db.foodLogs.toArray()).toEqual(logs);
    expect((await db.foods.get(chicken))!.useCount).toBe(count);
    expect((await get(id)).useCount).toBe(0);
  });

  it('an amount that cannot be worked out saves nothing at all', async () => {
    const id = await savedDinner();
    const n = await db.foodLogs.count();
    const [a, b] = await picksOf(id);
    await expect(logMeal(db, id, [a, { ...b, amount: 0 }], { meal: 'dinner', at: at('19:00') })).rejects.toThrow(/Rice/);
    expect(await db.foodLogs.count()).toBe(n);
    expect((await get(id)).useCount).toBe(0);
  });
});

describe('missing foods', () => {
  const twoFoods = async () => {
    const all = await foods();
    return createMeal(db, 'Bowl', [foodItem(all[0], GRAM, 100), foodItem(all[1], CUP, 1)]);
  };

  it('a deleted food shows as missing and is skipped; Undo of the delete links it again', async () => {
    const id = await twoFoods();
    const row = (await deleteFood(db, rice))!;
    const list = resolveItems(await get(id), await foods());
    expect(list.map((r) => [r.name, r.food != null])).toEqual([['Chicken', true], ['Rice', false]]);
    expect(itemValues(list[1])).toBeNull();
    const r = (await logMeal(db, id, await picksOf(id), { meal: 'dinner', at: at('19:00') }))!;
    expect(r.logIds).toHaveLength(1);
    await restoreFood(db, row);
    expect(resolveItems(await get(id), await foods()).every((x) => x.food)).toBe(true);
    expect((await get(id)).items[1]).not.toHaveProperty('lostFoodId');
  });

  it("another food that gets the deleted food's id never takes its place", async () => {
    const id = await twoFoods();
    await deleteFood(db, rice);
    await db.foods.add({ ...((await db.foods.get(chicken)) as Food), id: rice, name: 'Cake' });
    expect(resolveItems(await get(id), await foods())[1].food).toBeNull();
  });

  it('only missing foods: nothing is logged', async () => {
    const id = await createMeal(db, 'Rice', [foodItem((await foods())[1], CUP, 1)]);
    await deleteFood(db, rice);
    expect(await logMeal(db, id, await picksOf(id), { meal: 'dinner', at: at('19:00') })).toBeNull();
    expect((await get(id)).useCount).toBe(0);
  });

  it('undoing the entry that added a food keeps the food once a saved meal uses it', async () => {
    const r = await logFood(db, { food: custom('Beans'), portion: GRAM, amount: 50, meal: 'dinner', at: at('18:00') });
    await createMeal(db, 'Beans', [foodItem((await db.foods.get(r.foodId))!, GRAM, 50)]);
    await undoLogFood(db, r);
    expect(await db.foods.get(r.foodId)).toBeDefined();
  });
});

describe('managing', () => {
  it('rename, amounts, add, remove (Undo puts it back in place), delete with Undo', async () => {
    const id = await savedDinner();
    await renameMeal(db, id, '  Usual dinner ');
    const [, riceItem] = (await get(id)).items;
    await Promise.all([updateMealItem(db, id, riceItem.id, { amount: 2 }), updateMealItem(db, id, riceItem.id, { portion: GRAM })]);
    expect((await get(id)).items[1]).toMatchObject({ amount: 2, portion: GRAM });
    await removeMealItem(db, id, riceItem.id);
    expect((await get(id)).items.map((i) => i.name)).toEqual(['Chicken', 'Side salad']);
    await addMealItem(db, id, riceItem, 1);
    await addMealItem(db, id, estimateItem('', { energy_kcal: 50 }));
    expect((await get(id)).items.map((i) => i.name)).toEqual(['Chicken', 'Rice', 'Side salad', 'Estimate']);
    const row = (await deleteMeal(db, id))!;
    expect(await db.savedMeals.count()).toBe(0);
    await restoreMeal(db, row);
    expect((await get(id)).name).toBe('Usual dinner');
    expect((await loadFood(db)).savedMeals).toHaveLength(1);
  });

  it('search: words in the meal or its items, most used first', async () => {
    const all = await foods();
    const a = await createMeal(db, 'Bowl', [foodItem(all[1], CUP, 1)]);
    const b = await createMeal(db, 'Sunday lunch', [foodItem(all[0], GRAM, 100)]);
    await db.savedMeals.update(b, { useCount: 3 });
    const meals = await db.savedMeals.toArray();
    const ids = (q: string) => searchMeals(meals, all, q).map((m) => m.id);
    expect(ids('')).toEqual([b, a]);
    expect(ids('sun lunch')).toEqual([b]);
    expect(ids('rice')).toEqual([a]);
    expect(ids('pizza')).toEqual([]);
  });
});

describe('USDA Dishes (Survey FNDDS, recorded replies)', () => {
  const soup = mapUsdaFood(SOUP)!;

  it('search hits and details, with the USDA portions ("Quantity not specified" is not one)', () => {
    expect(mapSearchHits(DISHES)[0]).toEqual({ fdcId: 2709149, name: 'Soup, chicken noodle', brand: null, dataType: DISH_TYPE, detail: '53 kcal per 100 g' });
    expect(mapSearchHits(DISHES)).toHaveLength(6);
    expect(soup).toMatchObject({ kind: 'usda', usdaDataType: DISH_TYPE, basis: 'per100g', brand: null, source: 'USDA' });
    expect(soup.nutrients).toMatchObject({ energy_kcal: 53, protein: 3.84, carbs: 6.21, fiber: 0.7, sodium: 248, folate: 27, vitamin_a: 29 });
    expect(soup.portions.map((p) => [p.label, p.grams])).toEqual([['1 cup', 245], ['g', 1], ['oz', expect.any(Number)]]);
    expect(defaultPortion(soup)).toMatchObject({ portion: { label: '1 cup' }, amount: 1 });
  });

  const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  const usda = (dishes: () => Promise<Response>) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const types: string[] = JSON.parse(String(init!.body)).dataType;
      if (types.includes(DISH_TYPE)) return dishes();
      return reply(types.includes('Branded') ? BRANDED : WHOLE);
    };
    return { calls, fetchFn };
  };

  it('asks for all three parts with a POST (USDA rejects some GETs at random)', async () => {
    const { calls, fetchFn } = usda(() => reply(DISHES));
    const r = await searchUsda('chicken noodle soup', 'KEY', { fetchFn });
    expect(r.dishes[0].name).toBe('Soup, chicken noodle');
    expect(r.whole.length && r.branded.length).toBeTruthy();
    expect(r.failed).toEqual([]);
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.init?.method === 'POST' && c.url.endsWith('/foods/search?api_key=KEY'))).toBe(true);
    expect(JSON.parse(String(calls[1].init!.body))).toEqual({ query: 'chicken noodle soup', dataType: [DISH_TYPE], pageSize: 15 });
  });

  it('a failed Dishes search keeps the other results and says so', async () => {
    const { fetchFn } = usda(() => reply({}, 400));
    const r = await searchFoods('apple', [], { key: 'KEY', online: true, usda: (q, k, o) => searchUsda(q, k, { ...o, fetchFn }) });
    expect(r.whole.length && r.branded.length).toBeTruthy();
    expect(r).toMatchObject({ dishes: [], failed: [{ part: 'dish', message: 'USDA answered 400.' }], note: null });
  });

  it('a dish already in the library is listed once, under Your foods and the Dishes chip', async () => {
    const { fetchFn } = usda(() => reply(DISHES));
    const mine = [{ ...soup, id: 1, hidden: false, useCount: 1, lastUsedAt: '', createdAt: '', updatedAt: '' } as Food];
    const r = await searchFoods('chicken noodle', mine, { key: 'KEY', online: true, usda: (q, k, o) => searchUsda(q, k, { ...o, fetchFn }) });
    expect(r.library).toHaveLength(1);
    expect(r.dishes.map((h) => h.fdcId)).not.toContain(2709149);
    expect((['all', 'dish', 'whole', 'branded'] as const).map((f) => inFilter(mine[0], f))).toEqual([true, true, false, false]);
  });
});

describe('backup and CSV', () => {
  it('saved meals round-trip and still log; an older backup restores with none', async () => {
    const id = await savedDinner();
    const file = parseBackup(backupToJson(await createBackup(db)));
    expect(file.schemaVersion).toBe(19);
    const rows = await migrateBackup(file);
    expect(previewRows(rows).find((r) => r.table === 'savedMeals')).toMatchObject({ label: 'Saved meals', count: 1 });
    const fresh = new HealthDB(`meals-restore-${Math.random()}`);
    await restoreRows(fresh, rows, file.exportedAt);
    expect(await fresh.savedMeals.toArray()).toEqual(await db.savedMeals.toArray());
    expect((await logMeal(fresh, id, await picksOf(id), { meal: 'dinner', at: at('19:00') }))!.logIds).toHaveLength(3);

    const old = { ...file, schemaVersion: 18, tables: Object.fromEntries(Object.entries(file.tables).filter(([k]) => k !== 'savedMeals')) };
    const oldRows = await migrateBackup(parseBackup(JSON.stringify(old)));
    expect(oldRows.savedMeals).toEqual([]);
    expect(oldRows.foodLogs).toHaveLength((await db.foodLogs.count()));
  });

  it('saved_meals.csv: one row per item, missing foods marked', async () => {
    const id = await createMeal(db, 'Bowl, big', [foodItem((await foods())[0], GRAM, 150), foodItem((await foods())[1], CUP, 1), estimateItem('Salsa', { energy_kcal: 20 })]);
    await createMeal(db, 'Empty', []);
    await deleteFood(db, rice);
    await db.savedMeals.update(id, { useCount: 2, lastUsedAt: at('19:00') });
    const lines = savedMealsCsv(await db.savedMeals.toArray(), await foods()).trim().split('\r\n');
    expect(lines.slice(1)).toEqual([
      '"Bowl, big",2,2026-12-20 19:00,1,Chicken,food,150,g,150,248,46.5,0,,',
      '"Bowl, big",2,2026-12-20 19:00,2,Rice,missing food,1,1 cup,,,,,,',
      '"Bowl, big",2,2026-12-20 19:00,3,Salsa,estimate,1,serving,,20,,,,',
      'Empty,0,,,,,,,,,,,,',
    ]);
    const empty = { water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [] };
    expect(allCsvFiles(empty).map((f) => f.name)).toContain('saved_meals.csv');
  });
});
