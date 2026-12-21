// Saved meals (D72), pure parts: turning a meal's entries into items, matching
// items to the library again (missing foods flagged), their numbers, the default
// name and the search. Dexie side: mealStore.ts. Tested in savedmeals.test.ts.
import type { Food, FoodLog, Meal, Nutrients, Portion, SavedMeal, SavedMealItem } from '../db';
import { linkPortion } from '../logging/drinkLink';
import { entryValues, foodLabel, logLabel, MEAL_LABEL } from './food';
import { scaleNutrients, sumNutrients } from './nutrients';

export const DRINKS_NOTE = 'Drinks with caffeine are logged from Caffeine';

type Values = NonNullable<ReturnType<typeof entryValues>>;
type Scalable = Pick<Food, 'basis' | 'servingGrams' | 'nutrients' | 'portions'>;

export const newItemId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const foodItem = (food: Pick<Food, 'id' | 'name' | 'displayName'>, portion: Portion, amount: number): SavedMealItem => ({
  id: newItemId(),
  kind: 'food',
  foodId: food.id!,
  name: foodLabel(food),
  amount,
  portion: { ...portion },
  nutrients: null,
});

/** `nutrients`: in one portion. */
export const estimateItem = (name: string, nutrients: Nutrients, amount = 1, portion: Portion = { label: 'serving', grams: null, servings: 1 }): SavedMealItem => ({
  id: newItemId(),
  kind: 'estimate',
  foodId: null,
  name: name.trim() || 'Estimate',
  amount,
  portion,
  nutrients: { ...nutrients },
});

/**
 * A meal's entries → saved items. Entries logged with a caffeine drink (D65) are left out
 * (counted in `drinks`), so logging the meal never counts caffeine twice. An entry with no
 * library food keeps its own numbers, as an estimate.
 */
export function itemsFromLogs(logs: FoodLog[], foods: Food[]): { items: SavedMealItem[]; drinks: number } {
  const byId = new Map(foods.map((f) => [f.id!, f]));
  const kept = logs.filter((l) => l.caffeineEntryId == null);
  const items = kept.map((l) => {
    const food = l.foodId != null ? byId.get(l.foodId) : undefined;
    const own: Portion = { label: l.portionLabel, grams: l.grams != null ? l.grams / l.amount : null, servings: 1 };
    if (!food) return estimateItem(logLabel(l, byId), scaleNutrients(l.nutrients, 1 / l.amount), l.amount, own);
    const portion = food.portions.find((p) => p.label === l.portionLabel) ?? { ...own, servings: l.factor / l.amount };
    return foodItem(food, portion, l.amount);
  });
  return { items, drinks: logs.length - kept.length };
}

/** "Dinner: Chicken and rice" (the meal + its first food). */
export const defaultMealName = (meal: Meal, items: SavedMealItem[]) => (items.length ? `${MEAL_LABEL[meal]}: ${items[0].name}` : MEAL_LABEL[meal]);

/** An item matched to what it logs now. `food` null = "Missing food" (deleted from the library). */
export interface ResolvedItem {
  item: SavedMealItem;
  name: string;
  food: Scalable | null;
  /** The library food (null for estimates and missing foods). */
  library: Food | null;
  /** The food's portion with the saved label, else the saved portion. */
  portion: Portion;
  /** What the portion picker offers. */
  portions: Portion[];
}

export function resolveItem(item: SavedMealItem, foods: Map<number, Food>): ResolvedItem {
  if (item.kind === 'estimate') {
    const food: Scalable = { basis: 'perServing', servingGrams: null, nutrients: item.nutrients ?? {}, portions: [item.portion] };
    return { item, name: item.name, food, library: null, portion: item.portion, portions: food.portions };
  }
  const library = (item.foodId != null && foods.get(item.foodId)) || null;
  if (!library) return { item, name: item.name, food: null, library: null, portion: item.portion, portions: [item.portion] };
  const portion = linkPortion(library, { portionLabel: item.portion.label, portion: item.portion })!;
  const portions = library.portions.includes(portion) ? library.portions : [portion, ...library.portions];
  return { item, name: foodLabel(library), food: library, library, portion, portions };
}

export function resolveItems(meal: Pick<SavedMeal, 'items'>, foods: Food[]): ResolvedItem[] {
  const byId = new Map(foods.map((f) => [f.id!, f]));
  return meal.items.map((i) => resolveItem(i, byId));
}

/** What logging the item writes (its nutrient snapshot), or null: missing food, or an amount that can't be worked out. */
export function itemValues(r: ResolvedItem, amount = r.item.amount, portion = r.portion): Values | null {
  return r.food ? entryValues(r.food, portion, amount) : null;
}

export const mealTotals = (list: ResolvedItem[]): Nutrients => sumNutrients(list.map((r) => itemValues(r)?.nutrients ?? {}));

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Every typed word in the meal's name or its items' names ('' = all), most used first. */
export function searchMeals(meals: SavedMeal[], foods: Food[], query: string): SavedMeal[] {
  const words = norm(query).split(' ').filter(Boolean);
  return meals
    .filter((m) => {
      if (!words.length) return true;
      const text = norm([m.name, ...resolveItems(m, foods).map((r) => r.name)].join(' '));
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => b.useCount - a.useCount || (b.lastUsedAt || b.createdAt).localeCompare(a.lastUsedAt || a.createdAt));
}

export const itemsText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;
