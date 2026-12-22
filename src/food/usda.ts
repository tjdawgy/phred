// USDA FoodData Central (D49): search, food details, and the pure mapper from
// USDA JSON to Phred's nutrient keys. Called straight from the phone (CORS is
// open), with the key entered in Settings. Unmapped nutrients are left out,
// never guessed. Tested with recorded responses in food.test.ts.
import type { Food, Nutrients, Portion } from '../db';
import { canonicalBarcode } from '../barcode/barcode';
import { unitOf, type FoodUnit } from './nutrients';

export const USDA_BASE = 'https://api.nal.usda.gov/fdc/v1';
export const USDA_SIGNUP_URL = 'https://fdc.nal.usda.gov/api-key-signup';
export const GRAMS_PER_OZ = 28.349523125;
export const ML_PER_FL_OZ = 29.5735295625;

/** What a food is, without the library bookkeeping (uses, hidden, dates). */
export type FoodData = Pick<
  Food,
  'name' | 'brand' | 'kind' | 'fdcId' | 'usdaDataType' | 'basis' | 'servingGrams' | 'nutrients' | 'portions' | 'barcode' | 'source'
>;

/**
 * USDA nutrient ids → our keys. Each key lists ids in order of preference
 * (the first one present wins), e.g. plain Energy, then Atwater specific,
 * then Atwater general.
 */
const ID_MAP: Record<string, number[]> = {
  energy_kcal: [1008, 2048, 2047],
  protein: [1003],
  carbs: [1005, 1050], // by difference, else by summation
  fiber: [1079],
  sugars: [2000, 1063],
  added_sugars: [1235],
  fat: [1004, 1085],
  sat_fat: [1258],
  trans_fat: [1257],
  cholesterol: [1253],
  sodium: [1093],
  vitamin_a: [1106], // RAE (IU can't be converted without knowing the source)
  vitamin_c: [1162],
  vitamin_d: [1114, 1110], // µg, else IU ÷ 40
  vitamin_e: [1109], // alpha-tocopherol
  vitamin_k1: [1185], // phylloquinone
  vitamin_k2: [1183], // menaquinone-4
  thiamin: [1165],
  riboflavin: [1166],
  niacin: [1167],
  pantothenic_acid: [1170],
  vitamin_b6: [1175],
  biotin: [1176],
  folate: [1190, 1177], // DFE, else total folate (only when there's no added folic acid)
  vitamin_b12: [1178],
  choline: [1180],
  calcium: [1087],
  iron: [1089],
  magnesium: [1090],
  zinc: [1095],
  selenium: [1103],
  copper: [1098],
  manganese: [1101],
  chromium: [1096],
  iodine: [1100],
  molybdenum: [1102],
  potassium: [1092],
  epa: [1278],
  dha: [1272],
  caffeine: [1057],
};

/** One USDA nutrient value, from either the details or the search format. */
interface RawNutrient {
  id: number;
  unit: string;
  amount: number;
}

type Json = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** "G", "MG", "UG", "µg", "KCAL", "kJ", "IU" → g, mg, mcg, kcal, kj, iu. */
function normUnit(u: string): string {
  const t = u.trim().toLowerCase();
  if (t === 'ug' || t === 'µg' || t === 'μg' || t === 'mcg') return 'mcg';
  return t;
}

const MASS: Record<string, number> = { g: 1, mg: 1e-3, mcg: 1e-6 };

/** Converts to the key's unit, or null when the units don't convert (never guessed). */
function convert(amount: number, from: string, to: FoodUnit, id: number): number | null {
  if (from === to) return amount;
  if (MASS[from] != null && MASS[to] != null) return (amount * MASS[from]) / MASS[to];
  if (id === 1110 && from === 'iu' && to === 'mcg') return amount / 40; // vitamin D: 40 IU = 1 µg
  return null;
}

function rawNutrients(list: unknown): RawNutrient[] {
  if (!Array.isArray(list)) return [];
  const out: RawNutrient[] = [];
  for (const item of list as Json[]) {
    const nested = item.nutrient as Json | undefined;
    const id = num(nested?.id) ?? num(item.nutrientId);
    const amount = num(item.amount) ?? num(item.value);
    const unit = str(nested?.unitName) || str(item.unitName);
    if (id == null || amount == null || !unit) continue;
    out.push({ id, unit: normUnit(unit), amount });
  }
  return out;
}

/** USDA foodNutrients (details or search format) → our keys, in our units. */
export function mapNutrients(list: unknown): Nutrients {
  const raw = rawNutrients(list);
  const byId = new Map<number, RawNutrient>();
  for (const r of raw) if (!byId.has(r.id)) byId.set(r.id, r);
  const out: Nutrients = {};
  for (const [key, ids] of Object.entries(ID_MAP)) {
    const unit = unitOf(key)!;
    for (const id of ids) {
      const r = byId.get(id);
      if (!r) continue;
      // Total folate stands in for DFE only when nothing was fortified.
      if (key === 'folate' && id === 1177 && (byId.get(1186)?.amount ?? 0) > 0) continue;
      const v = convert(r.amount, r.unit, unit, id);
      if (v == null) continue;
      out[key] = v;
      break;
    }
  }
  return out;
}

/** Branded labelNutrients (per serving, as on the package) → our keys. */
const LABEL_MAP: Record<string, string> = {
  calories: 'energy_kcal',
  fat: 'fat',
  saturatedFat: 'sat_fat',
  transFat: 'trans_fat',
  cholesterol: 'cholesterol',
  sodium: 'sodium',
  carbohydrates: 'carbs',
  fiber: 'fiber',
  sugars: 'sugars',
  addedSugar: 'added_sugars',
  protein: 'protein',
  calcium: 'calcium', // mg
  iron: 'iron', // mg
  potassium: 'potassium', // mg
};

export function mapLabelNutrients(label: unknown): Nutrients {
  const out: Nutrients = {};
  if (!label || typeof label !== 'object') return out;
  for (const [name, key] of Object.entries(LABEL_MAP)) {
    const v = num(((label as Json)[name] as Json | undefined)?.value);
    if (v != null) out[key] = v;
  }
  return out;
}

/** "GREEK YOGURT" → "Greek Yogurt"; mixed case is left alone. */
export function tidyName(s: string): string {
  const t = s.replace(/\s*\(Includes foods for USDA's Food Distribution Program\)/i, '').replace(/\s+/g, ' ').trim();
  if (!/[A-Z]/.test(t) || t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[\s\-/(&])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
}

const tidyLabel = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t === t.toUpperCase() ? t.toLowerCase() : t;
};

const amountText = (n: number) => String(Math.round(n * 1000) / 1000);

/** The g and oz portions every food with known grams gets. */
export const GRAM_PORTIONS = (perServingGrams?: number | null): Portion[] =>
  perServingGrams === undefined
    ? [
        { label: 'g', grams: 1 },
        { label: 'oz', grams: GRAMS_PER_OZ },
      ]
    : perServingGrams
      ? [
          { label: 'g', grams: 1, servings: 1 / perServingGrams },
          { label: 'oz', grams: GRAMS_PER_OZ, servings: GRAMS_PER_OZ / perServingGrams },
        ]
      : [];

/** Foundation / SR Legacy / Survey (FNDDS) foodPortions → portions (RACC reference amounts are skipped). */
export function mapPortions(list: unknown): Portion[] {
  if (!Array.isArray(list)) return [];
  const rows = [...(list as Json[])].sort((a, b) => (num(a.sequenceNumber) ?? 0) - (num(b.sequenceNumber) ?? 0));
  const out: Portion[] = [];
  for (const p of rows) {
    const grams = num(p.gramWeight);
    if (grams == null || grams <= 0) continue;
    const amount = num(p.amount) ?? 1;
    const unit = str((p.measureUnit as Json | undefined)?.name);
    const modifier = str(p.modifier);
    const desc = str(p.portionDescription);
    if (unit === 'RACC' || desc === 'Quantity not specified') continue; // FNDDS's fallback amount isn't a real portion
    let label: string;
    if (desc) label = desc;
    else if (!unit || unit === 'undetermined') label = modifier ? `${amountText(amount)} ${modifier}` : '';
    else label = `${amountText(amount)} ${unit}${modifier ? ` ${modifier}` : ''}`;
    if (!label || out.some((o) => o.label === label)) continue;
    out.push({ label, grams });
  }
  return out;
}

/** Branded serving units: grams or milliliters (anything else is unknown). */
function servingUnit(u: string): 'g' | 'ml' | null {
  const t = u.trim().toLowerCase();
  if (t === 'g' || t === 'grm' || t === 'gm' || t === 'gram' || t === 'grams') return 'g';
  if (t === 'ml' || t === 'mlt' || t === 'milliliter' || t === 'milliliters') return 'ml';
  return null;
}

/** USDA food details JSON → a food (or null if it isn't one). */
export function mapUsdaFood(json: unknown): FoodData | null {
  if (!json || typeof json !== 'object') return null;
  const j = json as Json;
  const fdcId = num(j.fdcId);
  const description = str(j.description);
  if (fdcId == null || !description) return null;
  const dataType = str(j.dataType) || null;
  const per100 = mapNutrients(j.foodNutrients);
  const base = { name: tidyName(description), kind: 'usda' as const, fdcId, usdaDataType: dataType, barcode: canonicalBarcode(str(j.gtinUpc)), source: 'USDA' as const };

  if (dataType === 'Branded') {
    const brand = tidyName(str(j.brandName) || str(j.brandOwner)) || null;
    const size = num(j.servingSize);
    const unit = servingUnit(str(j.servingSizeUnit));
    if (size != null && size > 0 && unit) {
      const household = tidyLabel(str(j.householdServingFullText));
      const servingLabel = household && !/^\d+(\.\d+)?\s*(g|grm|ml|mlt|onz)?$/i.test(household) ? household : '1 serving';
      const nutrients: Nutrients = {};
      for (const [k, v] of Object.entries(per100)) nutrients[k] = (v * size) / 100;
      Object.assign(nutrients, mapLabelNutrients(j.labelNutrients)); // the package's own numbers win
      const grams = unit === 'g' ? size : null;
      const portions: Portion[] = [
        { label: `${servingLabel} (${amountText(size)} ${unit})`, grams, servings: 1 },
        ...(unit === 'g' ? GRAM_PORTIONS(size) : [{ label: 'fl oz', grams: null, servings: ML_PER_FL_OZ / size }]),
      ];
      return { ...base, brand, basis: 'perServing', servingGrams: grams, nutrients, portions };
    }
    return { ...base, brand, basis: 'per100g', servingGrams: null, nutrients: per100, portions: GRAM_PORTIONS() };
  }

  return { ...base, brand: null, basis: 'per100g', servingGrams: null, nutrients: per100, portions: [...mapPortions(j.foodPortions), ...GRAM_PORTIONS()] };
}

// ---- search results
export interface UsdaHit {
  fdcId: number;
  name: string;
  brand: string | null;
  dataType: string;
  /** One short line: "52 kcal per 100 g" or "190 kcal per serving (42 g)". */
  detail: string;
}

export function mapSearchHit(item: unknown): UsdaHit | null {
  if (!item || typeof item !== 'object') return null;
  const j = item as Json;
  const fdcId = num(j.fdcId);
  const description = str(j.description);
  if (fdcId == null || !description) return null;
  const dataType = str(j.dataType);
  const kcal = mapNutrients(j.foodNutrients).energy_kcal;
  const size = num(j.servingSize);
  const unit = servingUnit(str(j.servingSizeUnit));
  let detail: string;
  if (dataType === 'Branded' && size && unit) {
    const serving = `${amountText(size)} ${unit}`;
    detail = kcal != null ? `${Math.round((kcal * size) / 100)} kcal per serving (${serving})` : `Serving ${serving}`;
  } else detail = kcal != null ? `${Math.round(kcal)} kcal per 100 g` : 'Per 100 g';
  return {
    fdcId,
    name: tidyName(description),
    brand: dataType === 'Branded' ? tidyName(str(j.brandName) || str(j.brandOwner)) || null : null,
    dataType,
    detail,
  };
}

export const mapSearchHits = (json: unknown): UsdaHit[] =>
  Array.isArray((json as Json | null)?.foods) ? ((json as Json).foods as unknown[]).map(mapSearchHit).filter((h): h is UsdaHit => h != null) : [];

// ---- calls
export type UsdaErrorKind = 'offline' | 'key' | 'limit' | 'other';

export class UsdaError extends Error {
  constructor(
    message: string,
    public kind: UsdaErrorKind,
  ) {
    super(message);
  }
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export const RETRY_DELAY_MS = 500;

/** A USDA call, tried once more after a short pause when the network or USDA's server fails (not for a refused key or the rate limit). */
export async function fetchWithRetry(url: string, fetchFn: FetchFn, init?: RequestInit): Promise<Response> {
  try {
    const res = await fetchFn(url, init);
    if (res.status !== 400 && res.status < 500) return res;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }
  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  init?.signal?.throwIfAborted();
  return fetchFn(url, init);
}

async function getJson(url: string, fetchFn: FetchFn, signal?: AbortSignal, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchWithRetry(url, fetchFn, { ...init, signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new UsdaError("Can't reach USDA (offline?).", 'offline');
  }
  if (res.status === 401 || res.status === 403) throw new UsdaError('USDA refused the API key. Check it in Settings.', 'key');
  if (res.status === 429) throw new UsdaError('Too many USDA requests for this key. Try again in a while.', 'limit');
  if (!res.ok) throw new UsdaError(`USDA answered ${res.status}.`, 'other');
  try {
    return await res.json();
  } catch {
    throw new UsdaError('USDA sent an unreadable answer.', 'other');
  }
}

const keyParam = (key: string) => `api_key=${encodeURIComponent(key.trim())}`;

export const WHOLE_TYPES = 'Foundation,SR Legacy';
export const BRANDED_TYPES = 'Branded';
/** Home-recipe mixed dishes, shown as "Dish" (D72). */
export const DISH_TYPE = 'Survey (FNDDS)';

/**
 * Typed text → a query USDA accepts. Its search reads the text as search syntax and answers 400
 * to things like "1/2 cup", "egg!", "rice (" or a lone "AND" (checked Dec 22 2026, GET and POST),
 * so those characters become spaces and the operator words lowercase. '' = nothing left to search.
 */
export function cleanQuery(text: string): string {
  return text
    .replace(/[!(){}[\]^"~*?:\\/]|&&|\|\|/g, ' ')
    .replace(/(^|\s)[+-]+(?=\S)/g, '$1') // "-egg" would mean "without egg"
    .replace(/\b(AND|OR|NOT)\b/g, (w) => w.toLowerCase())
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * One search. Always a POST with a JSON body: in a GET address USDA's server answers 400 at
 * random when there are parentheses or quotes in it (as in "Survey (FNDDS)").
 */
async function searchType(query: string, key: string, dataType: string[], pageSize: number, fetchFn: FetchFn, signal?: AbortSignal): Promise<UsdaHit[]> {
  return mapSearchHits(
    await getJson(`${USDA_BASE}/foods/search?${keyParam(key)}`, fetchFn, signal, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, dataType, pageSize }),
    }),
  );
}

export type UsdaPart = 'whole' | 'dish' | 'branded';
/** A part of the search that didn't load, and why. */
export interface UsdaFailure {
  part: UsdaPart;
  message: string;
}

export interface UsdaSearch {
  whole: UsdaHit[];
  dishes: UsdaHit[];
  branded: UsdaHit[];
  /** The parts that failed (after a retry) while another part loaded. */
  failed: UsdaFailure[];
}

/**
 * Three searches at once: whole foods (Foundation + SR Legacy), Dishes and Branded. A part that
 * fails never hides the others; it throws only when all three failed.
 */
export async function searchUsda(
  query: string,
  key: string,
  opts: { fetchFn?: FetchFn; signal?: AbortSignal; pageSize?: number } = {},
): Promise<UsdaSearch> {
  const fetchFn = opts.fetchFn ?? ((u, i) => fetch(u, i));
  const q = cleanQuery(query);
  if (!q) return { whole: [], dishes: [], branded: [], failed: [] };
  const parts: [UsdaPart, string[]][] = [
    ['whole', WHOLE_TYPES.split(',')],
    ['dish', [DISH_TYPE]],
    ['branded', [BRANDED_TYPES]],
  ];
  const errors: unknown[] = [];
  const failed: UsdaFailure[] = [];
  const [whole, dishes, branded] = await Promise.all(
    parts.map(([part, types]) =>
      searchType(q, key, types, opts.pageSize ?? 15, fetchFn, opts.signal).catch((err: unknown) => {
        if ((err as Error)?.name === 'AbortError') throw err;
        errors.push(err);
        failed.push({ part, message: err instanceof Error ? err.message : String(err) });
        return [] as UsdaHit[];
      }),
    ),
  );
  if (failed.length === parts.length) throw errors[0];
  return { whole, dishes, branded, failed };
}

/** One food's full details, mapped. */
export async function fetchUsdaFood(fdcId: number, key: string, fetchFn: FetchFn = (u, i) => fetch(u, i)): Promise<FoodData> {
  const food = mapUsdaFood(await getJson(`${USDA_BASE}/food/${fdcId}?${keyParam(key)}`, fetchFn));
  if (!food) throw new UsdaError('USDA sent a food Phred couldn’t read.', 'other');
  return food;
}

/** Settings "Test": one tiny search. Returns null when the key works, else a message. */
export async function testUsdaKey(key: string, fetchFn: FetchFn = (u, i) => fetch(u, i)): Promise<string | null> {
  if (!key.trim()) return 'Enter a key first.';
  try {
    await searchType('apple', key, WHOLE_TYPES.split(','), 1, fetchFn);
    return null;
  } catch (err) {
    return err instanceof UsdaError ? err.message : String(err);
  }
}
