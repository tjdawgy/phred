// Drinks linked to foods (D65), pure parts. A linked drink's caffeine log also
// logs a food entry; the caffeine log is the source of truth for caffeine, so
// the food entry's snapshot never has caffeine in it. Tested in drinklink.test.ts.
import type { DrinkFoodLink, Food, FoodLog, Nutrients, Portion } from '../db';
import { entryValues, mealForTime } from '../food/food';
import { hhmmOf } from './day';

/** The nutrients without caffeine (the caffeine log counts it). */
export function withoutCaffeine(n: Nutrients): Nutrients {
  const out = { ...n };
  delete out.caffeine;
  return out;
}

/** Servings of the linked food in a log of `mg` caffeine (one serving has link.mg). */
export const linkedServings = (mg: number, link: Pick<DrinkFoodLink, 'mg'>) => (link.mg > 0 ? mg / link.mg : 1);

/**
 * The food portion a link means: the food's portion with the link's label (exact, then
 * ignoring case and spacing), else the portion saved with the link. Null when none fits.
 */
export function linkPortion(food: Pick<Food, 'portions'>, link: Pick<DrinkFoodLink, 'portionLabel' | 'portion'>): Portion | null {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const exact = food.portions.find((p) => p.label === link.portionLabel) ?? food.portions.find((p) => norm(p.label) === norm(link.portionLabel));
  if (exact) return exact;
  if (link.portion) return link.portion;
  return null;
}

/** The linked food entry's values for a log of `mg`, or null when the food can't be scaled. */
export function linkedEntryValues(
  food: Pick<Food, 'basis' | 'servingGrams' | 'nutrients' | 'portions'>,
  link: DrinkFoodLink,
  mg: number,
): Pick<FoodLog, 'amount' | 'portionLabel' | 'grams' | 'factor' | 'nutrients'> | null {
  const portion = linkPortion(food, link);
  if (!portion) return null;
  const v = entryValues(food, portion, link.amount * linkedServings(mg, link));
  return v && { ...v, nutrients: withoutCaffeine(v.nutrients) };
}

/** Why a linked drink can't log its food (shown on the drink and in the Add sheet), or null when it can. */
export function linkProblem(link: DrinkFoodLink | null | undefined, food: Pick<Food, 'basis' | 'servingGrams' | 'nutrients' | 'portions'> | null | undefined): string | null {
  if (!link) return null;
  if (!food) return 'The linked food was deleted, so only caffeine is logged. Tap Change to link another food.';
  if (!linkedEntryValues(food, link, link.mg)) return "The linked food's serving no longer matches, so only caffeine is logged. Tap Change to pick the serving again.";
  return null;
}

const round = (x: number, places: number) => Math.round(x * 10 ** places) / 10 ** places;

/** An entry's amount, grams, factor and nutrients × `ratio` (its partner's amount changed). */
export function scaleLog(log: Pick<FoodLog, 'amount' | 'grams' | 'factor' | 'nutrients'>, ratio: number): Pick<FoodLog, 'amount' | 'grams' | 'factor' | 'nutrients'> {
  const nutrients: Nutrients = {};
  for (const [k, v] of Object.entries(log.nutrients)) nutrients[k] = v * ratio;
  return {
    amount: round(log.amount * ratio, 3),
    grams: log.grams == null ? null : log.grams * ratio,
    factor: log.factor * ratio,
    nutrients: withoutCaffeine(nutrients),
  };
}

/** The meal after the time moves: it follows the time only if it was the time's default (D50). */
export function mealAfterMove(meal: FoodLog['meal'], oldAt: string, newAt: string): FoodLog['meal'] {
  return meal === mealForTime(hhmmOf(oldAt)) ? mealForTime(hhmmOf(newAt)) : meal;
}

/** US fl oz in `amount` × a portion whose label says "(473 ml)", "16 fl oz", …; null when it doesn't say. */
export function portionFlOz(portionLabel: string, amount: number): number | null {
  const floz = portionLabel.match(/(\d+(?:\.\d+)?)\s*fl\.?\s*oz/i);
  if (floz) return round(Number(floz[1]) * amount, 1);
  const ml = portionLabel.match(/(\d+(?:\.\d+)?)\s*ml\b/i);
  if (ml) return round((Number(ml[1]) / 29.5735) * amount, 1);
  if (/^fl\.?\s*oz$/i.test(portionLabel.trim())) return round(amount, 1);
  return null;
}
