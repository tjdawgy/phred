import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { HealthDB, STORES, type EatingWindowTarget, type Food, type FoodLog, type FoodTarget, type NutrientGoal } from '../db';
import { migrateFoodTargets } from '../food/nutrientGoals';
import {
  amountText,
  canDeleteFood,
  defaultPortion,
  entryValues,
  factorFor,
  foodDay,
  gramsFor,
  isInsideWindow,
  limitStatus,
  mealForTime,
  outsideWindow,
  overnightFast,
  portionText,
  recentAndFrequent,
  searchLibrary,
  snapshotFood,
  windowOn,
  windowStatus,
  durationText,
  windowRangeText,
  type GoalProgress,
} from '../food/food';
import { fmtNutrient, scaleNutrients, sumNutrients } from '../food/nutrients';
import { searchFoods } from '../food/search';
import { deleteFood, FoodInUseError, logEstimate, logFood, saveCustomFood, setFoodHidden, undoLogFood, updateLog } from '../food/store';
import {
  fetchUsdaFood,
  GRAMS_PER_OZ,
  mapNutrients,
  mapSearchHits,
  mapUsdaFood,
  searchUsda,
  testUsdaKey,
  tidyName,
  UsdaError,
  type FoodData,
} from '../food/usda';
import { INITIAL_GOALS, loadGoals, type Goals } from '../goals';

// Recorded USDA FoodData Central responses (no API key in them). Tests run in America/Denver.
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/usda/${name}`, import.meta.url), 'utf8'));
const CHICKEN = fixture('foundation-chicken-breast.json');
const APPLE = fixture('sr-legacy-apple.json');
const GRANOLA = fixture('branded-granola-bar.json');
const YOGURT = fixture('branded-greek-yogurt.json');
const KEY = 'TEST-KEY';

const close = (a: number | undefined, b: number, digits = 3) => expect(a).toBeCloseTo(b, digits);

describe('USDA mapper (recorded responses)', () => {
  it('Foundation: Atwater-specific energy when plain Energy is missing; RACC skipped; g and oz always', () => {
    const f = mapUsdaFood(CHICKEN)!;
    expect(f).toMatchObject({ name: 'Chicken, breast, boneless, skinless, raw', kind: 'usda', fdcId: 2646170, usdaDataType: 'Foundation', basis: 'per100g', brand: null, source: 'USDA' });
    close(f.nutrients.energy_kcal, 112.20227); // 2048, not 2047 (106.034)
    close(f.nutrients.protein, 22.525);
    expect(f.nutrients.carbs).toBe(0);
    close(f.nutrients.sodium, 65.75);
    close(f.nutrients.cholesterol, 72.73);
    expect(f.portions).toEqual([
      { label: 'g', grams: 1 },
      { label: 'oz', grams: GRAMS_PER_OZ },
    ]);
  });

  it('SR Legacy: foodPortions in USDA order, plus g and oz; vitamins in our units', () => {
    const f = mapUsdaFood(APPLE)!;
    expect(f.name).toBe('Apples, raw, with skin');
    expect(f.nutrients).toMatchObject({ energy_kcal: 52, protein: 0.26, carbs: 13.81, fiber: 2.4, sugars: 10.39, fat: 0.17, sodium: 1, vitamin_c: 4.6, potassium: 107, vitamin_a: 3, folate: 3, vitamin_d: 0, vitamin_k1: 2.2, choline: 3.4, caffeine: 0 });
    expect(f.nutrients.added_sugars).toBeUndefined(); // not reported = unknown, never 0
    expect(f.portions.map((p) => [p.label, p.grams])).toEqual([
      ['1 cup, quartered or chopped', 125],
      ['1 cup slices', 109],
      ['1 large (3-1/4" dia)', 223],
      ['1 medium (3" dia)', 182],
      ['1 small (2-3/4" dia)', 149],
      ['1 extra small (2-1/2" dia)', 101],
      ['1 NLEA serving', 242],
      ['g', 1],
      ['oz', GRAMS_PER_OZ],
    ]);
  });

  it('Branded: per serving from labelNutrients (servingSize in GRM), the rest scaled from per 100 g', () => {
    const f = mapUsdaFood(GRANOLA)!;
    expect(f).toMatchObject({ name: 'Crunchy Granola Bars', brand: 'Nature Valley', basis: 'perServing', servingGrams: 42, barcode: '016000160583' });
    expect(f.nutrients).toMatchObject({ energy_kcal: 190, fat: 7, sat_fat: 1, carbs: 29, fiber: 2.02, sugars: 11, added_sugars: 11, protein: 3, sodium: 140, iron: 1 });
    expect(f.portions[0]).toEqual({ label: '1 serving (42 g)', grams: 42, servings: 1 });
    expect(f.portions.slice(1).map((p) => p.label)).toEqual(['g', 'oz']);
    close(f.portions[1].servings, 1 / 42);
  });

  it('Branded: household serving text names the portion', () => {
    const f = mapUsdaFood(YOGURT)!;
    expect(f.brand).toBe('Chobani');
    expect(f.portions[0]).toEqual({ label: '1 container (150 g)', grams: 150, servings: 1 });
    expect(f.nutrients).toMatchObject({ energy_kcal: 120, protein: 13, carbs: 16, calcium: 150, cholesterol: 4.5 });
    expect(f.nutrients.vitamin_a).toBeUndefined(); // Vitamin A in IU can't be converted to RAE: left out
  });

  it('nutrient conversion rules: mass units convert, vitamin D IU ÷ 40, unknown ids and units left out', () => {
    expect(
      mapNutrients([
        { nutrientId: 1114, unitName: 'MG', value: 0.002 }, // vitamin D 2 µg
        { nutrientId: 1093, unitName: 'G', value: 0.4 }, // sodium 400 mg
        { nutrientId: 9999, unitName: 'G', value: 3 }, // unknown
        { nutrientId: 1106, unitName: 'IU', value: 500 }, // vitamin A in IU: not convertible
        { nutrientId: 1008, unitName: 'kJ', value: 418 }, // energy in kJ only: not used
      ]),
    ).toEqual({ vitamin_d: 2, sodium: 400 });
    expect(mapNutrients([{ nutrient: { id: 1110, unitName: 'IU' }, amount: 400 }])).toEqual({ vitamin_d: 10 });
    // Total folate stands in for DFE only when there's no added folic acid.
    expect(mapNutrients([{ nutrientId: 1177, unitName: 'UG', value: 50 }])).toEqual({ folate: 50 });
    expect(mapNutrients([{ nutrientId: 1177, unitName: 'UG', value: 50 }, { nutrientId: 1186, unitName: 'UG', value: 20 }])).toEqual({});
  });

  it('search results: whole foods per 100 g, branded per serving', () => {
    const whole = mapSearchHits(fixture('search-whole-apple.json'));
    expect(whole[0]).toEqual({ fdcId: 174988, name: 'Croissants, apple', brand: null, dataType: 'SR Legacy', detail: '254 kcal per 100 g' });
    const branded = mapSearchHits(fixture('search-branded-greek-yogurt.json'));
    expect(branded[0]).toMatchObject({ fdcId: 2035482, name: 'Greek Yogurt', brand: 'Ocean Spray', dataType: 'Branded' });
    expect(branded[0].detail).toMatch(/^\d+ kcal per serving \(30 g\)$/);
  });

  it('tidies ALL-CAPS names only', () => {
    expect(tidyName('CRUNCHY GRANOLA BARS')).toBe('Crunchy Granola Bars');
    expect(tidyName("TRADER JOE'S")).toBe("Trader Joe's");
    expect(tidyName('Broccoli, raw')).toBe('Broccoli, raw');
  });

  it('calls USDA with the key and data types; errors become plain messages', async () => {
    const urls: string[] = [];
    const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    const types: string[][] = [];
    const fetchFn = (url: string, init?: RequestInit) => {
      urls.push(url);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      if (body) types.push(body.dataType);
      if (url.includes('/food/')) return ok(APPLE);
      return ok(body?.dataType.includes('Branded') ? fixture('search-branded-greek-yogurt.json') : fixture('search-whole-apple.json'));
    };
    const r = await searchUsda('apple', KEY, { fetchFn });
    expect(r.whole[0].fdcId).toBe(174988);
    expect(r.branded[0].dataType).toBe('Branded');
    expect(urls).toHaveLength(3); // whole foods, Branded, Dishes
    expect(urls[0]).toContain('api_key=TEST-KEY');
    expect(types).toEqual([['Foundation', 'SR Legacy'], ['Survey (FNDDS)'], ['Branded']]);
    expect((await fetchUsdaFood(171688, KEY, fetchFn)).nutrients.energy_kcal).toBe(52);

    const status = (code: number) => () => Promise.resolve(new Response('{}', { status: code }));
    await expect(fetchUsdaFood(1, KEY, status(403))).rejects.toMatchObject({ kind: 'key' });
    await expect(fetchUsdaFood(1, KEY, status(429))).rejects.toMatchObject({ kind: 'limit' });
    await expect(fetchUsdaFood(1, KEY, () => Promise.reject(new TypeError('Load failed')))).rejects.toMatchObject({ kind: 'offline' });
    expect(await testUsdaKey(KEY, fetchFn)).toBeNull();
    expect(await testUsdaKey(KEY, status(403))).toMatch(/refused the API key/);
    expect(await testUsdaKey('  ', fetchFn)).toMatch(/Enter a key/);
  });
});

describe('scaling by portion, grams, oz and servings', () => {
  const apple = mapUsdaFood(APPLE)!;
  const granola = mapUsdaFood(GRANOLA)!;
  const portion = (f: FoodData, label: string) => f.portions.find((p) => p.label === label)!;

  it('per 100 g foods: household portions, grams and ounces', () => {
    const medium = entryValues(apple, portion(apple, '1 medium (3" dia)'), 1)!;
    expect(medium.grams).toBe(182);
    close(medium.factor, 1.82);
    close(medium.nutrients.energy_kcal, 94.64);
    close(medium.nutrients.carbs, 25.1342);
    const half = entryValues(apple, portion(apple, '1 cup slices'), 1.5)!;
    expect(half.grams).toBe(163.5);
    const g = entryValues(apple, portion(apple, 'g'), 200)!;
    close(g.nutrients.energy_kcal, 104);
    const oz = entryValues(apple, portion(apple, 'oz'), 4)!;
    expect(oz.grams).toBe(113.4);
    close(oz.nutrients.energy_kcal, (52 * 4 * GRAMS_PER_OZ) / 100);
  });

  it('per-serving foods: servings, and grams via the serving weight', () => {
    const two = entryValues(granola, portion(granola, '1 serving (42 g)'), 2)!;
    expect(two).toMatchObject({ amount: 2, portionLabel: '1 serving (42 g)', grams: 84, factor: 2 });
    expect(two.nutrients.energy_kcal).toBe(380);
    const g = entryValues(granola, portion(granola, 'g'), 21)!;
    close(g.factor, 0.5);
    close(g.nutrients.carbs, 14.5);
  });

  it('per-serving foods with no serving weight: grams can’t be worked out', () => {
    const food = { basis: 'perServing' as const, servingGrams: null };
    expect(factorFor(food, { label: '1 bar', grams: null, servings: 1 }, 2)).toBe(2);
    expect(factorFor(food, { label: 'g', grams: 1 }, 30)).toBeNull();
    expect(gramsFor(food, { label: '1 bar', grams: null, servings: 1 }, 2)).toBeNull();
    expect(factorFor(food, { label: '1 bar', grams: null, servings: 1 }, 0)).toBeNull();
  });

  it('default portion and portion text', () => {
    expect(defaultPortion(granola)).toEqual({ portion: granola.portions[0], amount: 1 });
    expect(defaultPortion(apple).portion.label).toBe('1 cup, quartered or chopped');
    expect(defaultPortion(mapUsdaFood(CHICKEN)!)).toEqual({ portion: { label: 'g', grams: 1 }, amount: 100 });
    expect(portionText({ label: '1 cup slices', grams: 109 })).toBe('1 cup slices (109 g)');
    expect(portionText({ label: '1 serving (42 g)', grams: 42, servings: 1 })).toBe('1 serving (42 g)');
    expect(portionText({ label: 'oz', grams: GRAMS_PER_OZ })).toBe('oz');
    expect(portionText({ label: '1 medium (3" dia)', grams: 182 })).toBe('1 medium (3" dia) (182 g)');
  });

  it('amount text', () => {
    expect(amountText(1.5, '1 medium (3" dia)')).toBe('1.5 medium (3" dia)');
    expect(amountText(2, '1 serving (42 g)')).toBe('2 serving (42 g)');
    expect(amountText(150, 'g')).toBe('150 g');
    expect(amountText(2, '0.5 cup')).toBe('2 × 0.5 cup');
    expect(amountText(1 / 3, 'serving')).toBe('0.33 serving');
  });

  it('sums and display', () => {
    expect(sumNutrients([{ carbs: 10, fiber: 2 }, { carbs: 5.5 }])).toEqual({ carbs: 15.5, fiber: 2 });
    expect(scaleNutrients({ carbs: 10 }, 0.5)).toEqual({ carbs: 5 });
    expect(fmtNutrient(1420.4, 'kcal')).toBe('1,420');
    expect(fmtNutrient(8.25, 'g')).toBe('8.3');
    expect(fmtNutrient(88.4, 'g')).toBe('88');
  });
});

describe('meal default by time (D50)', () => {
  it('before 11 Breakfast, before 3 PM Lunch, before 9 PM Dinner, else Snack', () => {
    expect(mealForTime('00:30')).toBe('breakfast');
    expect(mealForTime('10:59')).toBe('breakfast');
    expect(mealForTime('11:00')).toBe('lunch');
    expect(mealForTime('14:59')).toBe('lunch');
    expect(mealForTime('15:00')).toBe('dinner');
    expect(mealForTime('20:59')).toBe('dinner');
    expect(mealForTime('21:00')).toBe('snack');
    expect(mealForTime('23:45')).toBe('snack');
  });
});

// ---- totals and targets
let seq = 0;
const log = (date: string, hhmm: string, meal: FoodLog['meal'], carbs: number, extra: Partial<FoodLog> = {}): FoodLog => ({
  id: ++seq,
  date,
  at: `${date}T${hhmm}:00-07:00`,
  meal,
  foodId: 1,
  foodName: 'x',
  kind: 'usda',
  amount: 1,
  portionLabel: 'serving',
  grams: null,
  factor: 1,
  nutrients: { carbs, fiber: 5, energy_kcal: 100 },
  source: 'manual',
  createdAt: '',
  updatedAt: '',
  ...extra,
});

/** A food target version as nutrient goal rows (how migrateToV12 moves it). */
let nextId = 1;
const foodGoal = (startDate: string, v: Partial<FoodTarget> = {}): NutrientGoal[] =>
  migrateFoodTargets([{ ...INITIAL_GOALS.food, startDate, ...v }]).map((g) => ({ ...g, id: nextId++, source: 'manual' as const, createdAt: '' }));
const windowGoal = (startDate: string, v: Partial<EatingWindowTarget> = {}): EatingWindowTarget => ({ ...INITIAL_GOALS.eatingWindow, startDate, ...v });
const goals = (food: NutrientGoal[][], eatingWindow: EatingWindowTarget[] = []): Goals => ({ water: [], caffeine: [], sleep: [], weight: [], eatingWindow, nutrients: food.flat() });
const statusOf = (list: GoalProgress[], key: string) => list.find((p) => p.goal.key === key)?.status;
const goalMax = (list: GoalProgress[], key: string) => list.find((p) => p.goal.key === key)?.goal.max;

describe('meal and day totals vs the food targets (D51)', () => {
  it('first-run targets: carbs ≤ 50 g per meal, ≤ 150 g per day, fiber 35 g', () => {
    expect(INITIAL_GOALS.food).toMatchObject({ mealCarbsG: 50, dayCarbsG: 150, fiberG: 35 });
    expect(INITIAL_GOALS.eatingWindow).toMatchObject({ enabled: false, start: '10:30', end: '18:30' });
  });

  it('meal carbs over the limit are amber; exactly at the limit is fine', () => {
    const logs = [log('2026-12-16', '08:00', 'breakfast', 30), log('2026-12-16', '09:00', 'breakfast', 20), log('2026-12-16', '12:30', 'lunch', 51), log('2026-12-15', '12:30', 'lunch', 99)];
    const d = foodDay('2026-12-16', logs, goals([foodGoal('2026-12-15')]));
    expect([d.meals.breakfast.totals.carbs, statusOf(d.meals.breakfast.goals, 'carbs')]).toEqual([50, 'ok']);
    expect([d.meals.lunch.totals.carbs, statusOf(d.meals.lunch.goals, 'carbs')]).toEqual([51, 'over']);
    expect(d.meals.dinner.logs).toEqual([]);
    expect(d.meals.dinner.goals[0]).toMatchObject({ value: null, status: 'ok' });
    expect(d.totals.carbs).toBe(101);
    expect(d.totals.fiber).toBe(15);
    expect(d.totals.energy_kcal).toBe(300);
    expect(statusOf(d.dayGoals, 'carbs')).toBe('ok');
    expect(statusOf(d.dayGoals, 'fiber')).toBe('under'); // 15 of 35 g: neutral, never amber
    expect(limitStatus(150, 150)).toBe('ok');
    expect(limitStatus(150.1, 150)).toBe('over');
  });

  it('each day uses the targets in effect that day', () => {
    const g = goals([foodGoal('2026-12-15'), foodGoal('2026-12-20', { mealCarbsG: 40, dayCarbsG: 120 })]);
    const logs = [log('2026-12-19', '12:00', 'lunch', 45), log('2026-12-19', '18:00', 'dinner', 80), log('2026-12-20', '12:00', 'lunch', 45), log('2026-12-20', '18:00', 'dinner', 80)];
    const before = foodDay('2026-12-19', logs, g);
    const after = foodDay('2026-12-20', logs, g);
    expect([statusOf(before.meals.lunch.goals, 'carbs'), statusOf(before.dayGoals, 'carbs'), goalMax(before.dayGoals, 'carbs')]).toEqual(['ok', 'ok', 150]);
    expect([statusOf(after.meals.lunch.goals, 'carbs'), statusOf(after.dayGoals, 'carbs'), goalMax(after.dayGoals, 'carbs')]).toEqual(['over', 'over', 120]);
  });
});

describe('eating window (D52)', () => {
  const w = { start: '10:30', end: '18:30' };

  it('inside = from opening up to (not including) closing', () => {
    expect(isInsideWindow(w, '2026-12-16T10:29:00-07:00')).toBe(false);
    expect(isInsideWindow(w, '2026-12-16T10:30:00-07:00')).toBe(true);
    expect(isInsideWindow(w, '2026-12-16T18:29:00-07:00')).toBe(true);
    expect(isInsideWindow(w, '2026-12-16T18:30:00-07:00')).toBe(false);
  });

  it('open / closed / time left', () => {
    expect(windowStatus(w, new Date(2026, 11, 16, 9, 45))).toEqual({ state: 'before', minutes: 45 });
    expect(windowStatus(w, new Date(2026, 11, 16, 15, 18))).toEqual({ state: 'open', minutes: 192 });
    expect(windowStatus(w, new Date(2026, 11, 16, 18, 30))).toEqual({ state: 'closed' });
    expect(durationText(192)).toBe('3h 12m');
    expect(durationText(45)).toBe('45m');
    expect(durationText(905)).toBe('15h 05m');
    expect(windowRangeText(w)).toBe('10:30–6:30');
  });

  it('turned on and off on dates; entries flagged only while it is on', () => {
    const g = goals([], [windowGoal('2026-12-15'), windowGoal('2026-12-17', { enabled: true }), windowGoal('2026-12-20', { enabled: false })]);
    expect(windowOn(g, '2026-12-16')).toBeNull();
    expect(windowOn(g, '2026-12-17')).toMatchObject({ start: '10:30', end: '18:30' });
    expect(windowOn(g, '2026-12-20')).toBeNull();
    expect(outsideWindow(g, log('2026-12-16', '07:00', 'breakfast', 1))).toBe(false); // off that day
    expect(outsideWindow(g, log('2026-12-17', '07:00', 'breakfast', 1))).toBe(true);
    expect(outsideWindow(g, log('2026-12-17', '12:00', 'lunch', 1))).toBe(false);
    expect(outsideWindow(g, log('2026-12-17', '21:30', 'snack', 1))).toBe(true);
    expect(outsideWindow(g, log('2026-12-20', '21:30', 'snack', 1))).toBe(false);
    expect(outsideWindow(goals([], []), log('2026-12-17', '21:30', 'snack', 1))).toBe(false); // default: off
  });

  it('overnight fast across midnight: last entry yesterday → first entry today', () => {
    const logs = [log('2026-12-15', '12:00', 'lunch', 1), log('2026-12-15', '19:40', 'dinner', 1), log('2026-12-16', '10:45', 'breakfast', 1), log('2026-12-16', '13:00', 'lunch', 1)];
    expect(overnightFast(logs, '2026-12-16', new Date(2026, 11, 16, 14))).toEqual({ minutes: 905, ongoing: false });
    // Nothing today yet: the fast so far.
    expect(overnightFast(logs.slice(0, 2), '2026-12-16', new Date(2026, 11, 16, 8, 40))).toEqual({ minutes: 780, ongoing: true });
    // Nothing logged the day before: no "last night".
    expect(overnightFast([log('2026-12-14', '19:00', 'dinner', 1), log('2026-12-16', '09:00', 'breakfast', 1)], '2026-12-16', new Date(2026, 11, 16, 10))).toBeNull();
    expect(overnightFast([], '2026-12-16', new Date())).toBeNull();
  });
});

describe('library', () => {
  const food = (id: number, name: string, extra: Partial<Food> = {}): Food => ({
    id,
    name,
    brand: null,
    kind: 'usda',
    fdcId: id,
    usdaDataType: 'SR Legacy',
    basis: 'per100g',
    servingGrams: null,
    nutrients: {},
    portions: [],
    barcode: null,
    hidden: false,
    lastUsedAt: '',
    useCount: 0,
    source: 'USDA',
    createdAt: '2026-12-01T00:00:00-07:00',
    updatedAt: '',
    ...extra,
  });
  const foods = [
    food(1, 'Apples, raw', { useCount: 5, lastUsedAt: '2026-12-10T08:00:00-07:00' }),
    food(2, 'Greek Yogurt', { brand: 'Chobani', useCount: 2, lastUsedAt: '2026-12-15T08:00:00-07:00' }),
    food(3, 'Apple pie', { hidden: true, useCount: 9, lastUsedAt: '2026-12-16T08:00:00-07:00' }),
    food(4, 'Protein bar', { kind: 'custom', createdAt: '2026-12-16T09:00:00-07:00' }),
  ];

  it('search: every word in name or brand, hidden foods left out', () => {
    expect(searchLibrary(foods, 'apple').map((f) => f.id)).toEqual([1]);
    expect(searchLibrary(foods, 'yogurt chobani').map((f) => f.id)).toEqual([2]);
    expect(searchLibrary(foods, '  ')).toEqual([]);
  });

  it('recent (newly created foods count) and most used', () => {
    const r = recentAndFrequent(foods, 2);
    expect(r.recent.map((f) => f.id)).toEqual([4, 2]);
    expect(r.frequent.map((f) => f.id)).toEqual([1]);
  });

  it('a food can be deleted only when no log uses it', () => {
    expect(canDeleteFood(1, [{ foodId: 1 }])).toBe(false);
    expect(canDeleteFood(2, [{ foodId: 1 }, { foodId: null }])).toBe(true);
  });
});

describe('search falls back to the library', () => {
  const lib = [{ id: 1, name: 'Apples, raw', brand: null, hidden: false, useCount: 1, lastUsedAt: '', createdAt: '', fdcId: 171688 } as Food];
  const usda = async () => ({
    whole: [
      { fdcId: 171688, name: 'Apples, raw', brand: null, dataType: 'SR Legacy', detail: '' },
      { fdcId: 2, name: 'Apple juice', brand: null, dataType: 'SR Legacy', detail: '' },
    ],
    dishes: [],
    branded: [],
    failed: [],
  });

  it('no key: library only, with a note', async () => {
    let called = false;
    const r = await searchFoods('apple', lib, { key: '', online: true, usda: async () => ((called = true), usda()) });
    expect(called).toBe(false);
    expect(r).toMatchObject({ note: 'no-key', whole: [], branded: [] });
    expect(r.library.map((f) => f.id)).toEqual([1]);
    expect(r.message).toMatch(/USDA API key in Settings/);
  });

  it('offline: library only, USDA not called', async () => {
    let called = false;
    const r = await searchFoods('apple', lib, { key: KEY, online: false, usda: async () => ((called = true), usda()) });
    expect(called).toBe(false);
    expect(r.note).toBe('offline');
    expect(r.library).toHaveLength(1);
  });

  it('a failed USDA call still shows the library', async () => {
    const r = await searchFoods('apple', lib, { key: KEY, online: true, usda: () => Promise.reject(new UsdaError("Can't reach USDA (offline?).", 'offline')) });
    expect(r).toMatchObject({ note: 'offline', whole: [] });
    const r2 = await searchFoods('apple', lib, { key: KEY, online: true, usda: () => Promise.reject(new UsdaError('USDA refused the API key. Check it in Settings.', 'key')) });
    expect(r2.note).toBe('error');
    expect(r2.library).toHaveLength(1);
  });

  it('online with a key: library first, USDA foods already in the library shown once', async () => {
    const r = await searchFoods('apple', lib, { key: KEY, online: true, usda });
    expect(r.note).toBeNull();
    expect(r.library.map((f) => f.id)).toEqual([1]);
    expect(r.whole.map((h) => h.fdcId)).toEqual([2]);
  });
});

describe('logging and the library (Dexie)', () => {
  const at = '2026-12-16T12:30:00-07:00';
  const newDb = () => new HealthDB(`food-${Math.random()}`);

  it('saving an entry adds the food to the library once (matched by fdcId)', async () => {
    const db = newDb();
    const apple = mapUsdaFood(APPLE)!;
    const medium = apple.portions[3];
    const r1 = await logFood(db, { food: apple, portion: medium, amount: 1, meal: 'lunch', at });
    const r2 = await logFood(db, { food: mapUsdaFood(APPLE)!, portion: medium, amount: 2, meal: 'snack', at: '2026-12-16T15:00:00-07:00' });
    expect(r1.createdFood).toBe(true);
    expect(r2).toMatchObject({ createdFood: false, foodId: r1.foodId });
    expect(await db.foods.count()).toBe(1);
    expect(await db.foods.get(r1.foodId)).toMatchObject({ useCount: 2, lastUsedAt: '2026-12-16T15:00:00-07:00', source: 'USDA' });
    const logs = await db.foodLogs.toArray();
    expect(logs[0]).toMatchObject({ date: '2026-12-16', meal: 'lunch', foodName: 'Apples, raw, with skin', amount: 1, portionLabel: '1 medium (3" dia)', grams: 182, source: 'manual' });
    close(logs[0].nutrients.energy_kcal, 94.64);
    // Undo of the first save after a second use keeps the food.
    await undoLogFood(db, r2);
    expect(await db.foods.count()).toBe(1);
    await undoLogFood(db, r1);
    expect(await db.foods.count()).toBe(0);
  });

  it('editing a library food never changes past entries; editing an entry uses its own snapshot', async () => {
    const db = newDb();
    const data: FoodData = {
      name: 'Protein bar',
      brand: null,
      kind: 'custom',
      fdcId: null,
      usdaDataType: null,
      basis: 'perServing',
      servingGrams: 50,
      nutrients: { energy_kcal: 200, carbs: 20, protein: 20 },
      portions: [{ label: '1 bar', grams: 50, servings: 1 }, { label: 'g', grams: 1, servings: 1 / 50 }],
      barcode: null,
      source: 'manual',
    };
    const id = await saveCustomFood(db, null, data);
    const food = (await db.foods.get(id))!;
    const r = await logFood(db, { food, portion: food.portions[0], amount: 1, meal: 'snack', at });
    await saveCustomFood(db, id, { ...data, nutrients: { energy_kcal: 999, carbs: 99, protein: 1 } });
    const entry = (await db.foodLogs.get(r.logId))!;
    expect(entry.nutrients).toEqual({ energy_kcal: 200, carbs: 20, protein: 20 });

    // Change the entry to 1.5 bars: scaled from the entry's own numbers.
    const base = snapshotFood(entry, await db.foods.get(id));
    const v = entryValues(base, base.portions[0], 1.5)!;
    await updateLog(db, entry.id!, { ...v, meal: 'lunch' });
    expect((await db.foodLogs.get(r.logId))!).toMatchObject({ amount: 1.5, meal: 'lunch', nutrients: { energy_kcal: 300, carbs: 30, protein: 30 } });

    // The food is gone: the entry can still be edited in its own portion.
    const orphan = snapshotFood({ ...entry, portionLabel: '1 bar' }, null);
    expect(entryValues(orphan, orphan.portions[0], 2)!.nutrients).toEqual({ energy_kcal: 400, carbs: 40, protein: 40 });
  });

  it('delete rules: a used food can only be hidden; an unused one can be deleted', async () => {
    const db = newDb();
    const r = await logFood(db, { food: mapUsdaFood(GRANOLA)!, portion: mapUsdaFood(GRANOLA)!.portions[0], amount: 1, meal: 'snack', at });
    await expect(deleteFood(db, r.foodId)).rejects.toBeInstanceOf(FoodInUseError);
    await setFoodHidden(db, r.foodId, true);
    expect((await db.foods.get(r.foodId))!.hidden).toBe(true);
    const unused = await saveCustomFood(db, null, { ...mapUsdaFood(APPLE)!, kind: 'custom', fdcId: null, source: 'manual' });
    const row = await deleteFood(db, unused);
    expect(row?.name).toBe('Apples, raw, with skin');
    expect(await db.foods.get(unused)).toBeUndefined();
  });

  it('quick estimate: logged as an estimate; saved to the library only if asked', async () => {
    const db = newDb();
    const one = await logEstimate(db, { name: 'Burrito bowl', nutrients: { energy_kcal: 850, carbs: 90 }, meal: 'dinner', at, saveToLibrary: false });
    expect(one.foodId).toBeNull();
    expect(await db.foods.count()).toBe(0);
    expect(await db.foodLogs.get(one.logId)).toMatchObject({ kind: 'estimate', foodId: null, foodName: 'Burrito bowl', amount: 1, nutrients: { energy_kcal: 850, carbs: 90 } });
    const two = await logEstimate(db, { name: 'Pad thai', nutrients: { energy_kcal: 700 }, meal: 'dinner', at, saveToLibrary: true });
    expect(await db.foods.get(two.foodId!)).toMatchObject({ kind: 'estimate', name: 'Pad thai', basis: 'perServing', useCount: 1 });
  });
});

describe('database version 10', () => {
  it('an existing (version 9) database gets empty food tables, the food goals (as nutrient goals since v12) and the eating window', async () => {
    const name = `v9-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 9; v++) old.version(v).stores(STORES[v]);
    await old.open();
    await old.table('targets').add({ ...INITIAL_GOALS.caffeine, startDate: '2026-12-15' });
    old.close();
    const db = new HealthDB(name);
    await db.open();
    expect(await db.foods.count()).toBe(0);
    expect(await db.foodLogs.count()).toBe(0);
    const goals = await loadGoals(db);
    expect(goals.nutrients).toHaveLength(3);
    expect(goals.nutrients.every((g) => g.startDate === '2026-12-15')).toBe(true);
    expect(goals.eatingWindow[0]).toMatchObject({ enabled: false, start: '10:30', end: '18:30' });
    expect(goals.caffeine).toHaveLength(1);
  });
});
