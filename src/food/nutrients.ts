// Food nutrient keys (D49): macro keys plus the D47 vitamin/mineral keys, each
// stored in ONE fixed unit (USDA units, D14). Pure; tested in food.test.ts.
import type { Nutrients } from '../db';
import { NUTRIENTS } from '../supplements/ingredients';

export type FoodUnit = 'kcal' | 'g' | 'mg' | 'mcg';

export interface FoodNutrient {
  key: string;
  name: string;
  unit: FoodUnit;
}

/** Macro keys, in Nutrition Facts order. */
export const MACROS: FoodNutrient[] = [
  { key: 'energy_kcal', name: 'Calories', unit: 'kcal' },
  { key: 'fat', name: 'Fat', unit: 'g' },
  { key: 'sat_fat', name: 'Saturated fat', unit: 'g' },
  { key: 'trans_fat', name: 'Trans fat', unit: 'g' },
  { key: 'cholesterol', name: 'Cholesterol', unit: 'mg' },
  { key: 'sodium', name: 'Sodium', unit: 'mg' },
  { key: 'carbs', name: 'Carbs', unit: 'g' },
  { key: 'fiber', name: 'Fiber', unit: 'g' },
  { key: 'sugars', name: 'Sugars', unit: 'g' },
  { key: 'added_sugars', name: 'Added sugars', unit: 'g' },
  { key: 'protein', name: 'Protein', unit: 'g' },
];

/** The unit each D47 key is stored in for food (USDA's own units). */
const MICRO_UNITS: Record<string, FoodUnit> = {
  vitamin_a: 'mcg', // RAE
  vitamin_c: 'mg',
  vitamin_d: 'mcg',
  vitamin_e: 'mg',
  vitamin_k1: 'mcg',
  vitamin_k2: 'mcg',
  thiamin: 'mg',
  riboflavin: 'mg',
  niacin: 'mg',
  pantothenic_acid: 'mg',
  vitamin_b6: 'mg',
  biotin: 'mcg',
  folate: 'mcg', // DFE
  vitamin_b12: 'mcg',
  choline: 'mg',
  calcium: 'mg',
  iron: 'mg',
  magnesium: 'mg',
  zinc: 'mg',
  selenium: 'mcg',
  copper: 'mg',
  manganese: 'mg',
  chromium: 'mcg',
  iodine: 'mcg',
  molybdenum: 'mcg',
  potassium: 'mg',
  boron: 'mcg',
  epa: 'g',
  dha: 'g',
  omega_3: 'g',
  caffeine: 'mg',
};

/** The D47 keys as food nutrients (same names as the supplement list; its macro keys are in MACROS). */
export const MICROS: FoodNutrient[] = NUTRIENTS.filter((n) => MICRO_UNITS[n.key]).map((n) => ({ key: n.key, name: n.name, unit: MICRO_UNITS[n.key] }));

export const FOOD_NUTRIENTS: FoodNutrient[] = [...MACROS, ...MICROS];
const BY_KEY = new Map(FOOD_NUTRIENTS.map((n) => [n.key, n]));
export const foodNutrient = (key: string) => BY_KEY.get(key) ?? null;
export const unitOf = (key: string): FoodUnit | null => BY_KEY.get(key)?.unit ?? null;

/** Every amount × factor (keys with no value stay out). */
export function scaleNutrients(n: Nutrients, factor: number): Nutrients {
  const out: Nutrients = {};
  for (const [k, v] of Object.entries(n)) if (Number.isFinite(v)) out[k] = v * factor;
  return out;
}

/** Sum of several entries. A key is present if any entry has it. */
export function sumNutrients(list: Nutrients[]): Nutrients {
  const out: Nutrients = {};
  for (const n of list) for (const [k, v] of Object.entries(n)) if (Number.isFinite(v)) out[k] = (out[k] ?? 0) + v;
  return out;
}

/** Display: kcal whole with commas; mg whole; g and mcg one decimal under 10, else whole. */
export function fmtNutrient(v: number | undefined | null, unit: FoodUnit): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (unit === 'kcal' || unit === 'mg') return Math.round(v).toLocaleString('en-US');
  const r = Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v);
  return r.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

/** "12 g", "1,420 kcal", "140 mg". */
export const nutrientText = (n: Nutrients, key: string) => {
  const unit = unitOf(key) ?? 'g';
  return `${fmtNutrient(n[key] ?? 0, unit)} ${unit}`;
};
