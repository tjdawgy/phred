// Food math (pure): meal defaults, portion scaling, entry snapshots, meal and
// day totals vs the food targets, the eating window, fasting hours, library
// search and delete rules. Tested in food.test.ts.
import type { EatingWindowTarget, Food, FoodLog, Meal, Nutrients, NutrientGoal, Portion } from '../db';
import { goalOn, type Goals } from '../goals';
import { goalsOn, goalStatus, type GoalStatus } from './nutrientGoals';
import { daysBetween, hhmmOf } from '../logging/day';
import { isoDate } from '../util/time';
import { scaleNutrients, sumNutrients } from './nutrients';

export const MEALS: Meal[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const MEAL_LABEL: Record<Meal, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
export const isMeal = (s: string): s is Meal => (MEALS as string[]).includes(s);

/** Before 11 AM Breakfast, before 3 PM Lunch, before 9 PM Dinner, else Snack. */
export function mealForTime(hhmm: string): Meal {
  const [h] = hhmm.split(':').map(Number);
  if (h < 11) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 21) return 'dinner';
  return 'snack';
}

// ---- portions and scaling
type Basis = Pick<Food, 'basis' | 'servingGrams'>;

/**
 * How many basis units (100 g, or servings) `amount` × `portion` is, or null
 * when it can't be worked out (e.g. grams of a food with no serving weight).
 */
export function factorFor(food: Basis, portion: Portion, amount: number): number | null {
  if (!(amount > 0)) return null;
  if (food.basis === 'per100g') return portion.grams != null ? (amount * portion.grams) / 100 : null;
  if (portion.servings != null) return amount * portion.servings;
  if (portion.grams != null && food.servingGrams) return (amount * portion.grams) / food.servingGrams;
  return null;
}

/** Grams for `amount` × `portion`, when known. */
export function gramsFor(food: Basis, portion: Portion, amount: number): number | null {
  if (portion.grams != null) return amount * portion.grams;
  if (food.basis === 'perServing' && portion.servings != null && food.servingGrams) return amount * portion.servings * food.servingGrams;
  return null;
}

/** "1 cup slices (109 g)"; "g" and "oz" stay as they are. */
export function portionText(p: Portion): string {
  if (p.label === 'g' || p.label === 'oz' || p.grams == null || /\(\d+(\.\d+)? (g|ml)\)$/.test(p.label)) return p.label;
  return `${p.label} (${Math.round(p.grams * 10) / 10} g)`;
}

/**
 * How an entry's amount reads: "1.5 medium (3" dia)", "2 cup slices",
 * "150 g", "2 × 0.5 cup". A portion that starts with "1 " drops it.
 */
export function amountText(amount: number, portionLabel: string): string {
  const a = String(Math.round(amount * 100) / 100);
  if (/^1 /.test(portionLabel)) return `${a} ${portionLabel.slice(2)}`;
  if (/^\d/.test(portionLabel)) return `${a} × ${portionLabel}`;
  return `${a} ${portionLabel}`;
}

/** The portion a new entry starts with: the serving, else the first household measure, else grams. */
export function defaultPortion(food: Pick<Food, 'portions' | 'basis'>): { portion: Portion; amount: number } {
  const ps = food.portions;
  const serving = ps.find((p) => p.servings === 1);
  if (serving) return { portion: serving, amount: 1 };
  const household = ps.find((p) => p.label !== 'g' && p.label !== 'oz');
  if (household) return { portion: household, amount: 1 };
  const g = ps.find((p) => p.label === 'g');
  return g ? { portion: g, amount: 100 } : { portion: ps[0], amount: 1 };
}

/** A new log's values (nutrient snapshot of this entry), or null if the amount can't be scaled. */
export function entryValues(
  food: Pick<Food, 'basis' | 'servingGrams' | 'nutrients'>,
  portion: Portion,
  amount: number,
): Pick<FoodLog, 'amount' | 'portionLabel' | 'grams' | 'factor' | 'nutrients'> | null {
  const factor = factorFor(food, portion, amount);
  if (factor == null || !(factor > 0)) return null;
  const grams = gramsFor(food, portion, amount);
  return {
    amount,
    portionLabel: portion.label,
    grams: grams == null ? null : Math.round(grams * 10) / 10,
    factor,
    nutrients: scaleNutrients(food.nutrients, factor),
  };
}

/**
 * The food an entry is edited against: its portions come from the library food
 * (if it still exists), its nutrients from the entry's OWN snapshot (÷ factor),
 * so editing a library food never changes past days.
 */
export function snapshotFood(log: Pick<FoodLog, 'factor' | 'nutrients' | 'amount' | 'grams' | 'portionLabel'>, food?: Pick<Food, 'basis' | 'servingGrams' | 'portions'> | null) {
  const nutrients = scaleNutrients(log.nutrients, log.factor > 0 ? 1 / log.factor : 0);
  const own: Portion = { label: log.portionLabel, grams: log.grams != null && log.amount > 0 ? log.grams / log.amount : null, servings: log.factor / log.amount };
  if (food && food.portions.some((p) => p.label === log.portionLabel)) return { basis: food.basis, servingGrams: food.servingGrams, portions: food.portions, nutrients };
  // The food is gone (or its portion changed): the entry's own portion, counted in servings of it.
  return { basis: 'perServing' as const, servingGrams: null, portions: [own], nutrients };
}

/** The kind an entry of this food gets: a food saved from "Paste from Claude" (D88) still logs as an estimate. */
export const entryKind = (f: Pick<Food, 'kind' | 'source'>) => (f.source === 'Claude estimate' ? 'estimate' : f.kind);

// ---- totals and targets (D51)
export const mealLogs = (logs: FoodLog[], meal: Meal) => logs.filter((l) => l.meal === meal).sort((a, b) => a.at.localeCompare(b.at));
export const totals = (logs: Pick<FoodLog, 'nutrients'>[]): Nutrients => sumNutrients(logs.map((l) => l.nutrients));

export type LimitStatus = 'ok' | 'over';
/** Over a limit is amber (never coral). Exactly at the limit is fine. */
export const limitStatus = (value: number, limit: number): LimitStatus => (value > limit ? 'over' : 'ok');

/** One nutrient goal against a total (D58). `value` null = no entry has that nutrient. */
export interface GoalProgress {
  goal: NutrientGoal;
  value: number | null;
  status: GoalStatus;
}

export const progressOf = (goals: NutrientGoal[], totals: Nutrients): GoalProgress[] =>
  goals.map((goal) => {
    const value = totals[goal.key] ?? null;
    return { goal, value, status: goalStatus(goal, value ?? 0) };
  });

export interface FoodDay {
  date: string;
  /** Food only. */
  totals: Nutrients;
  /** The per-day goals in effect that day, against `dayTotals` (food, plus supplements when included). */
  dayGoals: GoalProgress[];
  meals: Record<Meal, { logs: FoodLog[]; totals: Nutrients; goals: GoalProgress[] }>;
}

/**
 * One day's meals and totals against the nutrient goals in effect that day.
 * Meal goals count each meal's food; day goals count `dayTotals` (default: the food totals).
 */
export function foodDay(date: string, allLogs: FoodLog[], goals: Goals, dayTotals?: Nutrients): FoodDay {
  const logs = allLogs.filter((l) => l.date === date);
  const t = totals(logs);
  const mealGoals = goalsOn(goals.nutrients, date, 'meal');
  const meals = {} as FoodDay['meals'];
  for (const m of MEALS) {
    const ml = mealLogs(logs, m);
    const mt = totals(ml);
    meals[m] = { logs: ml, totals: mt, goals: progressOf(mealGoals, mt) };
  }
  return { date, totals: t, dayGoals: progressOf(goalsOn(goals.nutrients, date, 'day'), dayTotals ?? t), meals };
}

/** Whether any goal in the list is over its max (amber). */
export const anyOver = (list: GoalProgress[]) => list.some((p) => p.status === 'over');

// ---- display names (D61)
/** A food's name as shown everywhere: its display name, else its name. */
export const foodLabel = (f: Pick<Food, 'name' | 'displayName'>) => f.displayName?.trim() || f.name;

/**
 * An entry's name as shown: its library food's display name (so renaming a
 * food renames its past entries' labels; their numbers never change), else
 * the entry's own rename, else the name copied when it was logged.
 */
export function logLabel(log: Pick<FoodLog, 'foodId' | 'foodName' | 'displayName'>, foods: Map<number, Pick<Food, 'name' | 'displayName'>> | Pick<Food, 'id' | 'name' | 'displayName'>[]): string {
  const map = Array.isArray(foods) ? new Map(foods.map((f) => [f.id!, f])) : foods;
  const food = log.foodId != null ? map.get(log.foodId) : undefined;
  return food?.displayName?.trim() || log.displayName?.trim() || log.foodName;
}

// ---- eating window (D52)
const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const clockMinutes = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** The window in effect on a date, or null when it's off that day. */
export function windowOn(goals: Goals, date: string): EatingWindowTarget | null {
  const w = goalOn(goals, 'eatingWindow', date);
  return w.enabled ? w : null;
}

/** Inside = from start up to (not including) end, on the entry's own clock. */
export function isInsideWindow(w: Pick<EatingWindowTarget, 'start' | 'end'>, at: string): boolean {
  const m = clockMinutes(new Date(at));
  return m >= minutesOf(w.start) && m < minutesOf(w.end);
}

/** Flag for an entry: outside the window in effect on its date (false when the window is off). */
export function outsideWindow(goals: Goals, log: Pick<FoodLog, 'date' | 'at'>): boolean {
  const w = windowOn(goals, log.date);
  return w != null && !isInsideWindow(w, log.at);
}

export type WindowStatus = { state: 'before'; minutes: number } | { state: 'open'; minutes: number } | { state: 'closed' };

/** Before: minutes until it opens. Open: minutes left. Closed: after the end. */
export function windowStatus(w: Pick<EatingWindowTarget, 'start' | 'end'>, now: Date): WindowStatus {
  const m = clockMinutes(now);
  const s = minutesOf(w.start);
  const e = minutesOf(w.end);
  if (m < s) return { state: 'before', minutes: s - m };
  if (m < e) return { state: 'open', minutes: e - m };
  return { state: 'closed' };
}

/** "3h 12m", "45m". */
export function durationText(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

/** "10:30–6:30" (12-hour, no AM/PM). */
export function windowRangeText(w: Pick<EatingWindowTarget, 'start' | 'end'>): string {
  const t = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')}`;
  };
  return `${t(w.start)}–${t(w.end)}`;
}

/**
 * Overnight fast before a day (`today`: the day shown, D70): from the last entry
 * of the day before to that day's first entry (minutes). With nothing logged that
 * day yet: the fast so far (`ongoing`), only when that day is the real today.
 * Only entries from the day before count as "last night" (null otherwise).
 */
export function overnightFast(logs: Pick<FoodLog, 'date' | 'at'>[], today: string, now: Date): { minutes: number; ongoing: boolean } | null {
  const sorted = [...logs].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const first = sorted.find((l) => l.date === today);
  const before = sorted.filter((l) => l.date < today);
  const last = before[before.length - 1];
  if (!last || daysBetween(last.date, today) > 1) return null;
  if (!first && isoDate(now) !== today) return null; // a past day with nothing logged: no fast to show
  const end = first ? new Date(first.at).getTime() : now.getTime();
  const minutes = (end - new Date(last.at).getTime()) / 60000;
  return minutes >= 0 ? { minutes, ongoing: !first } : null;
}

// ---- library
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Library matches: every typed word in the name or brand. Hidden foods are left out. Most used first. */
export function searchLibrary(foods: Food[], query: string, max = 20): Food[] {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  return foods
    .filter((f) => !f.hidden)
    .filter((f) => {
      const text = norm(`${f.displayName ?? ''} ${f.name} ${f.brand ?? ''}`);
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => Number(norm(foodLabel(b)).startsWith(words[0])) - Number(norm(foodLabel(a)).startsWith(words[0])) || b.useCount - a.useCount || b.lastUsedAt.localeCompare(a.lastUsedAt))
    .slice(0, max);
}

/**
 * Empty search box: recently logged (or just created) foods, then most-used
 * ones not already listed.
 */
export function recentAndFrequent(foods: Food[], max = 8): { recent: Food[]; frequent: Food[] } {
  const visible = foods.filter((f) => !f.hidden);
  const when = (f: Food) => (f.lastUsedAt > f.createdAt ? f.lastUsedAt : f.createdAt);
  const byTime = (a: Food, b: Food) => new Date(when(b)).getTime() - new Date(when(a)).getTime();
  const recent = [...visible].sort(byTime).slice(0, max);
  const shown = new Set(recent.map((f) => f.id));
  const frequent = visible
    .filter((f) => !shown.has(f.id) && f.useCount > 0)
    .sort((a, b) => b.useCount - a.useCount || byTime(a, b))
    .slice(0, max);
  return { recent, frequent };
}

/** A food can be deleted only when no log uses it; a used one can be hidden instead. */
export const canDeleteFood = (foodId: number, logs: Pick<FoodLog, 'foodId'>[]) => !logs.some((l) => l.foodId === foodId);

/** Editable in the library: your own foods (custom, saved estimates). USDA foods are not. */
export const isEditableFood = (f: Pick<Food, 'kind'>) => f.kind !== 'usda';

/**
 * D69: adding to a meal that already has entries that day starts at that meal's
 * latest entry time ("HH:mm"), so a second dish lands with the first. Null: none yet.
 */
export function latestMealTime(logs: Pick<FoodLog, 'meal' | 'date' | 'at'>[], date: string, meal: Meal): string | null {
  let latest: string | null = null;
  for (const l of logs) if (l.date === date && l.meal === meal && (latest == null || new Date(l.at) > new Date(latest))) latest = l.at;
  return latest == null ? null : hhmmOf(latest);
}
