// Ingredients per item (D47): a fixed USDA-style nutrient list with stable
// keys (so Food can total them later), aliases for matching label text, the
// boron warning, and the "ingredients as label" text. Pure; tested in
// ingredients.test.ts.
import type { Ingredient, IngredientUnit, SupplementItem } from '../db';

export interface Nutrient {
  key: string; // stable, never renamed
  name: string; // USDA-style display name
  short: string; // compact label text, e.g. "D3"
  aliases: string[]; // lowercase words seen on labels (matched as whole words)
}

/** The fixed list, in display order. Plus "Other" (key null, typed name). */
export const NUTRIENTS: Nutrient[] = [
  { key: 'vitamin_a', name: 'Vitamin A', short: 'A', aliases: ['vitamin a', 'vit a', 'retinol', 'retinyl palmitate', 'retinyl acetate', 'beta carotene', 'beta-carotene'] },
  { key: 'vitamin_c', name: 'Vitamin C', short: 'C', aliases: ['vitamin c', 'vit c', 'ascorbic acid', 'ascorbate', 'calcium ascorbate', 'sodium ascorbate'] },
  { key: 'vitamin_d', name: 'Vitamin D', short: 'D3', aliases: ['vitamin d', 'vitamin d3', 'vitamin d2', 'vit d', 'vit d3', 'd3', 'cholecalciferol', 'ergocalciferol'] },
  { key: 'vitamin_e', name: 'Vitamin E', short: 'E', aliases: ['vitamin e', 'vit e', 'tocopherol', 'd-alpha tocopherol', 'alpha tocopherol', 'dl-alpha tocopherol', 'mixed tocopherols', 'tocopheryl'] },
  { key: 'vitamin_k1', name: 'Vitamin K1', short: 'K1', aliases: ['vitamin k1', 'vitamin k', 'vit k', 'vit k1', 'k1', 'phylloquinone', 'phytonadione'] },
  { key: 'vitamin_k2', name: 'Vitamin K2', short: 'K2', aliases: ['vitamin k2', 'vit k2', 'k2', 'menaquinone', 'menaquinone-7', 'menaquinone 7', 'mk-7', 'mk7', 'mk 7', 'mk-4', 'mk4', 'menatetrenone'] },
  { key: 'thiamin', name: 'Thiamin (B1)', short: 'B1', aliases: ['thiamin', 'thiamine', 'vitamin b1', 'vit b1', 'b1', 'thiamine mononitrate', 'thiamine hcl', 'benfotiamine'] },
  { key: 'riboflavin', name: 'Riboflavin (B2)', short: 'B2', aliases: ['riboflavin', 'vitamin b2', 'vit b2', 'b2', 'riboflavin 5 phosphate', 'riboflavin-5-phosphate'] },
  { key: 'niacin', name: 'Niacin (B3)', short: 'B3', aliases: ['niacin', 'vitamin b3', 'vit b3', 'b3', 'niacinamide', 'nicotinamide', 'nicotinic acid', 'inositol hexanicotinate'] },
  { key: 'pantothenic_acid', name: 'Pantothenic acid (B5)', short: 'B5', aliases: ['pantothenic acid', 'vitamin b5', 'vit b5', 'b5', 'calcium pantothenate', 'd-calcium pantothenate', 'pantethine'] },
  { key: 'vitamin_b6', name: 'Vitamin B6', short: 'B6', aliases: ['vitamin b6', 'vit b6', 'b6', 'pyridoxine', 'pyridoxine hcl', 'pyridoxine hydrochloride', 'pyridoxal', 'pyridoxal 5 phosphate', 'pyridoxal-5-phosphate', 'p-5-p', 'p5p'] },
  { key: 'biotin', name: 'Biotin (B7)', short: 'Biotin', aliases: ['biotin', 'vitamin b7', 'vit b7', 'b7', 'vitamin h', 'd-biotin'] },
  { key: 'folate', name: 'Folate', short: 'Folate', aliases: ['folate', 'folic acid', 'methylfolate', 'l-methylfolate', '5-mthf', 'mthf', 'methyltetrahydrofolate', 'folinic acid', 'vitamin b9', 'b9', 'folate dfe'] },
  { key: 'vitamin_b12', name: 'Vitamin B12', short: 'B12', aliases: ['vitamin b12', 'vit b12', 'b12', 'cobalamin', 'cyanocobalamin', 'methylcobalamin', 'adenosylcobalamin', 'hydroxocobalamin'] },
  { key: 'choline', name: 'Choline', short: 'Choline', aliases: ['choline', 'choline bitartrate', 'choline chloride', 'citicoline', 'alpha-gpc', 'alpha gpc'] },
  { key: 'calcium', name: 'Calcium', short: 'Calcium', aliases: ['calcium', 'calcium carbonate', 'calcium citrate'] },
  { key: 'iron', name: 'Iron', short: 'Iron', aliases: ['iron', 'ferrous', 'ferrous sulfate', 'ferrous bisglycinate', 'ferrous fumarate', 'iron bisglycinate'] },
  { key: 'magnesium', name: 'Magnesium', short: 'Mg', aliases: ['magnesium', 'magnesium glycinate', 'magnesium bisglycinate', 'magnesium citrate', 'magnesium oxide', 'magnesium threonate', 'magnesium malate'] },
  { key: 'zinc', name: 'Zinc', short: 'Zinc', aliases: ['zinc', 'zinc picolinate', 'zinc citrate', 'zinc gluconate', 'zinc bisglycinate', 'zinc oxide'] },
  { key: 'selenium', name: 'Selenium', short: 'Selenium', aliases: ['selenium', 'selenomethionine', 'l-selenomethionine', 'sodium selenite', 'selenate'] },
  { key: 'copper', name: 'Copper', short: 'Copper', aliases: ['copper', 'cupric', 'copper bisglycinate', 'copper gluconate'] },
  { key: 'manganese', name: 'Manganese', short: 'Manganese', aliases: ['manganese', 'manganese bisglycinate', 'manganese gluconate'] },
  { key: 'chromium', name: 'Chromium', short: 'Chromium', aliases: ['chromium', 'chromium picolinate', 'chromium polynicotinate'] },
  { key: 'iodine', name: 'Iodine', short: 'Iodine', aliases: ['iodine', 'potassium iodide', 'kelp'] },
  { key: 'molybdenum', name: 'Molybdenum', short: 'Molybdenum', aliases: ['molybdenum', 'sodium molybdate', 'molybdenum glycinate'] },
  { key: 'potassium', name: 'Potassium', short: 'Potassium', aliases: ['potassium', 'potassium citrate', 'potassium chloride'] },
  { key: 'boron', name: 'Boron', short: 'Boron', aliases: ['boron', 'boron citrate', 'boron glycinate', 'calcium fructoborate', 'boric acid'] },
  { key: 'epa', name: 'EPA', short: 'EPA', aliases: ['epa', 'eicosapentaenoic acid'] },
  { key: 'dha', name: 'DHA', short: 'DHA', aliases: ['dha', 'docosahexaenoic acid'] },
  { key: 'omega_3', name: 'Omega-3 (total)', short: 'Omega-3', aliases: ['omega-3', 'omega 3', 'omega-3s', 'omega 3s', 'total omega-3', 'total omega-3s', 'total omega 3', 'omega-3 fatty acids', 'omega 3 fatty acids'] },
  { key: 'caffeine', name: 'Caffeine', short: 'Caffeine', aliases: ['caffeine', 'caffeine anhydrous'] },
  // Macro keys (D59), the same keys and names as food (src/food/nutrients.ts), so taken doses count in the day's totals.
  { key: 'energy_kcal', name: 'Calories', short: 'Calories', aliases: ['calories', 'calorie'] },
  { key: 'fat', name: 'Fat', short: 'Fat', aliases: ['total fat', 'fat', 'total lipid'] },
  { key: 'sat_fat', name: 'Saturated fat', short: 'Sat fat', aliases: ['saturated fat', 'sat fat'] },
  { key: 'cholesterol', name: 'Cholesterol', short: 'Cholesterol', aliases: ['cholesterol'] },
  { key: 'sodium', name: 'Sodium', short: 'Sodium', aliases: ['sodium'] },
  { key: 'carbs', name: 'Carbs', short: 'Carbs', aliases: ['total carbohydrate', 'total carbohydrates', 'carbohydrate', 'carbohydrates', 'carbs', 'total carbs'] },
  { key: 'fiber', name: 'Fiber', short: 'Fiber', aliases: ['dietary fiber', 'fiber', 'fibre', 'dietary fibre'] },
  { key: 'sugars', name: 'Sugars', short: 'Sugars', aliases: ['total sugars', 'sugars', 'sugar'] },
  { key: 'added_sugars', name: 'Added sugars', short: 'Added sugars', aliases: ['added sugars', 'added sugar', 'incl added sugars'] },
  { key: 'protein', name: 'Protein', short: 'Protein', aliases: ['protein'] },
];

/** The macro keys in the list above (food's macros; the rest are vitamins, minerals and others). */
export const MACRO_KEYS = new Set(['energy_kcal', 'fat', 'sat_fat', 'trans_fat', 'cholesterol', 'sodium', 'carbs', 'fiber', 'sugars', 'added_sugars', 'protein']);

export const UNITS: IngredientUnit[] = ['IU', 'mcg', 'mcg DFE', 'mg', 'g', 'kcal', 'CFU', 'other'];

export const BORON_KEY = 'boron';
export const BORON_WARNING = 'Contains boron — your plan says to avoid it (low SHBG).';

const BY_KEY = new Map(NUTRIENTS.map((n) => [n.key, n]));
export const nutrientByKey = (key: string | null | undefined) => (key ? BY_KEY.get(key) ?? null : null);

/** Lowercase, unify dashes/apostrophes, collapse spaces. */
export const normalizeName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[^a-z0-9\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b([bdk])[- ](\d{1,2})\b/g, '$1$2') // "B-12", "D 3" → "b12", "d3"
    .trim();

/** Every alias (and the name itself), longest first, so "vitamin k2" wins over "vitamin k". */
const ALIASES: { alias: string; key: string }[] = NUTRIENTS.flatMap((n) =>
  [...new Set([normalizeName(n.name), ...n.aliases.map(normalizeName)])].map((alias) => ({ alias, key: n.key })),
).sort((a, b) => b.alias.length - a.alias.length);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALIAS_RES = ALIASES.map((a) => ({ ...a, re: new RegExp(`(^|[^a-z0-9])${escape(a.alias).replace(/[- ]/g, '[- ]?')}(?![a-z0-9])`) }));

/**
 * The nutrient a piece of text names, or null. Matches whole words and the
 * longest alias first. "Vitamin D3 (as cholecalciferol)" → vitamin_d;
 * "Vitamin K2 (as MK-7)" → vitamin_k2.
 */
export function matchNutrient(text: string): { key: string; index: number; alias: string } | null {
  const t = normalizeName(text);
  if (!t) return null;
  let best: { key: string; index: number; alias: string } | null = null;
  for (const a of ALIAS_RES) {
    const m = a.re.exec(t);
    if (!m) continue;
    const index = m.index + m[1].length;
    // The earliest match wins (the name the line starts with); for the same
    // spot, the longest alias (list order).
    if (!best || index < best.index) best = { key: a.key, index, alias: a.alias };
  }
  return best;
}

/** Search for the picker: names and aliases containing the query. */
export function searchNutrients(query: string): Nutrient[] {
  const q = normalizeName(query);
  if (!q) return NUTRIENTS;
  return NUTRIENTS.filter((n) => normalizeName(n.name).includes(q) || n.aliases.some((a) => normalizeName(a).includes(q)));
}

export const hasBoron = (ings: Pick<Ingredient, 'key'>[] | undefined | null) => (ings ?? []).some((i) => i.key === BORON_KEY);

/** "5,000", "0.5", "1.2", whole numbers with thousands commas. */
export function formatAmount(n: number): string {
  if (!Number.isFinite(n)) return '';
  const r = Math.round(n * 1000) / 1000;
  return r.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

/** Compact text: "D3 5,000 IU" (listed) or "Ashwagandha 600 mg" (Other). */
export function ingredientText(i: Ingredient): string {
  const short = nutrientByKey(i.key)?.short ?? i.name;
  const unit = i.unit === 'other' ? '' : ` ${i.unit}`;
  const amount =
    i.unit === 'CFU' && i.amount >= 1e9 ? `${formatAmount(i.amount / 1e9)} billion` : i.unit === 'CFU' && i.amount >= 1e6 ? `${formatAmount(i.amount / 1e6)} million` : formatAmount(i.amount);
  return `${short} ${amount}${unit}`.trim();
}

/** "D3 5,000 IU · K2 100 mcg". */
export const ingredientsLine = (ings: Ingredient[] | undefined | null) => (ings ?? []).map(ingredientText).join(' · ');

/** The item's label: its strength, or (if blank) its ingredients. */
export const itemLabel = (item: Pick<SupplementItem, 'strength' | 'ingredients'>) => item.strength?.trim() || ingredientsLine(item.ingredients);

/** For CSV: "Vitamin D 5000 IU; Vitamin K2 100 mcg". */
export const ingredientsCsvText = (ings: Ingredient[] | undefined | null) =>
  (ings ?? []).map((i) => `${nutrientByKey(i.key)?.name ?? i.name} ${Math.round(i.amount * 1000) / 1000}${i.unit === 'other' ? '' : ` ${i.unit}`}`).join('; ');

let counter = 0;
export const newIngredientId = () => `ing-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** A listed nutrient, or "Other" with a typed name. */
export function makeIngredient(key: string | null, name: string, amount: number, unit: IngredientUnit, id = newIngredientId()): Ingredient {
  const n = nutrientByKey(key);
  return { id, key: n ? n.key : null, name: n ? n.name : name.trim(), amount, unit };
}

/** Moves one row up (-1) or down (+1). */
export function moveIngredient<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const j = index + dir;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[index], out[j]] = [out[j], out[index]];
  return out;
}

/** Same nutrient: same key, or (Other) same name ignoring case. */
export const sameNutrient = (a: Pick<Ingredient, 'key' | 'name'>, b: Pick<Ingredient, 'key' | 'name'>) =>
  a.key != null || b.key != null ? a.key === b.key : normalizeName(a.name) === normalizeName(b.name);

/** Rows in `incoming` that match one already in `existing`. */
export const duplicatesOf = (existing: Ingredient[], incoming: Ingredient[]) => incoming.filter((i) => existing.some((e) => sameNutrient(e, i)));

/** Merges reviewed rows into the item's list: 'replace' swaps duplicates in place, 'both' appends everything. */
export function mergeIngredients(existing: Ingredient[], incoming: Ingredient[], mode: 'replace' | 'both'): Ingredient[] {
  if (mode === 'both') return [...existing, ...incoming];
  const out = [...existing];
  for (const inc of incoming) {
    const i = out.findIndex((e) => sameNutrient(e, inc));
    if (i >= 0) out[i] = { ...inc, id: out[i].id };
    else out.push(inc);
  }
  return out;
}

// ---- editor drafts (amount as typed)
export interface IngredientDraft {
  id: string;
  key: string | null;
  name: string;
  amount: string;
  unit: IngredientUnit;
}

/** "5,000" → 5000; blank, zero or not a number → null. */
export function parseIngredientAmount(s: string): number | null {
  const t = s.trim().replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!/^\d*\.?\d+$/.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}

export const toIngredientDraft = (i: Ingredient): IngredientDraft => ({ ...i, amount: String(i.amount) });

export const blankIngredientDraft = (): IngredientDraft => ({ id: newIngredientId(), key: null, name: '', amount: '', unit: 'mg' });

/** A draft is complete with a nutrient (listed, or Other with a name) and an amount. */
export const draftOk = (d: IngredientDraft) => (d.key != null || d.name.trim() !== '') && parseIngredientAmount(d.amount) != null;

/** The drafts as stored rows, or null if any row is incomplete. Zero rows is fine. */
export function ingredientsFromDrafts(drafts: IngredientDraft[]): Ingredient[] | null {
  if (!drafts.every(draftOk)) return null;
  return drafts.map((d) => makeIngredient(d.key, d.name, parseIngredientAmount(d.amount)!, d.unit, d.id));
}
