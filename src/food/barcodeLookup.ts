// Food barcode lookup (D67, D68): your food library first (by saved barcode,
// works offline), then USDA Branded by GTIN, then Open Food Facts (read-only,
// no account). A USDA or Open Food Facts result becomes a draft for the review
// screen (Create food, prefilled); nothing is saved until you save it there.
// Pure mappers + injectable fetch; tested in foodscan.test.ts.
import type { Food, HealthDB, Nutrients, Portion } from '../db';
import { canonicalBarcode, formatBarcode, type Barcode } from '../barcode/barcode';
import { fmtNutrient, foodNutrient, unitOf } from './nutrients';
import { fetchUsdaFood, GRAM_PORTIONS, ML_PER_FL_OZ, UsdaError, USDA_BASE, fetchWithRetry, type FetchFn, type FoodData } from './usda';

// ---- drafts (what the review screen shows)
export type DraftSource = 'USDA' | 'Open Food Facts';

/** A food to review before it's saved: per serving, like Create food's form. */
export interface FoodDraft {
  name: string;
  brand: string;
  /** Household measure, e.g. "2/3 cup", "1 can (355 ml)" (an ml size stays in the label: drinks read it). */
  servingLabel: string;
  servingGrams: number | null;
  /** Milliliters in one serving, when the source gives ml (adds a "fl oz" portion). */
  servingMl: number | null;
  /** Per serving, in each key's food unit. */
  nutrients: Nutrients;
  barcode: string | null;
  origin: { source: DraftSource; product: string; fdcId: number | null; usdaDataType: string | null } | null;
  /** Things left out on purpose ("Vitamin A in IU: not converted"). */
  notes: string[];
  /** Open Food Facts lists it per 100 ml or sells it by volume, so a "gram" serving is really ml (D85: drinks only). */
  liquid?: boolean;
  /** The whole package in ml, when Open Food Facts gives it (a hint only). */
  packageMl?: number | null;
}

/** A reviewed food's portions: its serving, then g and oz (grams known) or fl oz (ml known). */
export const servingPortions = (label: string, grams: number | null, ml: number | null): Portion[] => [
  { label, grams, servings: 1 },
  ...(grams ? GRAM_PORTIONS(grams) : ml ? [{ label: 'fl oz', grams: null, servings: ML_PER_FL_OZ / ml }] : []),
];

/** A draft as a food to save, exactly as reviewed. */
export function foodFromDraft(d: FoodDraft): FoodData {
  return {
    name: d.name.trim(),
    brand: d.brand.trim() || null,
    kind: d.origin?.source === 'USDA' ? 'usda' : 'custom',
    fdcId: d.origin?.fdcId ?? null,
    usdaDataType: d.origin?.usdaDataType ?? null,
    basis: 'perServing',
    servingGrams: d.servingGrams,
    nutrients: d.nutrients,
    portions: servingPortions(d.servingLabel.trim() || '1 serving', d.servingGrams, d.servingMl),
    barcode: d.barcode,
    source: d.origin?.source ?? 'manual',
  };
}

export interface Candidate {
  id: string;
  source: DraftSource;
  name: string;
  brand: string;
  /** "1 bar (42 g) · 190 kcal". */
  detail: string;
  draft: FoodDraft;
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const GRAM_SUFFIX = /\s*\(\s*\d+(?:\.\d+)?\s*(?:g|grm|gram|grams)\s*\)\s*$/i;

/** A USDA food (details) → a per-serving draft. Per-100 g foods get a "100 g" serving. */
export function draftFromUsda(f: FoodData, barcode: string | null): FoodDraft {
  const origin = { source: 'USDA' as const, product: [f.brand, f.name].filter(Boolean).join(' · '), fdcId: f.fdcId, usdaDataType: f.usdaDataType };
  const base = { name: f.name, brand: f.brand ?? '', barcode, origin, notes: [] as string[] };
  const serving = f.portions.find((p) => p.servings === 1);
  if (f.basis === 'perServing' && serving) {
    const ml = /\((\d+(?:\.\d+)?)\s*ml\)/i.exec(serving.label);
    return {
      ...base,
      servingLabel: serving.label.replace(GRAM_SUFFIX, '') || '1 serving',
      servingGrams: f.servingGrams,
      servingMl: ml ? Number(ml[1]) : null,
      nutrients: { ...f.nutrients },
    };
  }
  return { ...base, servingLabel: '100 g', servingGrams: 100, servingMl: null, nutrients: { ...f.nutrients } };
}

export function candidateDetail(d: FoodDraft): string {
  const size = d.servingGrams != null && !/\(\s*\d/.test(d.servingLabel) ? `${d.servingLabel} (${fmtNutrient(d.servingGrams, 'g')} g)` : d.servingLabel;
  const kcal = d.nutrients.energy_kcal;
  return [size, kcal != null ? `${Math.round(kcal)} kcal` : null].filter(Boolean).join(' · ');
}

const candidate = (id: string, d: FoodDraft): Candidate => ({ id, source: d.origin!.source, name: d.name, brand: d.brand, detail: candidateDetail(d), draft: d });

// ---- USDA Branded by GTIN
/**
 * The ways USDA may have stored a code: UPC-A (12 digits), its EAN-13 /
 * GTIN-13 form (leading 0) and GTIN-14 (two leading zeros). EAN-13 and EAN-8
 * codes: as is, and with leading zeros to 14 digits.
 */
export function gtinQueries(b: Barcode): string[] {
  const out = [b.code];
  if (b.gtin13 && b.gtin13 !== b.code) out.push(b.gtin13);
  out.push(b.code.padStart(14, '0'));
  return [...new Set(out)];
}

export const USDA_MAX_DETAILS = 5;

type Json = Record<string, unknown>;

/** Branded search for the code; keeps only hits whose gtinUpc normalizes to it. Returns fdcIds, newest first. */
export async function usdaIdsForBarcode(b: Barcode, key: string, fetchFn: FetchFn): Promise<number[]> {
  for (const q of gtinQueries(b)) {
    const url = `${USDA_BASE}/foods/search?api_key=${encodeURIComponent(key.trim())}&query=${q}&dataType=Branded&pageSize=25`;
    const json = (await getJson(url, (u, i) => fetchWithRetry(u, fetchFn, i), 'USDA')) as Json;
    const foods = Array.isArray(json?.foods) ? (json.foods as Json[]) : [];
    const hits = foods
      .filter((f) => typeof f.fdcId === 'number' && canonicalBarcode(String(f.gtinUpc ?? '')) === b.code)
      .sort((a, c) => String(c.publishedDate ?? c.modifiedDate ?? '').localeCompare(String(a.publishedDate ?? a.modifiedDate ?? '')));
    if (hits.length) return [...new Set(hits.map((h) => h.fdcId as number))];
  }
  return [];
}

// ---- Open Food Facts
export const OFF_BASE = 'https://world.openfoodfacts.org/api/v2/product';
/** Only the fields we read (OFF asks apps to request what they need). */
export const OFF_FIELDS = 'code,product_name,product_name_en,generic_name,brands,serving_size,serving_quantity,serving_quantity_unit,nutrition_data_per,product_quantity,product_quantity_unit,nutriments';
/**
 * OFF's API rules: read-only calls need no account but must name the app.
 * Browsers can't set User-Agent, so the app sends X-User-Agent (OFF's CORS
 * allows it, checked Dec 20 2026: Access-Control-Allow-Origin *) and the
 * app_name / app_version parameters. One call per scan, far under the 100
 * product reads a minute OFF allows.
 */
export const OFF_HEADERS = { 'X-User-Agent': 'Phred/1.0 (personal app)' };
export const offUrl = (b: Barcode) => `${OFF_BASE}/${b.gtin13 ?? b.code}.json?fields=${OFF_FIELDS}&app_name=Phred&app_version=1`;

/** OFF nutriment names → our keys. Mass values arrive in grams (`_100g` / `_serving`). */
const OFF_MAP: Record<string, string> = {
  'energy-kcal': 'energy_kcal',
  fat: 'fat',
  'saturated-fat': 'sat_fat',
  'trans-fat': 'trans_fat',
  cholesterol: 'cholesterol',
  sodium: 'sodium',
  carbohydrates: 'carbs',
  fiber: 'fiber',
  sugars: 'sugars',
  'added-sugars': 'added_sugars',
  proteins: 'protein',
  'vitamin-a': 'vitamin_a',
  'vitamin-c': 'vitamin_c',
  'vitamin-d': 'vitamin_d',
  'vitamin-e': 'vitamin_e',
  'vitamin-b1': 'thiamin',
  'vitamin-b2': 'riboflavin',
  'vitamin-pp': 'niacin',
  'pantothenic-acid': 'pantothenic_acid',
  'vitamin-b6': 'vitamin_b6',
  biotin: 'biotin',
  'vitamin-b12': 'vitamin_b12',
  choline: 'choline',
  calcium: 'calcium',
  iron: 'iron',
  magnesium: 'magnesium',
  zinc: 'zinc',
  selenium: 'selenium',
  copper: 'copper',
  manganese: 'manganese',
  chromium: 'chromium',
  iodine: 'iodine',
  molybdenum: 'molybdenum',
  potassium: 'potassium',
  caffeine: 'caffeine',
};
/** Never taken from OFF (the label's unit can't be told: K1 vs K2, folate vs DFE). */
const OFF_SKIPPED: Record<string, string> = { 'vitamin-k': 'Vitamin K (K1 or K2 not given)', folates: 'Folate (DFE not given)', 'vitamin-b9': 'Folate (DFE not given)' };
const G_TO: Record<string, number> = { g: 1, mg: 1e3, mcg: 1e6 };
const MACRO_KEYS = new Set(['energy_kcal', 'fat', 'sat_fat', 'trans_fat', 'cholesterol', 'sodium', 'carbs', 'fiber', 'sugars', 'added_sugars', 'protein']);
const MASS_UNITS = new Set(['g', 'mg', 'µg', 'μg', 'mcg', 'ug']);

const numOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** "Coca-Cola, Coca Cola" → "Coca-Cola". */
const firstBrand = (s: unknown) => (typeof s === 'string' ? s.split(',')[0].trim() : '');

/** An OFF product (the v2 reply) → a per-serving draft, or null when it has no usable name or nutrition. */
export function mapOffProduct(json: unknown, barcode: string | null): FoodDraft | null {
  const j = json as Json | null;
  if (!j || typeof j !== 'object' || numOf(j.status) !== 1) return null;
  const p = j.product as Json | undefined;
  if (!p) return null;
  const name = String(p.product_name_en || p.product_name || p.generic_name || '').trim();
  const n = (p.nutriments ?? {}) as Json;
  const qty = numOf(p.serving_quantity);
  const qtyUnit = String(p.serving_quantity_unit ?? '').toLowerCase();
  const sizeText = String(p.serving_size ?? '').trim();
  const isMl = qtyUnit === 'ml' || (!qtyUnit && /\bml\b/i.test(sizeText) && !/\bg\b/i.test(sizeText));
  const hasServing = qty != null && qty > 0;

  const notes: string[] = [];
  const nutrients: Nutrients = {};
  for (const [off, key] of Object.entries(OFF_MAP)) {
    const unit = unitOf(key)!;
    // Vitamins and minerals: only when the label's own unit was a mass (never IU or %).
    if (!MACRO_KEYS.has(key) && n[`${off}_unit`] != null && !MASS_UNITS.has(String(n[`${off}_unit`]))) {
      if (n[`${off}_100g`] != null || n[`${off}_serving`] != null) notes.push(`${foodNutrient(key)?.name ?? key} given in ${String(n[`${off}_unit`])}: not converted`);
      continue;
    }
    let v = numOf(n[`${off}_serving`]);
    if (v == null && hasServing) {
      const per100 = numOf(n[`${off}_100g`]);
      if (per100 != null) v = (per100 * qty!) / 100;
    }
    if (v == null && !hasServing) v = numOf(n[`${off}_100g`]);
    if (v == null || v < 0) continue;
    nutrients[key] = unit === 'kcal' ? round(v, 1) : round(v * G_TO[unit], 3);
  }
  if (nutrients.energy_kcal == null) {
    // Energy in kJ only: 4.184 kJ = 1 kcal (exact by definition).
    const kj = numOf(n['energy-kj_serving']) ?? (hasServing ? (numOf(n['energy-kj_100g']) ?? NaN) * (qty! / 100) : numOf(n['energy-kj_100g']));
    if (kj != null && Number.isFinite(kj)) nutrients.energy_kcal = round(kj / 4.184, 1);
  }
  if (!hasServing && sizeText) notes.push(`Package serving: ${sizeText} (no weight given, so this is per ${isMl ? '100 ml' : '100 g'})`);
  for (const [off, why] of Object.entries(OFF_SKIPPED)) if (n[`${off}_100g`] != null || n[`${off}_serving`] != null) notes.push(`${why}: not taken`);
  if (!name || Object.keys(nutrients).length === 0) return null;

  const brand = firstBrand(p.brands);
  let servingLabel: string;
  let servingGrams: number | null = null;
  let servingMl: number | null = null;
  if (hasServing) {
    const household = sizeText.replace(GRAM_SUFFIX, '').trim();
    if (isMl) {
      servingMl = round(qty!, 1);
      servingLabel = /ml/i.test(household) ? household : `${household || '1 serving'} (${servingMl} ml)`;
    } else {
      servingGrams = round(qty!, 1);
      servingLabel = household && !/^\d+(\.\d+)?\s*g$/i.test(household) ? household : '1 serving';
    }
  } else {
    servingLabel = isMl ? '100 ml' : '100 g';
    if (isMl) servingMl = 100;
    else servingGrams = 100;
  }
  const byVolume = String(p.product_quantity_unit ?? '').toLowerCase() === 'ml';
  const packageMl = byVolume ? numOf(p.product_quantity) : null;
  return {
    name,
    brand,
    ...(isMl || byVolume || p.nutrition_data_per === '100ml' ? { liquid: true } : {}),
    ...(packageMl ? { packageMl } : {}),
    servingLabel,
    servingGrams,
    servingMl,
    nutrients,
    barcode,
    origin: { source: 'Open Food Facts', product: [brand, name].filter(Boolean).join(' · '), fdcId: null, usdaDataType: null },
    notes: [...new Set(notes)],
  };
}

// ---- calls
export class LookupError extends Error {
  constructor(
    message: string,
    public offline: boolean,
  ) {
    super(message);
  }
}

async function getJson(url: string, fetchFn: FetchFn, who: string, notFoundOk = false, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch {
    throw new LookupError(`Couldn't reach ${who}.`, true);
  }
  if (notFoundOk && res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw new LookupError(who === 'USDA' ? 'USDA refused the API key. Check it in Settings.' : `${who} refused the request.`, false);
  if (res.status === 429) throw new LookupError(`Too many ${who} requests. Try again in a minute.`, false);
  if (!res.ok) throw new LookupError(`${who} answered ${res.status}.`, false);
  try {
    return await res.json();
  } catch {
    throw new LookupError(`${who} sent an unreadable answer.`, false);
  }
}

export async function searchOff(b: Barcode, fetchFn: FetchFn): Promise<FoodDraft | null> {
  const json = await getJson(offUrl(b), fetchFn, 'Open Food Facts', true, { headers: OFF_HEADERS });
  return json ? mapOffProduct(json, b.code) : null;
}

// ---- the lookup
export type FoodLookup =
  /** Saved foods with this barcode: straight to the amount step. */
  | { kind: 'library'; foods: Food[] }
  /** A USDA food already in the library (logged from search) got this barcode: straight to the amount step. */
  | { kind: 'known'; food: Food }
  | { kind: 'found'; candidates: Candidate[]; notes: string[] }
  | { kind: 'notFound'; notes: string[] }
  | { kind: 'error'; message: string; offline: boolean; notes: string[] };

export const FOOD_OFFLINE_TEXT = "You're offline, and none of your foods has this barcode. Try again when online, or create the food (Scan label reads its Nutrition Facts).";
export const FOOD_NOT_FOUND_TEXT = 'Not found in USDA or Open Food Facts. Create the food: Scan label reads its Nutrition Facts.';
export const NO_KEY_NOTE = 'No USDA API key in Settings: USDA was skipped.';

export async function foodsWithBarcode(db: HealthDB, b: Barcode): Promise<Food[]> {
  return db.foods.where('barcode').equals(b.code).toArray();
}

/** Library → USDA Branded (needs the key) → Open Food Facts. The first source with a match wins. */
export async function lookupFoodBarcode(
  db: HealthDB,
  b: Barcode,
  opts: { key: string; online?: boolean; fetch?: FetchFn; skipLibrary?: boolean },
): Promise<FoodLookup> {
  if (!opts.skipLibrary) {
    const foods = await foodsWithBarcode(db, b);
    if (foods.length) return { kind: 'library', foods };
  }
  const notes: string[] = [];
  const online = opts.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  if (!online) return { kind: 'error', message: FOOD_OFFLINE_TEXT, offline: true, notes };
  const fetchFn: FetchFn = opts.fetch ?? ((u, i) => fetch(u, i));
  let usdaFailed: LookupError | null = null;

  if (opts.key.trim()) {
    try {
      const ids = await usdaIdsForBarcode(b, opts.key, fetchFn);
      if (ids.length) {
        // Already in the library (logged from search, before it had a barcode)? Use that.
        for (const id of ids) {
          const known = await db.foods.where('fdcId').equals(id).first();
          if (known) {
            await db.foods.update(known.id!, { barcode: b.code });
            return { kind: 'known', food: { ...known, barcode: b.code } };
          }
        }
        const found: Candidate[] = [];
        for (const id of ids.slice(0, USDA_MAX_DETAILS)) {
          const f = await fetchUsdaFood(id, opts.key, fetchFn);
          found.push(candidate(`usda-${id}`, draftFromUsda(f, b.code)));
        }
        return { kind: 'found', candidates: found, notes };
      }
    } catch (err) {
      if (err instanceof LookupError) usdaFailed = err;
      else if (err instanceof UsdaError) usdaFailed = new LookupError(err.message, err.kind === 'offline');
      else throw err;
      notes.push(`USDA: ${usdaFailed.message}`);
    }
  } else notes.push(NO_KEY_NOTE);

  try {
    const off = await searchOff(b, fetchFn);
    if (off) return { kind: 'found', candidates: [candidate(`off-${b.code}`, off)], notes };
  } catch (err) {
    if (!(err instanceof LookupError)) throw err;
    const offline = err.offline && (usdaFailed?.offline ?? true);
    return { kind: 'error', message: offline ? "Couldn't reach USDA or Open Food Facts. Try again, or create the food." : err.message, offline, notes };
  }
  if (usdaFailed) return { kind: 'error', message: usdaFailed.message, offline: usdaFailed.offline, notes };
  return { kind: 'notFound', notes };
}

/** "Barcode 0 49000 02891 1". */
export const barcodeLine = (code: string) => `Barcode ${formatBarcode(code)}`;
