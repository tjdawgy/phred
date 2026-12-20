// Food barcodes (D66–D68): normalizing codes for USDA's GTIN search, the lookup
// order (your foods → USDA Branded → Open Food Facts), the mappers, the v15
// migration of stored barcodes, and the D69 meal time default.
// USDA replies are the recorded ones in fixtures/usda; Open Food Facts replies were
// recorded Dec 20 2026 (fixtures/off, with the fields Phred asks for).
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HealthDB, STORES, type Food, type FoodLog } from '../db';
import { canonicalBarcode, normalizeBarcode, type Barcode } from '../barcode/barcode';
import {
  draftFromUsda,
  FOOD_OFFLINE_TEXT,
  gtinQueries,
  lookupFoodBarcode,
  mapOffProduct,
  NO_KEY_NOTE,
  OFF_HEADERS,
  offUrl,
  usdaIdsForBarcode,
} from '../food/barcodeLookup';
import { latestMealTime } from '../food/food';
import { mapUsdaFood } from '../food/usda';

const USDA = resolve(import.meta.dirname, 'fixtures/usda');
const OFF = resolve(import.meta.dirname, 'fixtures/off');
const json = (dir: string, name: string) => JSON.parse(readFileSync(resolve(dir, name), 'utf8'));
const bc = (s: string): Barcode => {
  const r = normalizeBarcode(s);
  if (!r.ok) throw new Error(r.error);
  return r.barcode;
};

const MONSTER = bc('0 70847 02091 2');
const GRANOLA = bc('0016000160583'); // EAN-13 form of a UPC-A
const COLA = bc('049000028911'); // Diet Coke 12 fl oz can: not in our USDA fixtures, in OFF
const PRINGLES = bc('038000138416');
const NOTHING = bc('071234567898');

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/**
 * A fetch with USDA's search answering by query (the free-text search also returns
 * other foods: only matching gtinUpc counts) and food details from the fixtures.
 */
function fakeFetch(urls: string[], opts: { offline?: boolean; usdaDown?: boolean } = {}) {
  return async (url: string) => {
    urls.push(url);
    if (opts.offline) throw new TypeError('Load failed');
    const u = new URL(url);
    if (u.hostname === 'api.nal.usda.gov') {
      if (opts.usdaDown) return new Response('down', { status: 503 });
      if (u.pathname.endsWith('/foods/search')) {
        const q = u.searchParams.get('query');
        const other = { fdcId: 1, gtinUpc: '070847020929', description: 'OTHER' };
        if (q === '070847020912') return ok({ foods: [other, { fdcId: 2124882, gtinUpc: '070847020912', publishedDate: '2021-10-28' }] });
        // USDA stored the granola bar as 13 digits: the 12-digit query finds nothing, the GTIN-13 one does.
        if (q === '0016000160583') return ok({ foods: [{ fdcId: 2560775, gtinUpc: '0016000160583' }] });
        return ok({ foods: [other] });
      }
      const id = u.pathname.split('/').pop();
      const file = { '2124882': 'branded-monster-ml.json', '2560775': 'branded-granola-bar.json' }[id!];
      return file ? ok(json(USDA, file)) : new Response('{}', { status: 404 });
    }
    if (u.hostname === 'world.openfoodfacts.org') {
      const code = u.pathname.match(/(\d+)\.json$/)![1];
      if (['0049000028911', '0038000138416', '0016000275287', '0016000160583'].includes(code)) return ok(json(OFF, `product-${code}.json`));
      return new Response(JSON.stringify(json(OFF, 'product-not-found.json')), { status: 404 });
    }
    throw new Error(`unexpected ${url}`);
  };
}

const stored = (over: Partial<Food>): Food => ({
  name: 'X',
  brand: null,
  kind: 'custom',
  fdcId: null,
  usdaDataType: null,
  basis: 'perServing',
  servingGrams: null,
  nutrients: { energy_kcal: 100 },
  portions: [{ label: '1 serving', grams: null, servings: 1 }],
  barcode: null,
  hidden: false,
  lastUsedAt: '',
  useCount: 0,
  source: 'manual',
  createdAt: 'x',
  updatedAt: 'x',
  ...over,
});

let n = 0;
const freshDb = async () => {
  const db = new HealthDB(`foodscan-${n++}`);
  await db.open();
  return db;
};

describe('barcode forms for USDA', () => {
  it('tries UPC-A, then its GTIN-13 and GTIN-14 forms', () => {
    expect(gtinQueries(MONSTER)).toEqual(['070847020912', '0070847020912', '00070847020912']);
    expect(gtinQueries(bc('4006381333931'))).toEqual(['4006381333931', '04006381333931']); // EAN-13
    expect(gtinQueries(bc('96385074'))).toEqual(['96385074', '00000096385074']); // EAN-8
  });
  it('normalizes leading zeros: 12, 13 and 14 digits name the same product', () => {
    for (const s of ['016000160583', '0016000160583', '00016000160583']) expect(canonicalBarcode(s)).toBe('016000160583');
    expect(canonicalBarcode('123')).toBeNull();
    expect(canonicalBarcode(null)).toBeNull();
  });
  it('keeps only search hits whose gtinUpc is the scanned code', async () => {
    const urls: string[] = [];
    expect(await usdaIdsForBarcode(GRANOLA, 'K', fakeFetch(urls))).toEqual([2560775]);
    expect(urls.map((u) => new URL(u).searchParams.get('query'))).toEqual(['016000160583', '0016000160583']);
    expect(urls.every((u) => new URL(u).searchParams.get('dataType') === 'Branded')).toBe(true);
  });
});

describe('lookup order', () => {
  it('finds a saved food by barcode first, with no network (works offline)', async () => {
    const db = await freshDb();
    await db.foods.add(stored({ name: 'Granola bar', barcode: '016000160583' }));
    const urls: string[] = [];
    const r = await lookupFoodBarcode(db, GRANOLA, { key: 'K', online: false, fetch: fakeFetch(urls) });
    expect(r.kind).toBe('library');
    expect(r.kind === 'library' && r.foods.map((f) => f.name)).toEqual(['Granola bar']);
    expect(urls).toEqual([]);
  });

  it('offline and not saved: says so, calls nothing', async () => {
    const urls: string[] = [];
    const r = await lookupFoodBarcode(await freshDb(), GRANOLA, { key: 'K', online: false, fetch: fakeFetch(urls) });
    expect(r).toMatchObject({ kind: 'error', offline: true, message: FOOD_OFFLINE_TEXT });
    expect(urls).toEqual([]);
  });

  it('then USDA Branded: a draft per serving, with the barcode; Open Food Facts is not called', async () => {
    const urls: string[] = [];
    const r = await lookupFoodBarcode(await freshDb(), MONSTER, { key: 'K', online: true, fetch: fakeFetch(urls) });
    expect(r.kind).toBe('found');
    if (r.kind !== 'found') return;
    expect(r.candidates).toHaveLength(1);
    const d = r.candidates[0].draft;
    expect(d).toMatchObject({ name: 'Monster, Ultra Sunrise Energy Drink', brand: 'Monster', barcode: '070847020912', servingMl: 240, servingGrams: null });
    expect(d.servingLabel).toBe('8 oza (240 ml)');
    expect(d.origin).toMatchObject({ source: 'USDA', fdcId: 2124882, usdaDataType: 'Branded' });
    expect(urls.some((u) => u.includes('openfoodfacts'))).toBe(false);
  });

  it('a USDA food already in the library (logged from search) gets the barcode and is used', async () => {
    const db = await freshDb();
    const id = (await db.foods.add(stored({ name: 'Crunchy Granola Bars', kind: 'usda', fdcId: 2560775 }))) as number;
    const r = await lookupFoodBarcode(db, GRANOLA, { key: 'K', online: true, fetch: fakeFetch([]) });
    expect(r.kind).toBe('known');
    expect((await db.foods.get(id))?.barcode).toBe('016000160583');
    // The rescan now hits the library.
    expect((await lookupFoodBarcode(db, GRANOLA, { key: 'K', online: false })).kind).toBe('library');
  });

  it('then Open Food Facts when USDA has nothing', async () => {
    const urls: string[] = [];
    const r = await lookupFoodBarcode(await freshDb(), COLA, { key: 'K', online: true, fetch: fakeFetch(urls) });
    expect(r.kind).toBe('found');
    if (r.kind !== 'found') return;
    expect(r.candidates[0]).toMatchObject({ source: 'Open Food Facts', name: 'Diet Coke Soft Drink', brand: 'Coca-Cola', detail: '1 can (354.9 mL) · 0 kcal' });
    const last = urls[urls.length - 1];
    expect(urls.filter((u) => u.includes('api.nal.usda.gov'))).toHaveLength(3); // UPC-A, GTIN-13, GTIN-14: none matched
    expect(last).toBe(offUrl(COLA));
    expect(last).toContain('/0049000028911.json?fields=');
  });

  it('names the app to Open Food Facts (X-User-Agent, app_name), read-only GET', async () => {
    const inits: (RequestInit | undefined)[] = [];
    const inner = fakeFetch([]);
    await lookupFoodBarcode(await freshDb(), PRINGLES, {
      key: '',
      online: true,
      fetch: (u, i) => {
        inits.push(i);
        return inner(u);
      },
    });
    expect(inits).toEqual([{ headers: OFF_HEADERS }]);
    expect(offUrl(PRINGLES)).toContain('app_name=Phred');
  });

  it('with no USDA key: straight to Open Food Facts, with a note', async () => {
    const urls: string[] = [];
    const r = await lookupFoodBarcode(await freshDb(), PRINGLES, { key: '', online: true, fetch: fakeFetch(urls) });
    expect(r).toMatchObject({ kind: 'found', notes: [NO_KEY_NOTE] });
    expect(urls.every((u) => u.includes('openfoodfacts'))).toBe(true);
  });

  it('USDA down: still tries Open Food Facts', async () => {
    const r = await lookupFoodBarcode(await freshDb(), COLA, { key: 'K', online: true, fetch: fakeFetch([], { usdaDown: true }) });
    expect(r.kind).toBe('found');
    expect(r.kind === 'found' && r.notes).toEqual(['USDA: USDA answered 503.']);
  });

  it('not anywhere: not found', async () => {
    const r = await lookupFoodBarcode(await freshDb(), NOTHING, { key: 'K', online: true, fetch: fakeFetch([]) });
    expect(r).toEqual({ kind: 'notFound', notes: [] });
  });

  it('the network fails: an error to retry', async () => {
    const r = await lookupFoodBarcode(await freshDb(), NOTHING, { key: 'K', online: true, fetch: fakeFetch([], { offline: true }) });
    expect(r).toMatchObject({ kind: 'error', offline: true });
  });
});

describe('mappers', () => {
  it('Open Food Facts (recorded): per serving, grams → mg', () => {
    const d = mapOffProduct(json(OFF, 'product-0049000028911.json'), '049000028911')!;
    expect(d.nutrients).toEqual({ energy_kcal: 0, fat: 0, sodium: 40.1, carbs: 0, added_sugars: 0, protein: 0, caffeine: 46 });
    expect(d).toMatchObject({ servingLabel: '1 can (354.9 mL)', servingMl: 354.9, servingGrams: null, barcode: '049000028911', notes: [] });
  });
  it('Open Food Facts (recorded): per 100 g scaled to a weighed serving, vitamins and minerals in food units', () => {
    const d = mapOffProduct(json(OFF, 'product-0038000138416.json'), '038000138416')!;
    expect(d).toMatchObject({ name: 'Original Potato Crisps', brand: 'Pringles', servingLabel: '1 portion', servingGrams: 28.3 });
    expect(d.nutrients).toMatchObject({ energy_kcal: 152, fat: 9.07, sodium: 152, carbs: 16.2, potassium: 110, iron: 0.1, vitamin_d: 0 });
  });
  it('Open Food Facts (recorded): a serving with no weight stays per 100 g, with a note', () => {
    const d = mapOffProduct(json(OFF, 'product-0016000160583.json'), '016000160583')!;
    expect(d).toMatchObject({ servingLabel: '100 g', servingGrams: 100, notes: ['Package serving: 2 Bars (no weight given, so this is per 100 g)'] });
    expect(d.nutrients.energy_kcal).toBe(476.2);
  });
  it('Open Food Facts: IU and ambiguous vitamins are left out with a note', () => {
    const d = mapOffProduct(
      {
        status: 1,
        product: {
          product_name: 'Fortified Milk',
          serving_quantity: 240,
          serving_quantity_unit: 'ml',
          serving_size: '1 cup (240 ml)',
          nutriments: { 'energy-kcal_serving': 120, 'vitamin-a_serving': 0.0001, 'vitamin-a_unit': 'IU', 'vitamin-d_serving': 0.0000025, 'vitamin-d_unit': 'µg', 'vitamin-k_serving': 0.00001, folates_serving: 0.00001 },
        },
      },
      null,
    )!;
    expect(d.nutrients).toEqual({ energy_kcal: 120, vitamin_d: 2.5 });
    expect(d.notes).toEqual(['Vitamin A given in IU: not converted', 'Vitamin K (K1 or K2 not given): not taken', 'Folate (DFE not given): not taken']);
  });
  it('Open Food Facts per 100 g only, scaled to the serving', () => {
    const d = mapOffProduct(
      { status: 1, product: { product_name: 'Oat Crackers', serving_size: '5 crackers (30 g)', serving_quantity: 30, nutriments: { 'energy-kcal_100g': 450, fat_100g: 20, fiber_100g: 10 } } },
      null,
    )!;
    expect(d).toMatchObject({ servingLabel: '5 crackers', servingGrams: 30, nutrients: { energy_kcal: 135, fat: 6, fiber: 3 } });
  });
  it('Open Food Facts with no serving: a 100 g serving', () => {
    const d = mapOffProduct({ status: 1, product: { product_name: 'Lentils', nutriments: { 'energy-kj_100g': 1464, proteins_100g: 24 } } }, null)!;
    expect(d).toMatchObject({ servingLabel: '100 g', servingGrams: 100, nutrients: { protein: 24, energy_kcal: 349.9 } });
  });
  it('Open Food Facts without a name or nutrition is no match', () => {
    expect(mapOffProduct({ status: 1, product: { product_name: 'Mystery', nutriments: {} } }, null)).toBeNull();
    expect(mapOffProduct(json(OFF, 'product-not-found.json'), null)).toBeNull();
  });
  it('USDA per serving: the household measure without the grams', () => {
    const d = draftFromUsda(mapUsdaFood(json(USDA, 'branded-granola-bar.json'))!, '016000160583');
    expect(d).toMatchObject({ servingLabel: '1 serving', servingGrams: 42, nutrients: { energy_kcal: 190, carbs: 29 } });
  });
  it('USDA gtinUpc is stored in canonical form', () => {
    expect(mapUsdaFood(json(USDA, 'branded-granola-bar.json'))!.barcode).toBe('016000160583');
  });
});

describe('database version 15', () => {
  it('indexes food barcodes and rewrites stored ones in canonical form', async () => {
    const name = `foodscan-v14-${n++}`;
    const old = new Dexie(name);
    for (const v of Object.keys(STORES).map(Number).filter((v) => v <= 14)) old.version(v).stores(STORES[v]);
    await old.open();
    await old.table('foods').bulkAdd([stored({ name: 'A', barcode: '0016000160583' }), stored({ name: 'B', barcode: null }), stored({ name: 'C', barcode: 'junk' })]);
    old.close();
    const db = new HealthDB(name);
    await db.open();
    const foods = await db.foods.orderBy('name').toArray();
    expect(foods.map((f) => f.barcode)).toEqual(['016000160583', null, null]);
    expect(await db.foods.where('barcode').equals('016000160583').count()).toBe(1);
  });
});

describe('D69: a meal with entries that day defaults to its latest time', () => {
  const log = (meal: FoodLog['meal'], date: string, at: string) => ({ meal, date, at }) as FoodLog;
  const logs = [log('dinner', '2026-12-19', '2026-12-19T18:40:00-07:00'), log('dinner', '2026-12-19', '2026-12-19T19:05:00-07:00'), log('lunch', '2026-12-19', '2026-12-19T12:00:00-07:00'), log('dinner', '2026-12-18', '2026-12-18T20:00:00-07:00')];
  it('takes the latest entry of that meal on that day', () => {
    expect(latestMealTime(logs, '2026-12-19', 'dinner')).toBe('19:05');
    expect(latestMealTime(logs, '2026-12-19', 'lunch')).toBe('12:00');
    expect(latestMealTime(logs, '2026-12-19', 'snack')).toBeNull();
    expect(latestMealTime(logs, '2026-12-20', 'dinner')).toBeNull();
  });
});
