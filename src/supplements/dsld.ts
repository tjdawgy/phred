// Supplement barcode lookup (D67): your own items first (works offline), then
// the NIH Dietary Supplement Label Database (DSLD, no key, CORS open), called
// straight from the phone. A DSLD label is mapped to the same rows the label
// reader proposes (src/labels/parseLabel.ts), so it goes through the same
// "Check the label" review before anything is saved. Ingredients that aren't
// on our nutrient list (D47) go to "Not recognized", never guessed.
// Tested with recorded DSLD replies in dsld.test.ts.
import type { HealthDB, IngredientUnit, SupplementItem } from '../db';
import { formatBarcode, normalizeBarcode, type Barcode } from '../barcode/barcode';
import type { ParsedLabel, ProposedRow } from '../labels/parseLabel';
import { formatAmount, matchNutrient, normalizeName, nutrientByKey } from './ingredients';

export const DSLD_BASE = 'https://api.ods.od.nih.gov/dsld/v9';
/** How many search hits are opened to check their UPC. */
export const DSLD_MAX_LABELS = 10;

// ---- DSLD JSON (only the parts we read)
export interface DsldQuantity {
  servingSizeOrder?: number;
  servingSizeQuantity?: number;
  operator?: string | null;
  quantity?: number | null;
  unit?: string | null;
}

export interface DsldRow {
  name: string;
  category?: string | null;
  ingredientGroup?: string | null;
  notes?: string | null;
  quantity?: DsldQuantity[] | null;
  nestedRows?: DsldRow[] | null;
  forms?: { name?: string | null }[] | null;
}

export interface DsldLabel {
  id: number | string;
  fullName?: string | null;
  brandName?: string | null;
  upcSku?: string | null;
  entryDate?: string | null;
  offMarket?: number | boolean | null;
  physicalState?: { langualCodeDescription?: string | null } | null;
  servingSizes?: { order?: number; minQuantity?: number | null; maxQuantity?: number | null; unit?: string | null }[] | null;
  netContents?: { display?: string | null }[] | null;
  ingredientRows?: DsldRow[] | null;
}

/** One DSLD product, ready for the review screen. */
export interface DsldProduct {
  id: string;
  name: string;
  brand: string;
  upc: string; // as DSLD prints it
  /** Units in the label's serving (row amounts are for this many). */
  servingCount: number;
  servingWord: string; // "capsules", "softgels"…
  /** For the item's Unit field: "capsule", "softgel", "tablet"… */
  unitWord: string;
  netContents: string; // "60 Capsule(s)"
  entryDate: string;
  offMarket: boolean;
  parsed: ParsedLabel;
}

// ---- units
/** A DSLD unit → our unit and a multiplier, or null when it can't be used (e.g. "NP" = not present). */
export function dsldUnit(unit: string | null | undefined): { unit: IngredientUnit; factor: number } | null {
  const u = (unit ?? '').trim().toLowerCase().replace(/µg|μg|ug\b/g, 'mcg');
  if (!u) return null;
  if (/^mcg\s*dfe$/.test(u)) return { unit: 'mcg DFE', factor: 1 };
  // mcg RAE (vitamin A) is food's own vitamin A unit; "mcg" here means the same.
  if (/^mcg(\s*rae)?$/.test(u)) return { unit: 'mcg', factor: 1 };
  // mg NE (niacin equivalents), mg AT / alpha-TE (vitamin E): food's units are mg of the same.
  if (/^mg(\s*(ne|at|a-?te|alpha[- ]?te|α-?te))?$/.test(u)) return { unit: 'mg', factor: 1 };
  if (/^(g|gram\(s\)|grams?)$/.test(u)) return { unit: 'g', factor: 1 };
  if (/^(kcal|calorie\(s\)|calories?|kilocalorie\(s\)|kilocalories?)$/.test(u)) return { unit: 'kcal', factor: 1 };
  if (u === 'iu' || u === 'i.u.') return { unit: 'IU', factor: 1 };
  const cfu = /^(billion|million)?\s*(cfu|cfu\(s\)|cfus|viable cells?|live cultures?)$/.exec(u);
  if (cfu) return { unit: 'CFU', factor: cfu[1] === 'billion' ? 1e9 : cfu[1] === 'million' ? 1e6 : 1 };
  return null;
}

/** "Capsule(s)" → "capsules", "Gummy(ies)" → "gummies", "Veggie Capsule(s)" → "veggie capsules". */
export function servingWordOf(unit: string | null | undefined, count: number): string {
  const u = (unit ?? '').trim().toLowerCase();
  if (!u) return '';
  const plural = u.replace(/y\(ies\)$/, 'ies').replace(/\(ies\)$/, 'ies').replace(/\(es\)$/, 'es').replace(/\(s\)$/, 's');
  const single = u.replace(/\((s|es|ies)\)$/, '');
  return count === 1 ? single : plural;
}

/** The item's unit word from the serving unit: the last word, singular ("Veggie Capsule(s)" → "capsule"). */
export function unitWordOf(unit: string | null | undefined): string {
  const single = servingWordOf(unit, 1);
  const last = single.split(/\s+/).pop() ?? '';
  return last;
}

// ---- rows
const MK = /menaquinone|\bmk\s*[-=_.:]?\s*[47]\b/i;
const NEVER_MATCHED = new Set(['blend', 'botanical']);
const GROUP_OK = new Set(['vitamin', 'mineral', 'fatty acid']);

/**
 * The nutrient key a DSLD row names, or null. The name must START with the
 * nutrient ("Boron Glycinate" yes; "Trans Fat" is not Fat), sub-parts are
 * not their parent ("Calories from Fat" under Calories), and blends and
 * botanicals are never matched. A name that doesn't match may still be a
 * vitamin or mineral by its DSLD group ("Ester-C" → Vitamin C).
 */
export function dsldRowKey(row: DsldRow, parentKey: string | null = null): string | null {
  if (NEVER_MATCHED.has((row.category ?? '').toLowerCase())) return null;
  const head = row.name.split('(')[0];
  if (/\bfrom\b/i.test(head)) return null;
  const byName = matchStart(head);
  const byGroup = !byName && GROUP_OK.has((row.category ?? '').toLowerCase()) && row.ingredientGroup ? matchStart(row.ingredientGroup.split('(')[0]) : null;
  const m = byName ?? byGroup;
  if (!m) return null;
  let key = m.key;
  if (key === 'vitamin_k1' && /^vit(amin)? k$/.test(m.alias)) {
    const about = [row.name, row.notes ?? '', row.ingredientGroup ?? '', ...(row.forms ?? []).map((f) => f.name ?? '')].join(' ');
    if (MK.test(about) || /\bk\s*2\b/i.test(about)) key = 'vitamin_k2';
  }
  if (key === parentKey) return null;
  return key;
}

function matchStart(text: string) {
  const m = matchNutrient(text);
  return m && m.index === 0 ? m : null;
}

/** The label's name is the nutrient's own name or one of its aliases ("Thiamine", "Total Carbohydrates"). */
function knownNameOf(key: string, label: string): boolean {
  const n = nutrientByKey(key);
  if (!n) return false;
  const l = normalizeName(label);
  return [n.name, n.name.split('(')[0], ...n.aliases].some((a) => normalizeName(a) === l);
}

/** The quantity for the label's first serving size. */
const firstQuantity = (row: DsldRow): DsldQuantity | null => row.quantity?.find((q) => (q.servingSizeOrder ?? 1) === 1) ?? row.quantity?.[0] ?? null;

/**
 * Maps a DSLD label to proposed rows. Amounts are per label serving
 * (`servingCount` units), like the label parser's; the review divides them
 * per one unit. Rows with a zero amount are left out (they add nothing).
 */
export function mapDsldLabel(label: DsldLabel): DsldProduct {
  const serving = label.servingSizes?.find((s) => (s.order ?? 1) === 1) ?? label.servingSizes?.[0] ?? null;
  const servingCount = serving?.minQuantity && serving.minQuantity > 0 ? serving.minQuantity : 1;
  const rows: ProposedRow[] = [];
  const unrecognized: string[] = [];

  const walk = (list: DsldRow[] | null | undefined, parentKey: string | null) => {
    for (const r of list ?? []) {
      const key = dsldRowKey(r, parentKey);
      const q = firstQuantity(r);
      const unit = dsldUnit(q?.unit);
      const qty = typeof q?.quantity === 'number' ? q.quantity : null;
      const perServing = q?.servingSizeQuantity && q.servingSizeQuantity > 0 ? q.servingSizeQuantity : servingCount;
      const op = (q?.operator ?? '=').trim();
      const exact = op === '=' || op === '';
      const label = r.name.trim();
      if (qty === 0 && unit) {
        // "Trans Fat 0 g": nothing to add.
      } else if (key && unit && qty != null && qty > 0 && exact) {
        const n = nutrientByKey(key)!;
        const amount = Math.round(((qty * unit.factor * servingCount) / perServing) * 1e6) / 1e6;
        const rawUnit = (q?.unit ?? '').trim();
        const notes = [
          knownNameOf(key, label) ? '' : `On the label: ${label}`,
          rawUnit && rawUnit !== unit.unit && !/^(gram\(s\)|calorie\(s\))$/i.test(rawUnit) ? `${rawUnit} on the label` : '',
        ].filter(Boolean);
        rows.push({ key, name: n.name, amount, unit: unit.unit, note: notes.join(' · '), source: label, lowConfidence: false });
      } else unrecognized.push(unrecognizedText(r, q, unit, qty, exact, servingCount, perServing));
      walk(r.nestedRows, key ?? parentKey);
    }
  };
  walk(label.ingredientRows, null);

  const servingWord = servingWordOf(serving?.unit, servingCount);
  return {
    id: String(label.id),
    name: (label.fullName ?? '').trim(),
    brand: (label.brandName ?? '').trim(),
    upc: (label.upcSku ?? '').trim(),
    servingCount,
    servingWord,
    unitWord: unitWordOf(serving?.unit),
    netContents: (label.netContents ?? []).map((n) => n.display ?? '').filter(Boolean).join(', '),
    entryDate: label.entryDate ?? '',
    offMarket: !!label.offMarket,
    parsed: { rows, serving: servingWord ? { count: servingCount, word: servingWord } : null, unrecognized },
  };
}

/** "Aquamin F 60 mg (Proprietary Blend)", "EPA (no amount on the label)" — readable by "Add as Other". */
function unrecognizedText(r: DsldRow, q: DsldQuantity | null, unit: ReturnType<typeof dsldUnit>, qty: number | null, exact: boolean, servingCount: number, perServing: number): string {
  const name = r.name.trim();
  const group = r.category === 'blend' && r.ingredientGroup && r.ingredientGroup !== name ? ` (${r.ingredientGroup})` : '';
  if (qty == null || qty <= 0 || !q?.unit || /^np$/i.test(q.unit.trim())) return `${name} (no amount on the label)`;
  const amount = (qty * (unit?.factor ?? 1) * servingCount) / perServing;
  const u = unit ? unit.unit : q.unit.trim();
  const shown = unit?.unit === 'CFU' && amount >= 1e9 ? `${formatAmount(amount / 1e9)} billion CFU` : `${formatAmount(amount)} ${u}`;
  return `${name} ${exact ? '' : `${q.operator === '<' ? 'less than' : q.operator} `}${shown}${group}`;
}

// ---- matching a label to the scanned code
/** True when DSLD's UPC text (one or more codes, "0 31604 02616 5") is the scanned product. */
export function upcMatches(upcSku: string | null | undefined, barcode: Barcode): boolean {
  if (!upcSku) return false;
  return upcSku.split(/[,;/|]| or /i).some((piece) => {
    const n = normalizeBarcode(piece);
    return n.ok && n.barcode.code === barcode.code;
  });
}

/** The searches tried, in order: the UPC as printed (exact phrase), then the plain digits. */
export function dsldQueries(barcode: Barcode): string[] {
  return barcode.kind === 'UPC-A' ? [`"${formatBarcode(barcode.code)}"`, barcode.code] : [barcode.code];
}

export const dsldSearchUrl = (q: string) => `${DSLD_BASE}/search-filter?q=${encodeURIComponent(q)}&size=${DSLD_MAX_LABELS}`;
export const dsldLabelUrl = (id: string) => `${DSLD_BASE}/label/${encodeURIComponent(id)}`;

export class DsldError extends Error {
  constructor(
    message: string,
    public offline: boolean,
  ) {
    super(message);
  }
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

async function getJson(url: string, fetchFn: FetchFn): Promise<unknown> {
  let res: Response;
  try {
    const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(20000) : undefined;
    res = await fetchFn(url, { signal });
  } catch {
    throw new DsldError("Couldn't reach NIH's database. Check the connection and try again.", true);
  }
  if (!res.ok) throw new DsldError(`NIH's database answered with an error (${res.status}). Try again later.`, false);
  try {
    return await res.json();
  } catch {
    throw new DsldError("NIH's database sent a reply Phred can't read.", false);
  }
}

/**
 * Products in DSLD with this barcode (newest on-market first), or [] when it
 * isn't there. Every search hit is opened and its UPC checked, because the
 * search is free text. Throws DsldError when DSLD can't be reached.
 */
export async function searchDsld(barcode: Barcode, fetchFn: FetchFn = (u, i) => fetch(u, i)): Promise<DsldProduct[]> {
  for (const q of dsldQueries(barcode)) {
    const search = (await getJson(dsldSearchUrl(q), fetchFn)) as { hits?: { _id?: string | number }[] };
    const ids = [...new Set((search.hits ?? []).map((h) => String(h._id ?? '')).filter(Boolean))].slice(0, DSLD_MAX_LABELS);
    if (!ids.length) continue;
    const labels = (await Promise.all(ids.map((id) => getJson(dsldLabelUrl(id), fetchFn)))) as DsldLabel[];
    const found = labels.filter((l) => l && upcMatches(l.upcSku, barcode)).map(mapDsldLabel);
    if (found.length)
      return found.sort((a, b) => Number(a.offMarket) - Number(b.offMarket) || b.entryDate.localeCompare(a.entryDate) || a.id.localeCompare(b.id));
  }
  return [];
}

// ---- the whole lookup
export type LookupResult =
  | { kind: 'library'; items: SupplementItem[] }
  | { kind: 'dsld'; products: DsldProduct[] }
  | { kind: 'notFound' }
  | { kind: 'error'; message: string; offline: boolean };

export const NOT_FOUND_TEXT = "Not in NIH's database. Try Scan label or Paste from label.";
export const OFFLINE_TEXT = "You're offline, and no saved item has this barcode. Try again when online, or use Scan label or Paste from label.";
export const UNREACHABLE_TEXT = "Couldn't reach NIH's database, and no saved item has this barcode. Try again, or use Scan label or Paste from label.";

/** Supplement items with this barcode (any spelling of it). */
export async function itemsWithBarcode(db: HealthDB, barcode: Barcode): Promise<SupplementItem[]> {
  return db.supplementItems.where('barcode').equals(barcode.code).toArray();
}

/**
 * Library first (works offline), then DSLD. `skipLibrary` looks DSLD up even
 * when an item already has this barcode.
 */
export async function lookupBarcode(
  db: HealthDB,
  barcode: Barcode,
  opts: { fetch?: FetchFn; online?: boolean; skipLibrary?: boolean } = {},
): Promise<LookupResult> {
  if (!opts.skipLibrary) {
    const items = await itemsWithBarcode(db, barcode);
    if (items.length) return { kind: 'library', items };
  }
  const online = opts.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  if (!online) return { kind: 'error', message: OFFLINE_TEXT, offline: true };
  try {
    const products = await searchDsld(barcode, opts.fetch);
    return products.length ? { kind: 'dsld', products } : { kind: 'notFound' };
  } catch (err) {
    if (err instanceof DsldError) return { kind: 'error', message: err.offline ? UNREACHABLE_TEXT : err.message, offline: err.offline };
    throw err;
  }
}
