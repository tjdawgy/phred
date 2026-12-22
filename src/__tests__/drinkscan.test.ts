// Scanning a drink from Caffeine "+ Add" (D85): the lookup order, caffeine from the
// data (never guessed), saving the drink + food + log, and rescans.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, type Food } from '../db';
import { normalizeBarcode, type Barcode } from '../barcode/barcode';
import { backupToJson, createBackup, parseBackup, restoreRows } from '../backup/backup';
import { foodFromDraft, lookupFoodBarcode, mapOffProduct, type FoodDraft } from '../food/barcodeLookup';
import { totals } from '../food/food';
import { ensureFood } from '../food/store';
import { withoutCaffeine } from '../logging/drinkLink';
import { caffeineForServing, drinkDraft, drinkPortion, drinkServing, lookupDrinkBarcode, saveScannedDrink, scaledMg, servingScale, undoScannedDrink } from '../logging/scanDrink';
import { addCaffeine, prefillFor, setDrinkBarcode, setDrinkLink } from '../logging/store';

const fixture = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures', name), 'utf8'));
const bc = (s: string): Barcode => {
  const r = normalizeBarcode(s);
  if (!r.ok) throw new Error(r.error);
  return r.barcode;
};
const COLA = bc('049000028911');
const MONSTER = bc('070847020912');
const NOTHING = bc('071234567898');
const at = (t: string, date = '2026-12-21') => `${date}T${t}:00-07:00`;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** USDA knows the Monster can; Open Food Facts knows Diet Coke. */
const fakeFetch = (hosts: string[]) => async (url: string) => {
  const u = new URL(url);
  hosts.push(u.hostname);
  if (u.hostname === 'api.nal.usda.gov') {
    if (!u.pathname.endsWith('/foods/search')) return reply(fixture('usda/branded-monster-ml.json'));
    return reply({ foods: u.searchParams.get('query') === MONSTER.code ? [{ fdcId: 2124882, gtinUpc: MONSTER.code }] : [] });
  }
  return u.pathname.includes(COLA.code) ? reply(fixture('off/product-0049000028911.json')) : reply(fixture('off/product-not-found.json'), 404);
};
const noFetch = async () => {
  throw new Error('no network call expected');
};

/** An Open Food Facts reply for a drink. */
const off = (product: Record<string, unknown>) => drinkDraft(mapOffProduct({ status: 1, product: { product_name: 'Fizz', ...product } }, COLA.code)!);
const mgOf = (d: FoodDraft, oz: number | null, servings: number | null = null) => {
  const s = drinkServing(foodFromDraft(d));
  return scaledMg(s, servingScale(s, oz, servings));
};

let db: HealthDB;
let n = 0;
beforeEach(() => {
  db = new HealthDB(`drinkscan-${n++}`);
});

/** Diet Coke as reviewed: found on Open Food Facts, 12 fl oz, 46 mg. */
async function saveCola(time = at('09:00')) {
  const r = await lookupDrinkBarcode(db, COLA, { key: '', online: true, fetch: fakeFetch([]) });
  if (r.kind !== 'found') throw new Error(r.kind);
  const food = foodFromDraft(drinkDraft(r.candidates[0].draft));
  const s = drinkServing(food);
  return saveScannedDrink(db, { name: 'Diet Coke', brand: 'Coca-Cola', mg: s.mg!, oz: 12, countsAsWater: false, time, barcode: COLA.code, nutrition: { food, ...drinkPortion(food, s, 1, 12) } });
}

describe('lookup order', () => {
  it('your drink wins, with no network (offline too)', async () => {
    await ensureFood(db, { ...foodFromDraft(off({ nutriments: { caffeine_100g: 0.01 } })), barcode: COLA.code });
    await addCaffeine(db, { drinkName: 'My cola', mg: 46, oz: 12, countsAsWater: false, time: at('08:00') });
    await setDrinkBarcode(db, (await db.drinks.toArray())[0].id!, COLA.code);
    const r = await lookupDrinkBarcode(db, COLA, { key: 'K', online: false, fetch: noFetch });
    expect(r).toMatchObject({ kind: 'drinks', drinks: [{ name: 'My cola' }] });
  });

  it('then your foods, with no network', async () => {
    await ensureFood(db, { ...foodFromDraft(off({ nutriments: { caffeine_100g: 0.01 } })), barcode: COLA.code });
    const r = await lookupDrinkBarcode(db, COLA, { key: 'K', online: false, fetch: noFetch });
    expect(r).toMatchObject({ kind: 'library', foods: [{ name: 'Fizz' }] });
  });

  it('a drink already linked to the food with that barcode is that drink', async () => {
    const foodId = await ensureFood(db, { ...foodFromDraft(off({ nutriments: { caffeine_100g: 0.01 } })), barcode: COLA.code });
    await addCaffeine(db, { drinkName: 'My cola', mg: 46, oz: 12, countsAsWater: false, time: at('08:00') });
    await setDrinkLink(db, (await db.drinks.toArray())[0].id!, { foodId, portionLabel: '100 ml', amount: 1, mg: 46 });
    expect(await lookupDrinkBarcode(db, COLA, { key: '', online: false, fetch: noFetch })).toMatchObject({ kind: 'drinks', drinks: [{ name: 'My cola' }] });
  });

  it('then USDA Branded, and only then Open Food Facts', async () => {
    const hosts: string[] = [];
    const usda = await lookupDrinkBarcode(db, MONSTER, { key: 'K', online: true, fetch: fakeFetch(hosts) });
    expect(usda).toMatchObject({ kind: 'found', candidates: [{ source: 'USDA' }] });
    expect(hosts[0]).toBe('api.nal.usda.gov');
    // USDA lists the caffeine: Open Food Facts isn't asked at all.
    hosts.length = 0;
    const withCaffeine = async (url: string) => {
      const res = await fakeFetch(hosts)(url);
      if (url.includes('/foods/search')) return res;
      const food = await res.json();
      return reply({ ...food, foodNutrients: [...food.foodNutrients, { nutrient: { id: 1057, unitName: 'mg' }, amount: 34 }] });
    };
    const full = await lookupDrinkBarcode(db, MONSTER, { key: 'K', online: true, fetch: withCaffeine });
    expect(full).toMatchObject({ kind: 'found', candidates: [{ draft: { nutrients: { caffeine: expect.any(Number) } } }] });
    expect(new Set(hosts)).toEqual(new Set(['api.nal.usda.gov']));
    hosts.length = 0;
    const o = await lookupDrinkBarcode(db, COLA, { key: 'K', online: true, fetch: fakeFetch(hosts) });
    expect(o).toMatchObject({ kind: 'found', candidates: [{ source: 'Open Food Facts' }] });
    expect(hosts[0]).toBe('api.nal.usda.gov');
    expect(hosts.at(-1)).toBe('world.openfoodfacts.org');
    expect((await lookupDrinkBarcode(db, NOTHING, { key: 'K', online: true, fetch: fakeFetch([]) })).kind).toBe('notFound');
  });
});

describe('caffeine from the data', () => {
  it('Open Food Facts per serving (grams → mg)', () => {
    const d = drinkDraft(mapOffProduct(fixture('off/product-0049000028911.json'), COLA.code)!);
    expect(drinkServing(foodFromDraft(d)).mg).toBe(46);
  });

  it('per 100 ml × the serving size', () => {
    // The real Monster reply (Dec 22 2026), without its per-serving value.
    const d = off({ serving_size: '1 serving (16 fl oz)', serving_quantity: 473.176, serving_quantity_unit: 'ml', nutriments: { caffeine_100g: 0.0338140565032884, caffeine_unit: 'g' } });
    const s = drinkServing(foodFromDraft(d));
    expect(s.oz).toBe(16);
    expect(mgOf(d, 16)).toBe(160);
    expect(mgOf(d, 8)).toBe(80); // half the can
  });

  it('a "355 g" serving of a liquid is 355 ml (real Celsius reply)', () => {
    const d = off({
      serving_size: '355.0g',
      serving_quantity: 355,
      serving_quantity_unit: 'g',
      nutrition_data_per: '100ml',
      product_quantity: 354.882,
      product_quantity_unit: 'ml',
      nutriments: { caffeine_100g: 0.05634, caffeine_serving: 0.2, caffeine_unit: 'g' },
    });
    expect(d).toMatchObject({ servingMl: 355, servingGrams: null, servingLabel: '1 serving (355 ml)' });
    expect(mgOf(d, 12)).toBe(200);
  });

  it('no serving size: nothing until the fl oz are typed, then converted exactly', () => {
    const d = off({ nutrition_data_per: '100ml', nutriments: { caffeine_100g: 0.032, caffeine_unit: 'g' } });
    const food = foodFromDraft(d);
    const s = drinkServing(food);
    expect(s).toMatchObject({ sized: false, mg: 32 });
    expect(mgOf(d, null)).toBeNull();
    expect(mgOf(d, 8.4)).toBe(79.5); // 248.4 ml
    expect(drinkPortion(food, s, servingScale(s, 8.4, null)!, 8.4)).toMatchObject({ portion: { label: 'fl oz' }, amount: 8.4 });
  });

  it('missing (or 0) caffeine stays empty', () => {
    const nutriments = { 'energy-kcal_100g': 45 };
    expect(mgOf(off({ serving_quantity: 355, serving_quantity_unit: 'ml', nutriments }), 12)).toBeNull();
    expect(mgOf(off({ serving_quantity: 355, serving_quantity_unit: 'ml', nutriments: { ...nutriments, caffeine_100g: 0 } }), 12)).toBeNull();
    expect(mgOf(off({ serving_quantity: 355, serving_quantity_unit: 'ml', nutriments: { ...nutriments, caffeine_100g: 0.1, caffeine_unit: '% DV' } }), 12)).toBeNull();
  });

  it('USDA: 8 "oza" reads 8 fl oz; no caffeine nutrient → empty', async () => {
    const r = await lookupFoodBarcode(db, MONSTER, { key: 'K', online: true, fetch: fakeFetch([]) });
    if (r.kind !== 'found') throw new Error(r.kind);
    const d = drinkDraft(r.candidates[0].draft);
    expect(d.servingLabel).not.toMatch(/oza/i);
    const s = drinkServing(foodFromDraft(d));
    expect(s.oz).toBeCloseTo(8, 0);
    expect(s.mg).toBeNull();
  });

  it('saving without caffeine is refused, and nothing is stored', async () => {
    await expect(saveScannedDrink(db, { name: 'X', brand: '', mg: 0, oz: null, countsAsWater: false, time: at('09:00'), barcode: COLA.code, nutrition: null })).rejects.toThrow(/caffeine/);
    expect(await db.drinks.count()).toBe(0);
  });
});

describe('saving a new drink', () => {
  it('stores the barcode on the drink and the food, links them, and logs at the chosen time', async () => {
    const r = await saveCola(at('15:30', '2026-12-20'));
    const d = (await db.drinks.get(r.drinkId))!;
    const f = (await db.foods.get(r.createdFoodId!))!;
    expect(d).toMatchObject({ name: 'Diet Coke', brand: 'Coca-Cola', mg: 46, oz: 12, countsAsWater: false, barcode: COLA.code, uses: 1, foodLink: { foodId: f.id, amount: 1, mg: 46 } });
    expect(f).toMatchObject({ barcode: COLA.code, source: 'Open Food Facts', useCount: 1 });
    expect(await db.caffeineEntries.get(r.caffeineId)).toMatchObject({ date: '2026-12-20', mg: 46, drinkId: d.id });
  });

  it('caffeine is never counted twice', async () => {
    const r = await saveCola();
    const e = (await db.caffeineEntries.get(r.caffeineId))!;
    const logs = await db.foodLogs.toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ id: e.foodLogId, caffeineEntryId: e.id, foodId: r.createdFoodId });
    expect(totals(logs).caffeine).toBeUndefined();
    expect((await db.foods.get(r.createdFoodId!))!.nutrients.caffeine).toBe(46); // the food itself knows it
  });

  it('a rescan finds the drink offline, and logging it adds no second drink or food', async () => {
    await saveCola();
    const r = await lookupDrinkBarcode(db, COLA, { key: '', online: false, fetch: noFetch });
    if (r.kind !== 'drinks') throw new Error(r.kind);
    const p = prefillFor(r.drinks[0].name, r.drinks)!;
    expect(p).toMatchObject({ mg: '46', oz: '12' });
    await addCaffeine(db, { drinkName: p.name, mg: Number(p.mg), oz: Number(p.oz), countsAsWater: p.countsAsWater, time: at('13:00') });
    expect(await db.drinks.toArray()).toMatchObject([{ uses: 2, barcode: COLA.code }]);
    expect(await db.foods.count()).toBe(1);
    expect(await db.foodLogs.count()).toBe(2);
  });

  it('a different size scales the linked food', async () => {
    const food = foodFromDraft(off({ serving_quantity: 240, serving_quantity_unit: 'ml', serving_size: '8 fl oz (240 ml)', nutriments: { 'energy-kcal_serving': 110, caffeine_serving: 0.08 } }));
    const s = drinkServing(food);
    const scale = servingScale(s, 16, null)!;
    expect(scaledMg(s, scale)).toBe(160);
    const r = await saveScannedDrink(db, { name: 'Big', brand: '', mg: 160, oz: 16, countsAsWater: false, time: at('09:00'), barcode: COLA.code, nutrition: { food, ...drinkPortion(food, s, scale, 16) } });
    const log = (await db.foodLogs.toArray())[0];
    expect(log.amount).toBe(16);
    expect(log.portionLabel).toBe('fl oz');
    expect(log.nutrients.energy_kcal).toBeCloseTo(217, 0); // 16 fl oz = 473 ml of a 240 ml serving
    expect((await db.foods.get(r.createdFoodId!))!.nutrients.caffeine).toBeCloseTo(81.1, 0);
  });

  it('from a library food: links it as is, without a copy', async () => {
    const foodId = await ensureFood(db, { ...foodFromDraft(off({ serving_quantity: 355, serving_quantity_unit: 'ml', nutriments: { 'energy-kcal_serving': 10 } })), barcode: COLA.code });
    const food = (await db.foods.get(foodId)) as Food;
    const r = await saveScannedDrink(db, { name: 'Fizz', brand: '', mg: 100, oz: 12, countsAsWater: true, time: at('09:00'), barcode: COLA.code, nutrition: { food, ...drinkPortion(food, drinkServing(food), 1, 12) } });
    expect(r.createdFoodId).toBeNull();
    expect(await db.foods.count()).toBe(1);
    expect((await db.foods.get(foodId))!.nutrients).toEqual(withoutCaffeine(food.nutrients));
    expect((await db.drinks.get(r.drinkId))!).toMatchObject({ countsAsWater: true, foodLink: { foodId } });
  });

  it('nothing found, no label: the drink keeps the barcode, only caffeine is logged', async () => {
    const r = await saveScannedDrink(db, { name: 'Mystery', brand: '', mg: 90, oz: null, countsAsWater: false, time: at('09:00'), barcode: NOTHING.code, nutrition: null });
    expect(await db.drinks.get(r.drinkId)).toMatchObject({ barcode: NOTHING.code, foodLink: null });
    expect(await db.foodLogs.count()).toBe(0);
  });

  it('a name you already have gets the barcode; one with another barcode is refused', async () => {
    await addCaffeine(db, { drinkName: 'diet coke', mg: 40, oz: 12, countsAsWater: false, time: at('08:00') });
    const r = await saveCola();
    expect(r.prevDrink).not.toBeNull();
    expect(await db.drinks.toArray()).toMatchObject([{ name: 'diet coke', barcode: COLA.code, mg: 46, uses: 2 }]);
    await expect(saveScannedDrink(db, { name: 'Diet Coke', brand: '', mg: 1, oz: null, countsAsWater: false, time: at('10:00'), barcode: NOTHING.code, nutrition: null })).rejects.toThrow(/another barcode/);
    expect(await db.caffeineEntries.count()).toBe(2);
  });

  it('Undo removes everything it added, or puts the old drink back', async () => {
    await undoScannedDrink(db, await saveCola());
    for (const t of [db.caffeineEntries, db.drinks, db.foods, db.foodLogs]) expect(await t.count()).toBe(0);
    await addCaffeine(db, { drinkName: 'Diet Coke', mg: 40, oz: 12, countsAsWater: false, time: at('08:00') });
    const before = await db.drinks.toArray();
    await undoScannedDrink(db, await saveCola());
    expect(await db.drinks.toArray()).toEqual(before);
    expect(await db.caffeineEntries.count()).toBe(1);
    expect(await db.foods.count()).toBe(0);
  });

  it('the barcode is in backups', async () => {
    await saveCola();
    const file = parseBackup(backupToJson(await createBackup(db)));
    const other = new HealthDB(`drinkscan-${n++}`);
    await restoreRows(other, file.tables, file.exportedAt);
    expect((await other.drinks.toArray())[0].barcode).toBe(COLA.code);
  });
});

describe('USDA without caffeine: Open Food Facts for just the caffeine', () => {
  const real = { nutrition_data_per: '100ml', serving_size: '1 serving (16 fl oz)', serving_quantity: 473.176, serving_quantity_unit: 'ml' };
  const monster = (over: Record<string, unknown> = {}, nutriments: Record<string, unknown> = { caffeine_100g: 0.0338140565032884, caffeine_serving: 0.16, caffeine_unit: 'g' }) => ({
    status: 1,
    product: { product_name: 'Monster Energy', ...real, ...over, nutriments: { 'energy-kcal_100g': 45, ...nutriments } },
  });
  /** USDA has the can; Open Food Facts answers `body` (null = 404, 'down' = no network). */
  const both = (body: unknown, urls: string[] = []) => async (url: string) => {
    urls.push(url);
    if (!url.includes('openfoodfacts')) return fakeFetch([])(url);
    if (body === 'down') throw new TypeError('Load failed');
    return body ? reply(body) : reply(fixture('off/product-not-found.json'), 404);
  };
  const look = async (body: unknown, urls?: string[]) => {
    const r = await lookupDrinkBarcode(db, MONSTER, { key: 'K', online: true, fetch: both(body, urls) });
    if (r.kind !== 'found') throw new Error(r.kind);
    const food = foodFromDraft(drinkDraft(r.candidates[0].draft));
    const s = drinkServing(food);
    return { r, food, s, mg: r.caffeineFrom ? caffeineForServing(r.caffeineFrom, food, s) : null };
  };
  const usdaFood = (ml: number) => foodFromDraft({ name: 'X', brand: '', servingLabel: `1 can (${ml} ml)`, servingGrams: null, servingMl: ml, nutrients: { energy_kcal: 1 }, barcode: null, origin: null, notes: [] });
  const mgFor = (ml: number, body: unknown) => {
    const food = usdaFood(ml);
    return caffeineForServing(mapOffProduct(body, null)!, food, drinkServing(food));
  };

  it('the product stays USDA\'s; a 16 fl oz value becomes the 8 fl oz serving\'s', async () => {
    const { r, food, mg } = await look(monster());
    expect(r.kind === 'found' && r.candidates.map((c) => c.source)).toEqual(['USDA']);
    expect(food).toMatchObject({ source: 'USDA', fdcId: 2124882 });
    expect(food.nutrients.caffeine).toBeUndefined();
    expect(mg).toBeGreaterThan(79);
    expect(mg).toBeLessThan(82);
  });
  it('per serving as is when the servings match; per 100 ml converted otherwise', () => {
    expect(mgFor(473, monster())).toBe(160);
    const per100 = monster({ serving_size: '', serving_quantity: null, serving_quantity_unit: null }, { caffeine_100g: 0.032, caffeine_unit: 'g' });
    expect(mgFor(250, per100)).toBe(80);
    // Listed "per 100 g", but USDA sells it by ml.
    expect(mgFor(250, { ...per100, product: { ...per100.product, nutrition_data_per: '100g' } })).toBe(80);
  });
  it('sizes that can\'t be compared are not guessed', () => {
    const food = { ...usdaFood(473), portions: [{ label: '1 serving', grams: null, servings: 1 }] };
    expect(caffeineForServing(mapOffProduct(monster(), null)!, food, drinkServing(food))).toBeNull();
  });
  it('nothing there, no caffeine, or a failed call: stays empty, the USDA result still opens', async () => {
    for (const body of [null, 'down', monster({}, {}), monster({}, { caffeine_serving: 0 })]) {
      const { r, s } = await look(body);
      expect(r.caffeineFrom).toBeUndefined();
      expect(s.mg).toBeNull();
    }
  });
  it('also for a USDA food already saved; not offline, not when it has caffeine, not for a saved drink', async () => {
    const { food } = await look(null);
    const id = await ensureFood(db, food);
    const urls: string[] = [];
    const again = (online: boolean) => lookupDrinkBarcode(db, MONSTER, { key: 'K', online, fetch: both(monster(), urls) });
    expect(await again(true)).toMatchObject({ kind: 'library', caffeineFrom: { origin: { source: 'Open Food Facts' } } });
    expect(urls).toHaveLength(1);
    expect((await again(false)).caffeineFrom).toBeUndefined();
    await db.foods.update(id, { nutrients: { ...food.nutrients, caffeine: 80 } });
    expect((await again(true)).caffeineFrom).toBeUndefined();
    const s = drinkServing(food);
    await saveScannedDrink(db, { name: 'Monster', brand: '', mg: 160, oz: 16, countsAsWater: false, time: at('09:00'), barcode: MONSTER.code, nutrition: { food: (await db.foods.get(id))!, ...drinkPortion(food, s, 1, 16) } });
    expect((await again(true)).kind).toBe('drinks');
    expect(urls).toHaveLength(1);
  });
});
