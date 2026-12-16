// The Add food search: library matches first, then USDA (whole foods, then
// Branded). Offline or no key: library only, with a note (D49). Tested in food.test.ts.
import type { Food } from '../db';
import { searchLibrary } from './food';
import { searchUsda, UsdaError, type UsdaHit } from './usda';

export type SearchNote = 'no-key' | 'offline' | 'error' | null;

export interface FoodSearch {
  library: Food[];
  whole: UsdaHit[];
  branded: UsdaHit[];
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
  const base = { library, whole: [], branded: [] };
  if (!query.trim()) return { ...base, note: null, message: null };
  if (!opts.key.trim()) return { ...base, note: 'no-key', message: NOTE_TEXT['no-key'] };
  if (!opts.online) return { ...base, note: 'offline', message: NOTE_TEXT.offline };
  try {
    const r = await (opts.usda ?? searchUsda)(query, opts.key, { signal: opts.signal });
    // A USDA food already in the library is shown once, as yours.
    const have = new Set(foods.filter((f) => f.fdcId != null).map((f) => f.fdcId));
    return { library, whole: r.whole.filter((h) => !have.has(h.fdcId)), branded: r.branded.filter((h) => !have.has(h.fdcId)), note: null, message: null };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    if (err instanceof UsdaError && err.kind === 'offline') return { ...base, note: 'offline', message: NOTE_TEXT.offline };
    return { ...base, note: 'error', message: `${err instanceof Error ? err.message : String(err)} Showing your foods only.` };
  }
}
