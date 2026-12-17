// D58–D61: flexible nutrient goals, the full nutrient panel with supplements
// counted, unit normalization, %DV, upper limits + provider-approved marks,
// display names, the label parser's macro lines, backups.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { HealthDB, STORES, type Food, type FoodLog, type Ingredient, type NutrientGoal, type SupplementItem, type SupplementLog } from '../db';
import { backupToJson, createBackup, migrateBackup, parseBackup, restoreRows, type BackupFile } from '../backup/backup';
import { foodLibraryCsv, foodLogCsv, goalsCsv } from '../backup/csv';
import { foodDay, foodLabel, logLabel, searchLibrary } from '../food/food';
import {
  barMax,
  endNutrientGoal,
  goalError,
  goalsOn,
  goalStatus,
  goalText,
  goalValueText,
  listedGoals,
  migrateFoodTargets,
  saveNutrientGoal,
  undoGoalChange,
  versionOn,
} from '../food/nutrientGoals';
import { DAILY_VALUES, dayNutrition, doseNutrients, percentDv, rowsBySection, sectionOf, supplementLine, supplementTotals, toFoodUnit, UPPER_LIMITS, upperLimitCheck } from '../food/panel';
import { approveUpperLimit, getIncludeSupplements, logEstimate, logFood, removeApproval, renameEntry, setFoodDisplayName, setIncludeSupplements } from '../food/store';
import { INITIAL_GOALS, loadGoals, type Goals } from '../goals';
import { changesBetweenDraws } from '../labs/labs';
import { parseLabel } from '../labels/parseLabel';
import { ingredientText, matchNutrient, nutrientByKey, UNITS } from '../supplements/ingredients';

// ---------------------------------------------------------------- helpers
let id = 1;
const goal = (v: Partial<NutrientGoal> & Pick<NutrientGoal, 'goalId' | 'key'>): NutrientGoal => ({
  id: id++,
  startDate: '2026-12-15',
  period: 'day',
  type: 'max',
  min: null,
  max: null,
  ended: false,
  source: 'manual',
  createdAt: '',
  ...v,
});
const goalsWith = (nutrients: NutrientGoal[]): Goals => ({ water: [], caffeine: [], sleep: [], weight: [], eatingWindow: [], nutrients });

const foodLog = (date: string, hhmm: string, meal: FoodLog['meal'], nutrients: FoodLog['nutrients'], extra: Partial<FoodLog> = {}): FoodLog => ({
  id: id++,
  date,
  at: `${date}T${hhmm}:00-07:00`,
  meal,
  foodId: null,
  foodName: 'x',
  kind: 'estimate',
  amount: 1,
  portionLabel: 'serving',
  grams: null,
  factor: 1,
  nutrients,
  source: 'manual',
  createdAt: '',
  updatedAt: '',
  ...extra,
});

const ing = (key: string | null, name: string, amount: number, unit: Ingredient['unit']): Ingredient => ({ id: `i${id++}`, key, name, amount, unit });
const item = (itemId: number, ingredients: Ingredient[]): Pick<SupplementItem, 'id' | 'ingredients'> => ({ id: itemId, ingredients });
const taken = (date: string, itemId: number, amount: number, status: SupplementLog['status'] = 'taken') => ({ date, itemId, status, amount });

// ---------------------------------------------------------------- D58 goals
describe('nutrient goals (D58): model', () => {
  it('max: over only above it (exactly at is fine); min: met at/over, otherwise "under" (never amber); range: under / met / over', () => {
    const max = { type: 'max' as const, min: null, max: 50 };
    const min = { type: 'min' as const, min: 35, max: null };
    const range = { type: 'range' as const, min: 60, max: 100 };
    expect([goalStatus(max, 49), goalStatus(max, 50), goalStatus(max, 50.1)]).toEqual(['ok', 'ok', 'over']);
    expect([goalStatus(min, 0), goalStatus(min, 34.9), goalStatus(min, 35), goalStatus(min, 500)]).toEqual(['under', 'under', 'met', 'met']);
    expect([goalStatus(range, 59), goalStatus(range, 60), goalStatus(range, 100), goalStatus(range, 101)]).toEqual(['under', 'met', 'met', 'over']);
    expect([barMax(max), barMax(min), barMax(range)]).toEqual([50, 35, 100]);
  });

  it('words: "Carbs ≤ 50 g per meal", "Fiber ≥ 35 g per day", ranges, other units', () => {
    expect(goalText({ key: 'carbs', type: 'max', min: null, max: 50, period: 'meal' })).toBe('Carbs ≤ 50 g per meal');
    expect(goalText({ key: 'fiber', type: 'min', min: 35, max: null, period: 'day' })).toBe('Fiber ≥ 35 g per day');
    expect(goalText({ key: 'protein', type: 'range', min: 100, max: 140, period: 'day' })).toBe('Protein 100–140 g per day');
    expect(goalValueText({ key: 'sodium', type: 'max', min: null, max: 2300 })).toBe('≤ 2,300 mg');
    expect(goalValueText({ key: 'energy_kcal', type: 'range', min: 1800, max: 2200 })).toBe('1,800–2,200 kcal');
  });

  it('form checks: nutrient, start date, values for the type, low not above high', () => {
    const base = { key: 'carbs', type: 'max' as const, min: null, max: 50, startDate: '2026-12-17' };
    expect(goalError(base)).toBeNull();
    expect(goalError({ ...base, key: 'nope' })).toBe('Pick a nutrient.');
    expect(goalError({ ...base, max: null })).toBe('Enter the most.');
    expect(goalError({ ...base, type: 'min', min: null })).toBe('Enter the least.');
    expect(goalError({ ...base, type: 'range', min: 60, max: 50 })).toBe('The least must not be above the most.');
    expect(goalError({ ...base, type: 'range', min: 50, max: 50 })).toBeNull();
    expect(goalError({ ...base, max: 0 })).toBeNull(); // e.g. no added sugars
  });

  it('versioning: the version in effect on a date; nothing before the first; ended = gone from that date', () => {
    const vs = [
      goal({ goalId: 'a', key: 'carbs', startDate: '2026-12-15', max: 150 }),
      goal({ goalId: 'a', key: 'carbs', startDate: '2026-12-20', max: 120 }),
      goal({ goalId: 'a', key: 'carbs', startDate: '2026-12-25', max: 120, ended: true }),
    ];
    expect(versionOn(vs, '2026-12-14')).toBeNull();
    expect(versionOn(vs, '2026-12-15')?.max).toBe(150);
    expect(versionOn(vs, '2026-12-19')?.max).toBe(150);
    expect(versionOn(vs, '2026-12-20')?.max).toBe(120);
    expect(versionOn(vs, '2026-12-24')?.max).toBe(120);
    expect(versionOn(vs, '2026-12-25')).toBeNull();
  });

  it('per meal vs per day: meal goals count each meal, day goals the whole day', () => {
    const g = goalsWith([
      goal({ goalId: 'm', key: 'carbs', period: 'meal', max: 50 }),
      goal({ goalId: 'd', key: 'carbs', period: 'day', max: 150 }),
      goal({ goalId: 'p', key: 'protein', period: 'day', type: 'min', min: 120 }),
      goal({ goalId: 's', key: 'sodium', period: 'meal', type: 'range', min: 200, max: 800 }),
    ]);
    expect(goalsOn(g.nutrients, '2026-12-16', 'meal').map((x) => x.goalId)).toEqual(['m', 's']);
    expect(goalsOn(g.nutrients, '2026-12-16', 'day').map((x) => x.goalId)).toEqual(['d', 'p']);
    const logs = [foodLog('2026-12-16', '08:00', 'breakfast', { carbs: 60, protein: 30, sodium: 900 }), foodLog('2026-12-16', '12:00', 'lunch', { carbs: 40, protein: 95, sodium: 400 })];
    const d = foodDay('2026-12-16', logs, g);
    expect(d.meals.breakfast.goals.map((p) => [p.goal.key, p.status])).toEqual([
      ['carbs', 'over'],
      ['sodium', 'over'],
    ]);
    expect(d.meals.lunch.goals.map((p) => [p.goal.key, p.status])).toEqual([
      ['carbs', 'ok'],
      ['sodium', 'met'],
    ]);
    expect(d.dayGoals.map((p) => [p.goal.key, p.value, p.status])).toEqual([
      ['carbs', 100, 'ok'],
      ['protein', 125, 'met'],
    ]);
    // Day goals can count supplements too (passed in as the day's totals).
    expect(foodDay('2026-12-16', logs, g, { carbs: 160, protein: 1 }).dayGoals.map((p) => p.status)).toEqual(['over', 'under']);
  });

  it('a goal for a nutrient nobody logged: value null (shown "—"), a max is fine, a min is under', () => {
    const g = goalsWith([goal({ goalId: 'k', key: 'potassium', max: 4700 }), goal({ goalId: 'f', key: 'fiber', type: 'min', min: 30 })]);
    const d = foodDay('2026-12-16', [foodLog('2026-12-16', '08:00', 'breakfast', { energy_kcal: 100 })], g);
    expect(d.dayGoals.map((p) => [p.value, p.status])).toEqual([
      [null, 'ok'],
      [null, 'under'],
    ]);
  });

  it('migration: food target versions → three goals with the same dates; an unchanged value stays one version', () => {
    const out = migrateFoodTargets([
      { ...INITIAL_GOALS.food, id: 1, startDate: '2026-12-15' },
      { ...INITIAL_GOALS.food, id: 2, startDate: '2026-12-20', dayCarbsG: 120 },
    ]);
    expect(out.map((v) => [v.goalId, v.key, v.period, v.type, v.min, v.max, v.startDate])).toEqual([
      ['carbs-meal', 'carbs', 'meal', 'max', null, 50, '2026-12-15'],
      ['carbs-day', 'carbs', 'day', 'max', null, 150, '2026-12-15'],
      ['fiber-day', 'fiber', 'day', 'min', 35, null, '2026-12-15'],
      ['carbs-day', 'carbs', 'day', 'max', null, 120, '2026-12-20'],
    ]);
  });
});

describe('nutrient goals (D58): stored', () => {
  it('a fresh install gets the three starting goals; deleting every goal does not bring them back', async () => {
    const db = new HealthDB(`ng1-${Math.random()}`);
    const g = await loadGoals(db);
    expect(g.nutrients.map((x) => goalText(x))).toEqual(['Carbs ≤ 50 g per meal', 'Carbs ≤ 150 g per day', 'Fiber ≥ 35 g per day']);
    for (const x of g.nutrients) await endNutrientGoal(db, x.goalId, '2026-12-15');
    const after = await loadGoals(db);
    expect(goalsOn(after.nutrients, '2026-12-17')).toEqual([]);
    expect(listedGoals(after.nutrients, '2026-12-17')).toEqual([]);
    expect(after.nutrients).toHaveLength(3); // ended rows stay, so the starting goals aren't re-added
  });

  it('add, edit (new version from a date; past days keep the old one), delete from a date, undo', async () => {
    const db = new HealthDB(`ng2-${Math.random()}`);
    await loadGoals(db);
    const added = await saveNutrientGoal(db, { goalId: null, key: 'protein', period: 'day', type: 'min', min: 120, max: 999, startDate: '2026-12-17' });
    let all = await db.nutrientGoals.toArray();
    const row = all.find((x) => x.goalId === added.goalId)!;
    expect(row).toMatchObject({ key: 'protein', type: 'min', min: 120, max: null, ended: false }); // unused bound stored as null
    expect(versionOn(all.filter((x) => x.goalId === added.goalId), '2026-12-16')).toBeNull(); // didn't exist yesterday

    // Edit from Dec 20: before keeps 120.
    await saveNutrientGoal(db, { goalId: added.goalId, key: 'protein', period: 'day', type: 'range', min: 110, max: 150, startDate: '2026-12-20' });
    // A second save on the same date replaces that version.
    const second = await saveNutrientGoal(db, { goalId: added.goalId, key: 'protein', period: 'day', type: 'range', min: 115, max: 150, startDate: '2026-12-20' });
    all = await db.nutrientGoals.where('goalId').equals(added.goalId).toArray();
    expect(all).toHaveLength(2);
    expect(versionOn(all, '2026-12-19')?.min).toBe(120);
    expect(versionOn(all, '2026-12-20')).toMatchObject({ type: 'range', min: 115, max: 150 });
    await undoGoalChange(db, second);
    all = await db.nutrientGoals.where('goalId').equals(added.goalId).toArray();
    expect(versionOn(all, '2026-12-20')?.min).toBe(110);

    // Delete from Dec 25: days before keep it; a later version is dropped.
    const del = await endNutrientGoal(db, added.goalId, '2026-12-25');
    all = await db.nutrientGoals.where('goalId').equals(added.goalId).toArray();
    expect(versionOn(all, '2026-12-24')?.min).toBe(110);
    expect(versionOn(all, '2026-12-25')).toBeNull();
    expect(versionOn(all, '2027-02-01')).toBeNull();
    await undoGoalChange(db, del);
    all = await db.nutrientGoals.where('goalId').equals(added.goalId).toArray();
    expect(versionOn(all, '2027-02-01')?.min).toBe(110);

    // Deleting from an earlier date also removes the later versions.
    await endNutrientGoal(db, added.goalId, '2026-12-18');
    all = await db.nutrientGoals.where('goalId').equals(added.goalId).toArray();
    expect(versionOn(all, '2026-12-17')?.min).toBe(120);
    expect(versionOn(all, '2026-12-20')).toBeNull();
  });

  it('an existing (version 11) database: the food targets become nutrient goals, the old rows go', async () => {
    const name = `v11-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 11; v++) old.version(v).stores(STORES[v]);
    await old.open();
    await old.table('targets').bulkAdd([
      { ...INITIAL_GOALS.food, startDate: '2026-12-15' },
      { ...INITIAL_GOALS.food, startDate: '2026-12-18', mealCarbsG: 40, fiberG: 30 },
      { ...INITIAL_GOALS.caffeine, startDate: '2026-12-15' },
    ]);
    old.close();
    const db = new HealthDB(name);
    await db.open();
    expect(db.verno).toBe(14);
    expect(await db.targets.where('kind').equals('food').count()).toBe(0);
    expect(await db.targets.where('kind').equals('caffeine').count()).toBe(1);
    const g = await loadGoals(db);
    expect(goalsOn(g.nutrients, '2026-12-17').map(goalText)).toEqual(['Carbs ≤ 50 g per meal', 'Carbs ≤ 150 g per day', 'Fiber ≥ 35 g per day']);
    expect(goalsOn(g.nutrients, '2026-12-18').map(goalText)).toEqual(['Carbs ≤ 40 g per meal', 'Carbs ≤ 150 g per day', 'Fiber ≥ 30 g per day']);
    expect(g.nutrients).toHaveLength(5);
  });

  it('goals.csv lists every food goal version in words (deleted ones marked)', () => {
    const text = goalsCsv(
      [{ ...INITIAL_GOALS.caffeine, startDate: '2026-12-15' }],
      [goal({ goalId: 'a', key: 'carbs', period: 'meal', max: 50 }), goal({ goalId: 'a', key: 'carbs', period: 'meal', max: 50, startDate: '2026-12-20', ended: true })],
    );
    expect(text).toContain('Caffeine,190 mg a day; late at or after 14:00,2026-12-15');
    expect(text).toContain('Food goal,Carbs ≤ 50 g per meal,2026-12-15');
    expect(text).toContain('Food goal,Carbs ≤ 50 g per meal (deleted),2026-12-20');
  });

  it('labs "Changed between draws" lists food goal changes (not the starting goals)', () => {
    const panels = [
      { id: 1, date: '2026-12-01', lab: 'L', orderedBy: '', fasting: null, notes: '', source: 'import' as const, createdAt: '', updatedAt: '' },
      { id: 2, date: '2027-06-01', lab: 'L', orderedBy: '', fasting: null, notes: '', source: 'import' as const, createdAt: '', updatedAt: '' },
    ];
    const ng = [
      goal({ goalId: 'carbs-day', key: 'carbs', max: 150, startDate: '2026-12-15' }),
      goal({ goalId: 'carbs-day', key: 'carbs', max: 120, startDate: '2027-01-10' }),
      goal({ goalId: 'new', key: 'protein', type: 'min', min: 120, startDate: '2027-02-01' }),
    ];
    expect(changesBetweenDraws(panels, [], [], ng)[0].changes.map((c) => c.text)).toEqual(['Food goal: Carbs ≤ 120 g per day', 'Food goal: Protein ≥ 120 g per day']);
  });
});

// ---------------------------------------------------------------- D59 units, totals, %DV
describe('unit normalization (D59): exact conversions only', () => {
  it('mass units convert exactly to the food unit', () => {
    expect(toFoodUnit('vitamin_c', 1, 'g')).toEqual({ ok: true, amount: 1000 }); // food unit mg
    expect(toFoodUnit('selenium', 0.2, 'mg')).toEqual({ ok: true, amount: 200 }); // mcg
    expect(toFoodUnit('magnesium', 200, 'mg')).toEqual({ ok: true, amount: 200 });
    expect(toFoodUnit('epa', 500, 'mg')).toEqual({ ok: true, amount: 0.5 }); // g
    expect(toFoodUnit('boron', 3, 'mg')).toEqual({ ok: true, amount: 3000 }); // mcg
    expect(toFoodUnit('fat', 1, 'g')).toEqual({ ok: true, amount: 1 });
    expect(toFoodUnit('energy_kcal', 10, 'kcal')).toEqual({ ok: true, amount: 10 });
  });

  it('vitamin D: 40 IU = 1 mcg', () => {
    expect(toFoodUnit('vitamin_d', 5000, 'IU')).toEqual({ ok: true, amount: 125 });
    expect(toFoodUnit('vitamin_d', 50, 'mcg')).toEqual({ ok: true, amount: 50 });
  });

  it('not converted: vitamin A IU, vitamin E IU, folate not in mcg DFE, IU for anything else, calories in g, CFU', () => {
    expect(toFoodUnit('vitamin_a', 5000, 'IU')).toMatchObject({ ok: false, reason: 'vitamin A in IU depends on the form' });
    expect(toFoodUnit('vitamin_e', 400, 'IU')).toMatchObject({ ok: false, reason: 'vitamin E in IU depends on the form' });
    expect(toFoodUnit('folate', 400, 'mcg')).toMatchObject({ ok: false, reason: 'folate needs mcg DFE' });
    expect(toFoodUnit('folate', 1, 'mg')).toMatchObject({ ok: false });
    expect(toFoodUnit('folate', 680, 'mcg DFE')).toEqual({ ok: true, amount: 680 });
    expect(toFoodUnit('vitamin_b12', 680, 'mcg DFE')).toMatchObject({ ok: false });
    expect(toFoodUnit('vitamin_c', 100, 'IU')).toMatchObject({ ok: false });
    expect(toFoodUnit('energy_kcal', 10, 'g')).toMatchObject({ ok: false });
    expect(toFoodUnit('vitamin_c', 1, 'CFU')).toMatchObject({ ok: false });
    expect(toFoodUnit('vitamin_c', 1, 'other')).toMatchObject({ ok: false });
  });

  it('a dose: amount × per-unit ingredients; "Other" ingredients and unconvertible ones are kept apart', () => {
    const d = doseNutrients(2, [
      ing('vitamin_d', 'Vitamin D', 1000, 'IU'),
      ing('vitamin_a', 'Vitamin A', 2500, 'IU'),
      ing('magnesium', 'Magnesium', 100, 'mg'),
      ing(null, 'Ashwagandha', 300, 'mg'),
    ]);
    expect(d.nutrients).toEqual({ vitamin_d: 50, magnesium: 200 });
    expect(d.notConverted).toEqual([{ key: 'vitamin_a', name: 'Vitamin A', amount: 5000, unit: 'IU', reason: 'vitamin A in IU depends on the form' }]);
    expect(d.other).toEqual([{ name: 'Ashwagandha', amount: 600, unit: 'mg' }]);
  });
});

describe('a day\'s totals: food + taken supplements (D59)', () => {
  const items = [
    item(1, [ing('vitamin_d', 'Vitamin D', 5000, 'IU'), ing('vitamin_k2', 'Vitamin K2', 100, 'mcg')]),
    item(2, [ing('energy_kcal', 'Calories', 10, 'kcal'), ing('fat', 'Fat', 1, 'g'), ing('epa', 'EPA', 360, 'mg'), ing('vitamin_e', 'Vitamin E', 10, 'IU')]),
    item(3, [ing('magnesium', 'Magnesium', 200, 'mg')]),
    item(4, []),
  ];
  const food = [
    foodLog('2026-12-16', '08:00', 'breakfast', { energy_kcal: 400, fat: 10, carbs: 30, vitamin_d: 2, magnesium: 120 }),
    foodLog('2026-12-15', '08:00', 'breakfast', { energy_kcal: 999 }),
  ];
  const sLogs = [taken('2026-12-16', 1, 1), taken('2026-12-16', 2, 2), taken('2026-12-16', 3, 1, 'skipped'), taken('2026-12-16', 4, 1), taken('2026-12-15', 1, 1)];

  it('taken doses only, that day only; skipped doses and items with no ingredients add nothing', () => {
    const s = supplementTotals(sLogs, items, '2026-12-16');
    expect(s.nutrients).toEqual({ vitamin_d: 125, vitamin_k2: 100, energy_kcal: 20, fat: 2, epa: 0.72 });
    expect(s.doses).toBe(2);
    expect(s.notConverted).toEqual([{ key: 'vitamin_e', name: 'Vitamin E', amount: 20, unit: 'IU', reason: 'vitamin E in IU depends on the form' }]);
  });

  it('included (default): totals add both; each row shows the food / supplements split, %DV, no 0 for unknown', () => {
    const n = dayNutrition(food, sLogs, items, '2026-12-16', { includeSupplements: true });
    expect(n.totals).toMatchObject({ energy_kcal: 420, fat: 12, carbs: 30, vitamin_d: 127, magnesium: 120 });
    const d = n.rows.find((r) => r.key === 'vitamin_d')!;
    expect(d).toMatchObject({ total: 127, food: 2, supplements: 125, dv: 635, section: 'Vitamins' });
    const k2 = n.rows.find((r) => r.key === 'vitamin_k2')!;
    expect(k2).toMatchObject({ total: 100, food: null, supplements: 100 });
    expect(n.rows.find((r) => r.key === 'sodium')).toBeUndefined(); // nothing known: hidden, not 0
    expect(n.rows.find((r) => r.key === 'carbs')).toMatchObject({ total: 30, food: 30, supplements: null, dv: 11 });
    expect(rowsBySection(n.rows).map((s) => s.section)).toEqual(['Macros', 'Vitamins', 'Minerals', 'Other']);
    expect(supplementLine(n.supplements.nutrients, (v) => String(Math.round(v)))).toBe('20 kcal · 2 g fat');
  });

  it('"Include supplements" off: totals are food only; supplement-only rows show no total', () => {
    const n = dayNutrition(food, sLogs, items, '2026-12-16', { includeSupplements: false });
    expect(n.totals).toEqual(food[0].nutrients);
    expect(n.rows.find((r) => r.key === 'vitamin_d')).toMatchObject({ total: 2, food: 2, supplements: 125 });
    expect(n.rows.find((r) => r.key === 'vitamin_k2')).toMatchObject({ total: null, dv: null });
  });

  it('the toggle is stored (default on)', async () => {
    const db = new HealthDB(`inc-${Math.random()}`);
    expect(await getIncludeSupplements(db)).toBe(true);
    await setIncludeSupplements(db, false);
    expect(await getIncludeSupplements(db)).toBe(false);
  });
});

describe('Daily Values (FDA, adults)', () => {
  it('the table', () => {
    expect(DAILY_VALUES).toMatchObject({
      fat: 78, sat_fat: 20, cholesterol: 300, sodium: 2300, carbs: 275, fiber: 28, added_sugars: 50, protein: 50,
      vitamin_a: 900, vitamin_c: 90, vitamin_d: 20, vitamin_e: 15, vitamin_k1: 120, thiamin: 1.2, riboflavin: 1.3, niacin: 16,
      pantothenic_acid: 5, vitamin_b6: 1.7, biotin: 30, folate: 400, vitamin_b12: 2.4, choline: 550, calcium: 1300, iron: 18,
      magnesium: 420, zinc: 11, selenium: 55, copper: 0.9, manganese: 2.3, chromium: 35, iodine: 150, molybdenum: 45, potassium: 4700,
    });
  });

  it('% of DV, whole numbers; none for calories, sugars, boron, omega-3s, caffeine', () => {
    expect(percentDv('vitamin_c', 45)).toBe(50);
    expect(percentDv('sodium', 2300)).toBe(100);
    expect(percentDv('fiber', 14)).toBe(50);
    for (const k of ['energy_kcal', 'sugars', 'trans_fat', 'boron', 'epa', 'dha', 'omega_3', 'caffeine']) expect(percentDv(k, 100)).toBeNull();
  });

  it('sections: Macros, Vitamins, Minerals, Other', () => {
    expect([sectionOf('protein'), sectionOf('folate'), sectionOf('boron'), sectionOf('omega_3'), sectionOf('caffeine')]).toEqual(['Macros', 'Vitamins', 'Minerals', 'Other', 'Other']);
  });
});

// ---------------------------------------------------------------- D60 upper limits
describe('upper limits (D60)', () => {
  it('adult ULs; supplement-only ones are marked', () => {
    expect(UPPER_LIMITS.vitamin_d).toMatchObject({ amount: 100, supplementsOnly: false });
    expect(UPPER_LIMITS.zinc.amount).toBe(40);
    expect(UPPER_LIMITS.vitamin_c.amount).toBe(2000);
    const suppOnly = Object.entries(UPPER_LIMITS).filter(([, u]) => u.supplementsOnly).map(([k]) => k).sort();
    expect(suppOnly).toEqual(['folate', 'magnesium', 'niacin', 'vitamin_e']);
    for (const k of ['vitamin_k1', 'vitamin_k2', 'vitamin_b12', 'thiamin', 'riboflavin', 'biotin', 'potassium']) expect(UPPER_LIMITS[k]).toBeUndefined();
  });

  it('food + supplements count; above = strictly over', () => {
    expect(upperLimitCheck('zinc', 10, 30)).toMatchObject({ counted: 40, above: false });
    expect(upperLimitCheck('zinc', 11, 30)).toMatchObject({ counted: 41, above: true });
    expect(upperLimitCheck('vitamin_k2', 0, 9999)).toBeNull();
  });

  it('supplement-only limits ignore food (magnesium: food 500 + supplements 300 is fine; supplements 400 is above)', () => {
    expect(upperLimitCheck('magnesium', 500, 300)).toMatchObject({ counted: 300, above: false });
    expect(upperLimitCheck('magnesium', 0, 400)).toMatchObject({ counted: 400, above: true });
    expect(upperLimitCheck('niacin', 60, 20)?.above).toBe(false);
    expect(upperLimitCheck('niacin', 0, 50)?.above).toBe(true);
  });

  it('the day: amber rows and the count; provider-approved silences one (and stays listed); supplements count even with the toggle off', () => {
    const items = [item(1, [ing('vitamin_d', 'Vitamin D', 5000, 'IU'), ing('zinc', 'Zinc', 50, 'mg')])];
    const logs = [taken('2026-12-16', 1, 1)];
    const n = dayNutrition([], logs, items, '2026-12-16', { includeSupplements: true });
    expect(n.aboveUpper.map((r) => r.key)).toEqual(['vitamin_d', 'zinc']);
    const off = dayNutrition([], logs, items, '2026-12-16', { includeSupplements: false });
    expect(off.aboveUpper.map((r) => r.key)).toEqual(['vitamin_d', 'zinc']);
    const approved = dayNutrition([], logs, items, '2026-12-16', { includeSupplements: true, approvals: [{ key: 'vitamin_d', since: '2026-12-16', createdAt: '' }] });
    expect(approved.aboveUpper.map((r) => r.key)).toEqual(['zinc']);
    expect(approved.rows.find((r) => r.key === 'vitamin_d')).toMatchObject({ warn: false, upper: { above: true }, approved: { since: '2026-12-16' } });
  });

  it('provider-approved is stored with its date and can be undone', async () => {
    const db = new HealthDB(`ul-${Math.random()}`);
    await approveUpperLimit(db, 'vitamin_d', '2026-12-17');
    expect(await db.providerApprovals.get('vitamin_d')).toMatchObject({ key: 'vitamin_d', since: '2026-12-17' });
    const old = await removeApproval(db, 'vitamin_d');
    expect(old?.since).toBe('2026-12-17');
    expect(await db.providerApprovals.count()).toBe(0);
  });
});

// ---------------------------------------------------------------- D61 display names
describe('display names (D61)', () => {
  const foods = [{ id: 1, name: 'Yogurt, Greek, plain, nonfat, Chobani Zero Sugar Vanilla 5.3 oz', displayName: 'Greek yogurt' }, { id: 2, name: 'Apples, raw', displayName: null }];

  it('a food shows its display name, else its name; an entry shows its food\'s display name, else its own rename, else the logged name', () => {
    expect(foodLabel(foods[0])).toBe('Greek yogurt');
    expect(foodLabel(foods[1])).toBe('Apples, raw');
    expect(foodLabel({ name: 'X', displayName: '   ' })).toBe('X');
    expect(logLabel({ foodId: 1, foodName: 'old copy', displayName: null }, foods)).toBe('Greek yogurt');
    expect(logLabel({ foodId: 2, foodName: 'Apples, raw', displayName: null }, foods)).toBe('Apples, raw');
    expect(logLabel({ foodId: null, foodName: 'Burrito bowl estimate', displayName: 'Burrito' }, foods)).toBe('Burrito');
    expect(logLabel({ foodId: 99, foodName: 'Gone food', displayName: null }, foods)).toBe('Gone food');
  });

  it('library search finds a food by its display name too', () => {
    const lib = [{ ...foods[0], brand: null, hidden: false, useCount: 1, lastUsedAt: '', createdAt: '' }] as unknown as Food[];
    expect(searchLibrary(lib, 'greek yog')).toHaveLength(1);
    expect(searchLibrary(lib, 'chobani')).toHaveLength(1);
  });

  it('rename: past entries show the new name but keep their numbers; CSVs keep both names', async () => {
    const db = new HealthDB(`dn-${Math.random()}`);
    const data = { name: 'Oats, rolled, dry, old fashioned, 100% whole grain', brand: null, kind: 'custom' as const, fdcId: null, usdaDataType: null, basis: 'perServing' as const, servingGrams: 40, nutrients: { energy_kcal: 150, carbs: 27 }, portions: [{ label: '1 serving', grams: 40, servings: 1 }], barcode: null, source: 'manual' as const };
    const r = await logFood(db, { food: data, portion: data.portions[0], amount: 1, meal: 'breakfast', at: '2026-12-16T08:00:00-07:00' });
    const before = await db.foodLogs.get(r.logId);
    await setFoodDisplayName(db, r.foodId, '  Oats ');
    const food = (await db.foods.get(r.foodId))!;
    expect(food.displayName).toBe('Oats');
    expect(food.name).toBe(data.name); // original kept
    const after = (await db.foodLogs.get(r.logId))!;
    expect(after.nutrients).toEqual(before!.nutrients);
    expect(logLabel(after, [food])).toBe('Oats');
    // "Rename" on an entry of a library food renames the food.
    await renameEntry(db, after, 'Morning oats');
    expect((await db.foods.get(r.foodId))!.displayName).toBe('Morning oats');
    // An estimate not in the library: the entry itself.
    const e = await logEstimate(db, { name: 'Restaurant pasta with a very long name', nutrients: { energy_kcal: 900 }, meal: 'dinner', at: '2026-12-16T19:00:00-07:00', saveToLibrary: false });
    await renameEntry(db, { id: e.logId, foodId: null }, 'Pasta');
    expect((await db.foodLogs.get(e.logId))!.displayName).toBe('Pasta');
    // Blank = back to the original.
    await setFoodDisplayName(db, r.foodId, '');
    expect((await db.foods.get(r.foodId))!.displayName).toBeNull();
    await setFoodDisplayName(db, r.foodId, 'Oats');

    const logs = await db.foodLogs.toArray();
    const lib = await db.foods.toArray();
    const logCsv = foodLogCsv(logs, lib);
    expect(logCsv).toContain(`breakfast,"${data.name}",Oats,1,`);
    expect(logCsv).toContain('dinner,Restaurant pasta with a very long name,Pasta,1,');
    expect(foodLibraryCsv(lib)).toContain(`"${data.name}",Oats,,custom,`);
  });
});

// ---------------------------------------------------------------- supplement macro keys + label parser
describe('supplement macro keys and label lines (D59)', () => {
  it('the ingredient list has the macro keys with food\'s names, and units kcal and mcg DFE', () => {
    for (const k of ['energy_kcal', 'protein', 'carbs', 'fiber', 'sugars', 'added_sugars', 'fat', 'sat_fat', 'cholesterol', 'sodium']) expect(nutrientByKey(k)).not.toBeNull();
    expect(UNITS).toEqual(expect.arrayContaining(['kcal', 'mcg DFE']));
    expect(ingredientText(ing('energy_kcal', 'Calories', 10, 'kcal'))).toBe('Calories 10 kcal');
    expect(ingredientText(ing('folate', 'Folate', 680, 'mcg DFE'))).toBe('Folate 680 mcg DFE');
  });

  it('matching: "Saturated Fat" isn\'t fat, "Added Sugars" isn\'t sugars, sodium ascorbate is still vitamin C', () => {
    expect(matchNutrient('Saturated Fat')?.key).toBe('sat_fat');
    expect(matchNutrient('Total Fat')?.key).toBe('fat');
    expect(matchNutrient('Added Sugars')?.key).toBe('added_sugars');
    expect(matchNutrient('Total Sugars')?.key).toBe('sugars');
    expect(matchNutrient('Total Carbohydrate')?.key).toBe('carbs');
    expect(matchNutrient('Dietary Fiber')?.key).toBe('fiber');
    expect(matchNutrient('Vitamin C (as sodium ascorbate)')?.key).toBe('vitamin_c');
  });

  it('parser: Calories (no unit), fats, cholesterol, sodium, carbs, fiber, sugars, "Includes … Added Sugars", protein, folate as mcg DFE', () => {
    const p = parseLabel(`Supplement Facts
Serving Size 2 Softgels
Amount Per Serving %Daily Value
Calories 10
Total Fat 1 g 1%*
Saturated Fat 0.5 g 3%*
Cholesterol 10 mg 3%
Sodium 5 mg <1%
Total Carbohydrate 2 g 1%*
Dietary Fiber 1 g 4%
Total Sugars 1 g †
Includes 1 g Added Sugars 2%
Protein 1 g 2%
Folate 680 mcg DFE (400 mcg folic acid) 170%
Fish Oil 2,000 mg †
*Percent Daily Values are based on a 2,000 calorie diet.
†Daily Value not established.`);
    expect(p.rows.map((r) => [r.key, r.amount, r.unit])).toEqual([
      ['energy_kcal', 10, 'kcal'],
      ['fat', 1, 'g'],
      ['sat_fat', 0.5, 'g'],
      ['cholesterol', 10, 'mg'],
      ['sodium', 5, 'mg'],
      ['carbs', 2, 'g'],
      ['fiber', 1, 'g'],
      ['sugars', 1, 'g'],
      ['added_sugars', 1, 'g'],
      ['protein', 1, 'g'],
      ['folate', 680, 'mcg DFE'],
    ]);
    expect(p.unrecognized).toEqual(['Fish Oil 2,000 mg †']);
    expect(p.serving).toEqual({ count: 2, word: 'softgels' });
  });

  it('parser: "Calories 15 kcal" and "Calories: 5" also read', () => {
    expect(parseLabel('Calories 15 kcal').rows.map((r) => [r.key, r.amount, r.unit])).toEqual([['energy_kcal', 15, 'kcal']]);
    expect(parseLabel('Calories: 5').rows.map((r) => [r.key, r.amount, r.unit])).toEqual([['energy_kcal', 5, 'kcal']]);
  });
});

// ---------------------------------------------------------------- backups
describe('backups (v12)', () => {
  it('goals, provider-approved marks and display names round-trip', async () => {
    const db = new HealthDB(`bk12-${Math.random()}`);
    await loadGoals(db);
    await saveNutrientGoal(db, { goalId: null, key: 'protein', period: 'day', type: 'min', min: 120, max: null, startDate: '2026-12-17' });
    await endNutrientGoal(db, 'carbs-meal', '2026-12-17');
    await approveUpperLimit(db, 'vitamin_d', '2026-12-17');
    const r = await logEstimate(db, { name: 'Long name', nutrients: { energy_kcal: 1 }, meal: 'snack', at: '2026-12-16T15:00:00-07:00', saveToLibrary: true });
    await setFoodDisplayName(db, r.foodId!, 'Short');
    const file = parseBackup(backupToJson(await createBackup(db)));
    expect(file.schemaVersion).toBe(14);
    const fresh = new HealthDB(`bk12b-${Math.random()}`);
    await restoreRows(fresh, await migrateBackup(file), file.exportedAt);
    expect(await fresh.nutrientGoals.toArray()).toEqual(await db.nutrientGoals.toArray());
    expect(await fresh.providerApprovals.toArray()).toEqual(await db.providerApprovals.toArray());
    expect((await fresh.foods.get(r.foodId!))?.displayName).toBe('Short');
    expect(goalsOn((await loadGoals(fresh)).nutrients, '2026-12-18').map(goalText)).toEqual(['Carbs ≤ 150 g per day', 'Fiber ≥ 35 g per day', 'Protein ≥ 120 g per day']);
  });

  it('an old (version 11) backup with food targets restores with them as nutrient goals, no approvals', async () => {
    const v11: BackupFile = {
      format: 'phred-backup',
      schemaVersion: 11,
      appVersion: '0.1.0',
      exportedAt: '2026-12-16T16:00:00.000Z',
      tables: {
        targets: [
          { id: 1, kind: 'food', mealCarbsG: 45, dayCarbsG: 140, fiberG: 30, startDate: '2026-12-15', source: 'manual' },
          { id: 2, ...INITIAL_GOALS.caffeine, startDate: '2026-12-15' },
        ],
        foods: [{ id: 1, name: 'Old food', brand: null, kind: 'custom', fdcId: null, usdaDataType: null, basis: 'perServing', servingGrams: null, nutrients: {}, portions: [], barcode: null, hidden: false, lastUsedAt: '', useCount: 0, source: 'manual', createdAt: '', updatedAt: '' }],
      },
    };
    const db = new HealthDB(`bk11-${Math.random()}`);
    const file = parseBackup(JSON.stringify(v11));
    await restoreRows(db, await migrateBackup(file), file.exportedAt);
    const g = await loadGoals(db);
    expect(goalsOn(g.nutrients, '2026-12-16').map(goalText)).toEqual(['Carbs ≤ 45 g per meal', 'Carbs ≤ 140 g per day', 'Fiber ≥ 30 g per day']);
    expect(await db.targets.where('kind').equals('food').count()).toBe(0);
    expect(await db.providerApprovals.count()).toBe(0);
    expect(foodLabel((await db.foods.get(1))!)).toBe('Old food');
  });
});
