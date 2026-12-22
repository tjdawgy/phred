// The Add food search: library matches first, then USDA (whole foods, dishes,
// then Branded), and its filter chips (D72). Offline or no key: library only, with a note (D49). Tested in food.test.ts.
import type { Food } from '../db';
import { searchLibrary } from './food';
import { BRANDED_TYPES, DISH_TYPE, searchUsda, UsdaError, WHOLE_TYPES, type UsdaFailure, type UsdaHit, type UsdaPart } from './usda';

export type SearchNote = 'no-key' | 'offline' | 'error' | null;

export interface FoodSearch {
  library: Food[];
  whole: UsdaHit[];
  dishes: UsdaHit[];
  branded: UsdaHit[];
  /** USDA parts that didn't load while others did. */
  failed: UsdaFailure[];
  note: SearchNote;
  message: string | null;
}

export const NOTE_TEXT: Record<Exclude<SearchNote, null | 'error'>, string> = {
  'no-key': 'Add a USDA API key in Settings to search USDA foods. Showing your foods only.',
  offline: 'Offline: showing your foods only.',
};

export async function searchFoods(
  query: string,
  foods: Food[],
  opts: { key: string; online: boolean; usda?: typeof searchUsda; signal?: AbortSignal },
): Promise<FoodSearch> {
  const library = searchLibrary(foods, query);
  const base = { library, whole: [], dishes: [], branded: [], failed: [] };
  if (!query.trim()) return { ...base, note: null, message: null };
  if (!opts.key.trim()) return { ...base, note: 'no-key', message: NOTE_TEXT['no-key'] };
  if (!opts.online) return { ...base, note: 'offline', message: NOTE_TEXT.offline };
  try {
    const r = await (opts.usda ?? searchUsda)(query, opts.key, { signal: opts.signal });
    // A USDA food already in the library is shown once, as yours.
    const have = new Set(foods.filter((f) => f.fdcId != null).map((f) => f.fdcId));
    const fresh = (hits: UsdaHit[]) => hits.filter((h) => !have.has(h.fdcId));
    return { library, whole: fresh(r.whole), dishes: fresh(r.dishes), branded: fresh(r.branded), failed: r.failed, note: null, message: null };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    if (err instanceof UsdaError && err.kind === 'offline') return { ...base, note: 'offline', message: NOTE_TEXT.offline };
    return { ...base, note: 'error', message: `${err instanceof Error ? err.message : String(err)} Showing your foods only.` };
  }
}

export const PART_LABEL: Record<UsdaPart, string> = { whole: 'Whole foods', dish: 'Dishes', branded: 'Branded' };

/** "Whole foods and Branded didn't load: USDA answered 503." for the parts shown under the filter, or null. */
export function failedText(failed: UsdaFailure[], filter: FoodFilter): string | null {
  const shown = failed.filter((f) => filter === 'all' || f.part === filter);
  if (!shown.length) return null;
  return `${shown.map((f) => PART_LABEL[f.part]).join(' and ')} didn't load: ${[...new Set(shown.map((f) => f.message))].join(' ')}`;
}

export type FoodFilter = 'all' | UsdaPart;
export const FOOD_FILTERS: { id: FoodFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'whole', label: 'Whole foods' },
  { id: 'dish', label: 'Dishes' },
  { id: 'branded', label: 'Branded' },
];

/** Whether one of your foods belongs under a filter chip (a USDA food already in the library is only listed there). */
export function inFilter(f: Pick<Food, 'usdaDataType'>, filter: FoodFilter): boolean {
  if (filter === 'all') return true;
  if (!f.usdaDataType) return false;
  if (filter === 'whole') return WHOLE_TYPES.split(',').includes(f.usdaDataType);
  return f.usdaDataType === (filter === 'dish' ? DISH_TYPE : BRANDED_TYPES);
}
