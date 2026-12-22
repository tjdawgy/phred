// Scanning a drink's barcode from Caffeine "+ Add" (D85). Lookup: your drinks, then
// your foods, then USDA Branded, then Open Food Facts (food/barcodeLookup.ts). A drink
// that isn't saved yet is reviewed, then saved with its barcode, linked to its food
// (D65) and logged, all in one transaction. Tested in drinkscan.test.ts.
import type { Drink, DrinkFoodLink, Food, HealthDB, Nutrients, Portion } from '../db';
import type { Barcode } from '../barcode/barcode';
import { foodFromDraft, lookupFoodBarcode, searchOff, type FoodDraft, type FoodLookup } from '../food/barcodeLookup';
import { defaultPortion, entryValues, gramsFor } from '../food/food';
import { newFoodRow } from '../food/store';
import { ML_PER_FL_OZ, type FetchFn, type FoodData } from '../food/usda';
import { isoWithOffset } from '../util/time';
import { addCaffeineInTx, drinkKey, notifyChanged } from './store';

// ---- lookup
/** `caffeineFrom`: Open Food Facts' version of the product, asked for its caffeine only (USDA had none). */
export type DrinkLookup = ({ kind: 'drinks'; drinks: Drink[] } | FoodLookup) & { caffeineFrom?: FoodDraft };

/** The extra caffeine question never holds up the review longer than this. */
export const CAFFEINE_WAIT_MS = 6000;

/** Your drinks (by saved barcode, offline too) → your foods → USDA Branded → Open Food Facts. */
export async function lookupDrinkBarcode(db: HealthDB, b: Barcode, opts: { key: string; online?: boolean; fetch?: FetchFn }): Promise<DrinkLookup> {
  const saved = await db.drinks.filter((d) => d.barcode === b.code).toArray();
  if (saved.length) return { kind: 'drinks', drinks: saved };
  const r = await lookupFoodBarcode(db, b, opts);
  // A drink already linked to the food with this barcode (D65) is that drink.
  const ids = r.kind === 'library' ? r.foods.map((f) => f.id!) : r.kind === 'known' ? [r.food.id!] : [];
  if (ids.length) {
    const linked = await db.drinks.filter((d) => d.foodLink != null && ids.includes(d.foodLink.foodId)).toArray();
    if (linked.length) return { kind: 'drinks', drinks: linked };
  }
  const foods: Pick<Food, 'source' | 'nutrients'>[] =
    r.kind === 'library' ? r.foods : r.kind === 'known' ? [r.food] : r.kind === 'found' ? r.candidates.map((c) => foodFromDraft(c.draft)) : [];
  const online = opts.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  if (!online || !foods.some((f) => f.source === 'USDA' && !((f.nutrients.caffeine ?? 0) > 0))) return r;
  const caffeineFrom = await offCaffeine(b, opts.fetch ?? ((u, i) => fetch(u, i)));
  return caffeineFrom ? { ...r, caffeineFrom } : r;
}

/** Open Food Facts' product when it has caffeine; null when it doesn't, fails or takes too long (then it's typed, as before). */
async function offCaffeine(b: Barcode, fetchFn: FetchFn): Promise<FoodDraft | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), CAFFEINE_WAIT_MS)));
  try {
    const d = await Promise.race([searchOff(b, fetchFn), late]);
    return d && (d.nutrients.caffeine ?? 0) > 0 ? d : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---- what the review starts with
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/** A found product as a drink: USDA's "oza" reads "fl oz", and a liquid's "gram" serving on Open Food Facts is ml. */
export function drinkDraft(d: FoodDraft): FoodDraft {
  const label = d.servingLabel.replace(/\boza\b/gi, 'fl oz');
  if (!d.liquid || d.servingMl != null || d.servingGrams == null) return { ...d, servingLabel: label };
  const ml = d.servingGrams;
  return { ...d, servingGrams: null, servingMl: ml, servingLabel: label === '100 g' ? '100 ml' : `${label} (${ml} ml)` };
}

type ServingFood = Pick<Food, 'basis' | 'servingGrams' | 'nutrients' | 'portions'>;

/** One serving of the food, as the review starts. */
export interface DrinkServing {
  portion: Portion;
  amount: number;
  /** Its volume in fl oz (not rounded), when known. */
  oz: number | null;
  /** Its caffeine; null when the data doesn't say (or says 0): never guessed. */
  mg: number | null;
  /** False when the data is only per 100 ml / 100 g: how much you drank has to be typed. */
  sized: boolean;
}

export function drinkServing(food: ServingFood): DrinkServing {
  const { portion, amount } = defaultPortion(food);
  const inLabel = /(\d+(?:\.\d+)?)\s*fl\.?\s*oz/i.exec(portion.label);
  const ml = /(\d+(?:\.\d+)?)\s*ml\b/i.exec(portion.label);
  const fl = food.portions.find((p) => p.label === 'fl oz' && p.servings);
  let oz: number | null = null;
  if (inLabel) oz = Number(inLabel[1]) * amount;
  else if (fl && portion.servings) oz = (amount * portion.servings) / fl.servings!;
  else if (ml) oz = (Number(ml[1]) * amount) / ML_PER_FL_OZ;
  const mg = entryValues(food, portion, amount)?.nutrients.caffeine;
  return { portion, amount, oz: oz && oz > 0 ? oz : null, mg: mg && mg > 0 ? mg : null, sized: !['g', 'oz', '100 g', '100 ml'].includes(portion.label) };
}

/** Two sizes this close are the same serving (USDA's 473 ml, Open Food Facts' 473.176 ml). */
const SAME_SIZE = 0.02;

/**
 * Open Food Facts' caffeine for one serving of a USDA food: as is when both servings are the same size,
 * else converted by volume (or by weight). Null when the sizes can't be compared: never guessed.
 */
export function caffeineForServing(off: FoodDraft, food: ServingFood, s: DrinkServing): number | null {
  // USDA lists it by volume → it's a liquid, so Open Food Facts' "per 100 g" is per 100 ml.
  const other = foodFromDraft(drinkDraft({ ...off, liquid: off.liquid || s.oz != null }));
  const o = drinkServing(other);
  if (o.mg == null) return null;
  const grams = gramsFor(food, s.portion, s.amount);
  const oGrams = gramsFor(other, o.portion, o.amount);
  let ratio: number | null = null;
  if (s.oz != null && o.oz != null) ratio = s.oz / o.oz;
  else if (grams && oGrams) ratio = grams / oGrams;
  if (ratio == null) return null;
  return round(Math.abs(ratio - 1) <= SAME_SIZE ? o.mg : o.mg * ratio, 1);
}

/** fl oz as shown: one decimal. */
export const shownOz = (oz: number) => round(oz, 1);

/** Servings in what you drink: by fl oz when the serving's volume is known, else the typed servings. Null = not known yet. */
export function servingScale(s: DrinkServing, oz: number | null, servings: number | null): number | null {
  if (s.oz == null) return servings;
  if (oz == null) return null;
  return s.sized && oz === shownOz(s.oz) ? 1 : oz / s.oz;
}

/** Caffeine for that many servings, or null when the data doesn't have it. */
export const scaledMg = (s: DrinkServing, scale: number | null) => (s.mg == null || scale == null ? null : round(s.mg * scale, 1));

/** The food portion and amount of one drink (`scale` servings). */
export function drinkPortion(food: Pick<Food, 'portions'>, s: DrinkServing, scale: number, oz: number | null): { portion: Portion; amount: number } {
  if (scale === 1) return { portion: s.portion, amount: s.amount };
  const fl = food.portions.find((p) => p.label === 'fl oz');
  if (fl && s.oz != null && oz != null) return { portion: fl, amount: oz };
  return { portion: s.portion, amount: round(s.amount * scale, 3) };
}

// ---- saving
export interface ScannedDrink {
  name: string;
  brand: string;
  mg: number;
  oz: number | null;
  countsAsWater: boolean;
  /** ISO with offset. */
  time: string;
  barcode: string;
  /** Its food (a library food, or a new one to save) and how much of it one drink is; null = no nutrition. */
  nutrition: { food: Food | FoodData; portion: Portion; amount: number } | null;
}

export interface SavedScan {
  caffeineId: number;
  drinkId: number;
  /** The drink before (a name you already had), or null when this save created it. */
  prevDrink: Drink | null;
  /** The food this save added to the library, if any. */
  createdFoodId: number | null;
}

/** Why the name can't be used: another product's drink has it. Null = fine. */
export const nameProblem = (existing: Drink | undefined, barcode: string): string | null =>
  existing?.barcode && existing.barcode !== barcode ? `You already have a drink called "${existing.name}" with another barcode. Change the name.` : null;

/**
 * Saves the reviewed drink with its barcode, links its food (also with the barcode) and logs it.
 * A name you already have gets the barcode instead of a second drink, and keeps its own nutrition link.
 */
export async function saveScannedDrink(db: HealthDB, s: ScannedDrink, now = new Date()): Promise<SavedScan> {
  const name = s.name.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Give the drink a name.');
  if (!(s.mg > 0)) throw new Error('Type the caffeine (mg).');
  const out = await db.transaction('rw', [db.caffeineEntries, db.drinks, db.foods, db.foodLogs], async () => {
    const key = drinkKey(name);
    const prev = await db.drinks.where('key').equals(key).first();
    const problem = nameProblem(prev, s.barcode);
    if (problem) throw new Error(problem);

    const own = prev?.foodLink ? await db.foods.get(prev.foodLink.foodId) : undefined;
    let foodLink: DrinkFoodLink | null = own ? prev!.foodLink! : null;
    let createdFoodId: number | null = null;
    if (own && !own.barcode) await db.foods.update(own.id!, { barcode: s.barcode });
    if (!foodLink && s.nutrition) {
      const { food, portion, amount } = s.nutrition;
      let foodId = 'id' in food ? food.id : undefined;
      if (foodId == null) {
        const factor = entryValues(food, portion, amount)?.factor;
        if (!factor) throw new Error('That serving can’t be worked out for this food.');
        // The food's own caffeine is what you checked on the can (used only if it's logged as a food by itself).
        const nutrients: Nutrients = { ...food.nutrients, caffeine: round(s.mg / factor, 3) };
        foodId = createdFoodId = (await db.foods.add(newFoodRow({ ...food, nutrients, barcode: s.barcode }, isoWithOffset(now)))) as number;
      } else {
        const f = await db.foods.get(foodId);
        if (!f) throw new Error('That food was deleted. Scan again.');
        if (!f.barcode) await db.foods.update(foodId, { barcode: s.barcode });
      }
      foodLink = { foodId, portionLabel: portion.label, amount, mg: s.mg, portion };
    }

    const brand = s.brand.trim() || prev?.brand || null;
    let drinkId = prev?.id;
    if (drinkId != null) await db.drinks.update(drinkId, { barcode: s.barcode, brand, foodLink });
    else
      drinkId = (await db.drinks.add({
        key,
        name,
        mg: s.mg,
        oz: s.oz,
        countsAsWater: s.countsAsWater && s.oz != null,
        lastUsedAt: '',
        uses: 0,
        foodLink,
        barcode: s.barcode,
        brand,
        source: 'manual',
      })) as number;
    const caffeineId = await addCaffeineInTx(db, { drinkName: name, mg: s.mg, oz: s.oz, countsAsWater: s.countsAsWater, time: s.time }, now);
    return { caffeineId, drinkId, prevDrink: prev ?? null, createdFoodId };
  });
  notifyChanged();
  return out;
}

/** Undo of saveScannedDrink: the log and its food entry, and the drink and food it created (unless used since). */
export async function undoScannedDrink(db: HealthDB, r: SavedScan): Promise<void> {
  await db.transaction('rw', [db.caffeineEntries, db.drinks, db.foods, db.foodLogs, db.savedMeals], async () => {
    const e = await db.caffeineEntries.get(r.caffeineId);
    if (e?.foodLogId != null) await db.foodLogs.delete(e.foodLogId);
    await db.caffeineEntries.delete(r.caffeineId);
    if ((await db.caffeineEntries.where('drinkId').equals(r.drinkId).count()) === 0 || r.prevDrink) {
      if (r.prevDrink) await db.drinks.put(r.prevDrink);
      else await db.drinks.delete(r.drinkId);
    }
    const id = r.createdFoodId;
    if (id == null) return;
    const used =
      (await db.foodLogs.where('foodId').equals(id).count()) +
      (await db.drinks.filter((d) => d.foodLink?.foodId === id).count()) +
      (await db.savedMeals.filter((m) => m.items.some((i) => i.foodId === id)).count());
    if (used === 0) await db.foods.delete(id);
  });
  notifyChanged();
}
