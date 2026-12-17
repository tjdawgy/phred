// The full nutrient panel (D59, D60): a day's totals from food log snapshots
// plus taken supplement doses, unit normalization (exact conversions only),
// FDA Daily Values, adult upper limits and the provider-approved marks.
// Pure; tested in panel.test.ts.
import type { FoodLog, Ingredient, IngredientUnit, Nutrients, ProviderApproval, SupplementItem, SupplementLog } from '../db';
import { normalizeName } from '../supplements/ingredients';
import { FOOD_NUTRIENTS, foodNutrient, sumNutrients, unitOf, type FoodUnit } from './nutrients';

// ---- sections
export type Section = 'Macros' | 'Vitamins' | 'Minerals' | 'Other';
export const SECTIONS: Section[] = ['Macros', 'Vitamins', 'Minerals', 'Other'];

const VITAMINS = new Set([
  'vitamin_a', 'vitamin_c', 'vitamin_d', 'vitamin_e', 'vitamin_k1', 'vitamin_k2', 'thiamin', 'riboflavin', 'niacin',
  'pantothenic_acid', 'vitamin_b6', 'biotin', 'folate', 'vitamin_b12', 'choline',
]);
const MINERALS = new Set([
  'calcium', 'iron', 'magnesium', 'zinc', 'selenium', 'copper', 'manganese', 'chromium', 'iodine', 'molybdenum', 'potassium', 'boron',
]);
const MACRO_SET = new Set(['energy_kcal', 'fat', 'sat_fat', 'trans_fat', 'cholesterol', 'sodium', 'carbs', 'fiber', 'sugars', 'added_sugars', 'protein']);

export function sectionOf(key: string): Section {
  if (MACRO_SET.has(key)) return 'Macros';
  if (VITAMINS.has(key)) return 'Vitamins';
  if (MINERALS.has(key)) return 'Minerals';
  return 'Other'; // EPA, DHA, omega-3, caffeine, and "Other" ingredients
}

// ---- Daily Values
/**
 * FDA Daily Values for adults and children 4+ (21 CFR 101.9(c)(8)(iv) and
 * (c)(9), 2016 rule), in each key's food unit. Vitamin K's DV (120 mcg) is
 * applied to K1 and K2 each. No DV: calories, sugars, trans fat, boron, EPA,
 * DHA, omega-3, caffeine.
 */
export const DAILY_VALUES: Record<string, number> = {
  fat: 78,
  sat_fat: 20,
  cholesterol: 300,
  sodium: 2300,
  carbs: 275,
  fiber: 28,
  added_sugars: 50,
  protein: 50,
  vitamin_a: 900, // mcg RAE
  vitamin_c: 90,
  vitamin_d: 20, // mcg
  vitamin_e: 15, // mg alpha-tocopherol
  vitamin_k1: 120,
  vitamin_k2: 120,
  thiamin: 1.2,
  riboflavin: 1.3,
  niacin: 16,
  pantothenic_acid: 5,
  vitamin_b6: 1.7,
  biotin: 30,
  folate: 400, // mcg DFE
  vitamin_b12: 2.4,
  choline: 550,
  calcium: 1300,
  iron: 18,
  magnesium: 420,
  zinc: 11,
  selenium: 55,
  copper: 0.9,
  manganese: 2.3,
  chromium: 35,
  iodine: 150,
  molybdenum: 45,
  potassium: 4700,
};

/** Percent of the Daily Value (whole number), or null when there is no DV. */
export function percentDv(key: string, amount: number): number | null {
  const dv = DAILY_VALUES[key];
  return dv ? Math.round((amount / dv) * 100) : null;
}

// ---- upper limits
export interface UpperLimit {
  amount: number; // in the key's food unit
  /** The limit is for supplements (and fortified foods) only: only the supplement part counts. */
  supplementsOnly: boolean;
  note?: string;
}

/**
 * Adult (19+) Tolerable Upper Intake Levels, from the Institute of Medicine
 * DRI reports as listed by the NIH Office of Dietary Supplements. Nutrients
 * with no UL (vitamin K, B12, thiamin, riboflavin, biotin, pantothenic acid,
 * chromium, potassium) are left out. Informational only (D60).
 */
export const UPPER_LIMITS: Record<string, UpperLimit> = {
  vitamin_a: { amount: 3000, supplementsOnly: false, note: 'The limit is for preformed vitamin A (retinol); the total here also counts beta-carotene.' },
  vitamin_c: { amount: 2000, supplementsOnly: false },
  vitamin_d: { amount: 100, supplementsOnly: false, note: '100 mcg = 4,000 IU.' },
  // Supplements only: the UL covers any form of supplemental alpha-tocopherol.
  vitamin_e: { amount: 1000, supplementsOnly: true, note: 'Counts supplements only.' },
  // Supplements only: the UL is for niacin from supplements and fortified foods.
  niacin: { amount: 35, supplementsOnly: true, note: 'Counts supplements only.' },
  vitamin_b6: { amount: 100, supplementsOnly: false },
  // Supplements only: the UL is 1,000 mcg of folic acid from supplements and fortified foods = 1,700 mcg DFE.
  folate: { amount: 1700, supplementsOnly: true, note: 'Counts supplements only: 1,000 mcg folic acid = 1,700 mcg DFE.' },
  choline: { amount: 3500, supplementsOnly: false },
  calcium: { amount: 2500, supplementsOnly: false, note: '2,000 mg after age 50.' },
  iron: { amount: 45, supplementsOnly: false },
  // Supplements only: the UL is for magnesium from supplements and medicines, not food.
  magnesium: { amount: 350, supplementsOnly: true, note: 'Counts supplements only.' },
  zinc: { amount: 40, supplementsOnly: false },
  selenium: { amount: 400, supplementsOnly: false },
  copper: { amount: 10, supplementsOnly: false },
  manganese: { amount: 11, supplementsOnly: false },
  iodine: { amount: 1100, supplementsOnly: false },
  molybdenum: { amount: 2000, supplementsOnly: false },
  boron: { amount: 20000, supplementsOnly: false }, // 20 mg, in mcg
};

/** The amount compared with a nutrient's upper limit, and whether it's above it (strictly). */
export function upperLimitCheck(key: string, food: number, supplements: number): { limit: UpperLimit; counted: number; above: boolean } | null {
  const limit = UPPER_LIMITS[key];
  if (!limit) return null;
  const counted = limit.supplementsOnly ? supplements : food + supplements;
  return { limit, counted, above: counted > limit.amount };
}

// ---- unit normalization (supplement ingredients → food units)
const MASS: Partial<Record<IngredientUnit | FoodUnit, number>> = { g: 1e6, mg: 1e3, mcg: 1 }; // in mcg

export type Converted = { ok: true; amount: number } | { ok: false; reason: string };

/**
 * One ingredient amount in its nutrient's food unit. Only exact conversions:
 * g / mg / mcg between each other, kcal as kcal, vitamin D IU → mcg (40 IU =
 * 1 mcg), folate only as mcg DFE. Vitamin A IU, vitamin E IU, folate in plain
 * mcg/mg (folic acid or food folate?) and anything else stay "not converted".
 */
export function toFoodUnit(key: string, amount: number, unit: IngredientUnit): Converted {
  const target = unitOf(key);
  if (!target) return { ok: false, reason: 'not on the nutrient list' };
  if (unit === 'IU') {
    if (key === 'vitamin_d') return { ok: true, amount: amount / 40 };
    if (key === 'vitamin_a') return { ok: false, reason: 'vitamin A in IU depends on the form' };
    if (key === 'vitamin_e') return { ok: false, reason: 'vitamin E in IU depends on the form' };
    return { ok: false, reason: 'IU' };
  }
  if (key === 'folate') {
    if (unit === 'mcg DFE') return { ok: true, amount };
    return { ok: false, reason: 'folate needs mcg DFE' };
  }
  if (unit === 'mcg DFE') return { ok: false, reason: 'DFE is for folate' };
  if (target === 'kcal') return unit === 'kcal' ? { ok: true, amount } : { ok: false, reason: `${unit} isn't calories` };
  const from = MASS[unit];
  const to = MASS[target];
  if (from == null || to == null) return { ok: false, reason: unit };
  return { ok: true, amount: (amount * from) / to };
}

// ---- supplements counted (D59)
/** A supplement amount that could not be added to the totals. */
export interface NotConverted {
  key: string | null;
  name: string;
  amount: number;
  unit: IngredientUnit;
  reason: string;
}

/** An "Other" ingredient (no nutrient key), summed by name and unit. */
export interface OtherAmount {
  name: string;
  amount: number;
  unit: IngredientUnit;
}

export interface SupplementTotals {
  nutrients: Nutrients;
  notConverted: NotConverted[];
  other: OtherAmount[];
  /** Taken doses that had ingredients. */
  doses: number;
}

/** What one taken dose adds: amount × every per-unit ingredient. */
export function doseNutrients(amount: number, ingredients: Ingredient[]): { nutrients: Nutrients; notConverted: NotConverted[]; other: OtherAmount[] } {
  const nutrients: Nutrients = {};
  const notConverted: NotConverted[] = [];
  const other: OtherAmount[] = [];
  for (const i of ingredients) {
    const total = i.amount * amount;
    if (!(total > 0)) continue;
    if (i.key == null || !foodNutrient(i.key)) {
      other.push({ name: i.name, amount: total, unit: i.unit });
      continue;
    }
    const c = toFoodUnit(i.key, total, i.unit);
    if (c.ok) nutrients[i.key] = (nutrients[i.key] ?? 0) + c.amount;
    else notConverted.push({ key: i.key, name: i.name, amount: total, unit: i.unit, reason: c.reason });
  }
  return { nutrients, notConverted, other };
}

/** Same nutrient + unit amounts added together. */
function mergeAmounts<T extends { name: string; unit: IngredientUnit; amount: number; key?: string | null }>(list: T[]): T[] {
  const out = new Map<string, T>();
  for (const x of list) {
    const k = `${x.key ?? normalizeName(x.name)}|${x.unit}`;
    const prev = out.get(k);
    out.set(k, prev ? { ...prev, amount: prev.amount + x.amount } : { ...x });
  }
  return [...out.values()];
}

/** Everything taken on a date: each Taken log × its item's ingredients. Skipped doses add nothing. */
export function supplementTotals(logs: Pick<SupplementLog, 'date' | 'itemId' | 'status' | 'amount'>[], items: Pick<SupplementItem, 'id' | 'ingredients'>[], date: string): SupplementTotals {
  const byId = new Map(items.map((i) => [i.id, i]));
  const parts: Nutrients[] = [];
  const notConverted: NotConverted[] = [];
  const other: OtherAmount[] = [];
  let doses = 0;
  for (const l of logs) {
    if (l.date !== date || l.status !== 'taken') continue;
    const item = byId.get(l.itemId);
    if (!item?.ingredients?.length) continue;
    const d = doseNutrients(l.amount, item.ingredients);
    parts.push(d.nutrients);
    notConverted.push(...d.notConverted);
    other.push(...d.other);
    doses++;
  }
  return { nutrients: sumNutrients(parts), notConverted: mergeAmounts(notConverted), other: mergeAmounts(other), doses };
}

// ---- the day
export interface PanelRow {
  key: string;
  name: string;
  unit: FoodUnit;
  section: Section;
  /** The shown total (food, plus supplements when included); null = nothing known to show. */
  total: number | null;
  food: number | null; // null = no food entry has it
  supplements: number | null; // null = no taken dose has it
  dv: number | null; // % of the Daily Value
  upper: { limit: UpperLimit; counted: number; above: boolean } | null;
  approved: ProviderApproval | null;
  /** Above the upper limit and not provider-approved: show amber. */
  warn: boolean;
}

export interface DayNutrition {
  food: Nutrients;
  supplements: SupplementTotals;
  includeSupplements: boolean;
  /** The day's totals used everywhere (goals, cards). */
  totals: Nutrients;
  rows: PanelRow[];
  /** Rows above the upper limit and not provider-approved. */
  aboveUpper: PanelRow[];
}

/**
 * A day's full panel. Totals = food snapshots, plus taken supplements when
 * `includeSupplements`. Nutrients with no data are left out (never 0).
 * Upper limits always count supplements (the toggle only changes the totals
 * shown), since they're about what was actually taken.
 */
export function dayNutrition(
  foodLogs: Pick<FoodLog, 'date' | 'nutrients'>[],
  supplementLogs: Pick<SupplementLog, 'date' | 'itemId' | 'status' | 'amount'>[],
  items: Pick<SupplementItem, 'id' | 'ingredients'>[],
  date: string,
  opts: { includeSupplements: boolean; approvals?: ProviderApproval[] },
): DayNutrition {
  const food = sumNutrients(foodLogs.filter((l) => l.date === date).map((l) => l.nutrients));
  const supplements = supplementTotals(supplementLogs, items, date);
  const totals = opts.includeSupplements ? sumNutrients([food, supplements.nutrients]) : food;
  const approvals = new Map((opts.approvals ?? []).map((a) => [a.key, a]));
  const rows: PanelRow[] = [];
  for (const n of FOOD_NUTRIENTS) {
    const f = food[n.key];
    const s = supplements.nutrients[n.key];
    if (f == null && s == null) continue;
    const total = opts.includeSupplements ? (f ?? 0) + (s ?? 0) : f ?? null;
    const upper = upperLimitCheck(n.key, f ?? 0, s ?? 0);
    const approved = approvals.get(n.key) ?? null;
    rows.push({
      key: n.key,
      name: n.name,
      unit: n.unit,
      section: sectionOf(n.key),
      total,
      food: f ?? null,
      supplements: s ?? null,
      dv: total == null ? null : percentDv(n.key, total),
      upper,
      approved,
      warn: !!upper?.above && !approved,
    });
  }
  return { food, supplements, includeSupplements: opts.includeSupplements, totals, rows, aboveUpper: rows.filter((r) => r.warn) };
}

/** Rows by section, in section order (empty sections left out). */
export function rowsBySection(rows: PanelRow[]): { section: Section; rows: PanelRow[] }[] {
  return SECTIONS.map((section) => ({ section, rows: rows.filter((r) => r.section === section) })).filter((g) => g.rows.length);
}

/** "Supplements · 20 kcal · 2 g fat": calories and the main macros the doses added. */
export function supplementLine(n: Nutrients, fmt: (v: number, key: string) => string): string {
  const parts: string[] = [];
  if (n.energy_kcal != null) parts.push(`${fmt(n.energy_kcal, 'energy_kcal')} kcal`);
  for (const [key, label] of [
    ['protein', 'protein'],
    ['carbs', 'carbs'],
    ['fat', 'fat'],
    ['fiber', 'fiber'],
  ] as const)
    if (n[key] != null) parts.push(`${fmt(n[key], key)} g ${label}`);
  return parts.join(' · ');
}
