// Drinks linked to foods (D65), pure parts. A linked drink's caffeine log also
// logs a food entry; the caffeine log is the source of truth for caffeine, so
// the food entry's snapshot never has caffeine in it. Tested in drinklink.test.ts.
import type { DrinkFoodLink, Food, FoodLog, Nutrients } from '../db';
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

/** The linked food entry's values for a log of `mg`, or null when the food can't be scaled (its portion is gone). */
export function linkedEntryValues(
  food: Pick<Food, 'basis' | 'servingGrams' | 'nutrients' | 'portions'>,
  link: DrinkFoodLink,
  mg: number,
): Pick<FoodLog, 'amount' | 'portionLabel' | 'grams' | 'factor' | 'nutrients'> | null {
  const portion = food.portions.find((p) => p.label === link.portionLabel);
  if (!portion) return null;
  const v = entryValues(food, portion, link.amount * linkedServings(mg, link));
  return v && { ...v, nutrients: withoutCaffeine(v.nutrients) };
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
