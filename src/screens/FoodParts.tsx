// Shared pieces of the food screens: the amount form (portion, amount, live
// nutrient preview, meal and time), the meal picker and the nutrient preview.
import { useEffect, useState, type ReactNode } from 'react';
import type { Food, FoodLog, Meal, Nutrients, Portion } from '../db';
import { entryValues, latestMealTime, MEAL_LABEL, MEALS, mealForTime, portionText } from '../food/food';
import { fmtNutrient, MACROS, MICROS, unitOf } from '../food/nutrients';
import { DISH_TYPE } from '../food/usda';
import { parseAmount } from '../logging/store';
import { defaultWhen, whenProblem, type When } from '../logging/when';
import { WhenField } from './WhenField';

/** Re-renders every minute (clocks and countdowns). */
export function useMinute() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);
}

export function MealPicker({ meal, onChange }: { meal: Meal; onChange: (m: Meal) => void }) {
  return (
    <div className="segmented four" role="radiogroup" aria-label="Meal">
      {MEALS.map((m) => (
        <button type="button" key={m} role="radio" aria-checked={meal === m} className={meal === m ? 'on' : ''} onClick={() => onChange(m)}>
          {MEAL_LABEL[m]}
        </button>
      ))}
    </div>
  );
}

const MAIN = ['energy_kcal', 'protein', 'carbs', 'fiber', 'fat'];
const MORE = ['sat_fat', 'sugars', 'added_sugars', 'sodium'];
const MACRO_NAME = Object.fromEntries(MACROS.map((m) => [m.key, m.name]));

/** Calories, protein, carbs, fiber, fat; then the rest that are known. Unknown = "—". */
export function NutrientPreview({ n }: { n: Nutrients }) {
  const [more, setMore] = useState(false);
  const micros = MICROS.filter((m) => n[m.key] != null);
  const row = (key: string, name: string) => (
    <li key={key}>
      <span>{name}</span>
      <span className="num">
        {n[key] == null ? (
          <span className="muted">—</span>
        ) : (
          <>
            {fmtNutrient(n[key], unitOf(key)!)} <span className="muted">{unitOf(key)}</span>
          </>
        )}
      </span>
    </li>
  );
  return (
    <div className="nutrient-preview">
      <ul className="parts">
        {MAIN.map((k) => row(k, MACRO_NAME[k]))}
        {MORE.map((k) => row(k, MACRO_NAME[k]))}
        {more && MACROS.filter((m) => !MAIN.includes(m.key) && !MORE.includes(m.key)).map((m) => row(m.key, m.name))}
        {more && micros.map((m) => row(m.key, m.name))}
      </ul>
      <button type="button" className="text-link" onClick={() => setMore(!more)}>
        {more ? 'Fewer nutrients' : `More nutrients${micros.length ? ` (${micros.length} vitamins & minerals)` : ''}`}
      </button>
    </div>
  );
}

type Scalable = Pick<Food, 'basis' | 'servingGrams' | 'nutrients' | 'portions'>;

export interface AmountValues {
  portion: Portion;
  amount: number;
  meal: Meal;
  /** Date + "HH:mm" (D70). */
  when: When;
}

/** The meal, date and time an entry form starts with. */
export interface MealWhenStart {
  meal: Meal | null;
  when: When;
  lateNight?: boolean;
  baseTime?: string;
}
type MealTime = (meal: Meal, date: string) => string | null;

/**
 * Where a new entry starts: the day shown and now (D70), or the carried meal, date
 * and time ("Add another", D71). A meal that already has entries that day starts at
 * its latest entry's time (D69).
 */
export function newEntryStart(p: { meal: Meal | null; day?: string; carried: When | null; logs: FoodLog[] }): MealWhenStart & { mealTime?: MealTime } {
  if (p.carried) return { meal: p.meal, when: p.carried, baseTime: p.carried.time };
  const w = defaultWhen(p.day);
  const mealTime = (m: Meal, date: string) => latestMealTime(p.logs, date, m);
  const meal = p.meal ?? mealForTime(w.time);
  const t = mealTime(meal, w.date);
  return { meal: p.meal ?? (t ? meal : null), when: { date: w.date, time: t ?? w.time }, lateNight: !t && w.lateNight, baseTime: w.time, mealTime };
}

/**
 * Meal + date + time state. The meal follows the time (D50) until it's picked by hand
 * (or came from the meal's "+ Add"). `mealTime` (new entries, D69): picking a meal moves
 * the time to its latest entry, until the time is changed by hand.
 */
export function useMealWhen(initial: MealWhenStart, mealTime?: MealTime) {
  const [when, setWhen] = useState<When>(initial.when);
  const [meal, setMeal] = useState<Meal>(initial.meal ?? mealForTime(initial.when.time));
  const [mealTouched, setMealTouched] = useState(initial.meal != null);
  const [timeTouched, setTimeTouched] = useState(false);
  return {
    meal,
    when,
    lateNight: initial.lateNight,
    ok: whenProblem(when) == null,
    pickMeal: (m: Meal) => {
      setMeal(m);
      setMealTouched(true);
      if (mealTime && !timeTouched) setWhen({ ...when, time: mealTime(m, when.date) ?? initial.baseTime ?? when.time });
    },
    pickWhen: (w: When) => {
      if (w.time !== when.time) setTimeTouched(true);
      setWhen(w);
      if (!mealTouched && /^\d{2}:\d{2}$/.test(w.time)) setMeal(mealForTime(w.time));
    },
  };
}

export function MealWhenFields({ s }: { s: ReturnType<typeof useMealWhen> }) {
  return (
    <>
      <span className="label">Meal</span>
      <MealPicker meal={s.meal} onChange={s.pickMeal} />
      <WhenField value={s.when} lateNight={s.lateNight} onChange={s.pickWhen} />
    </>
  );
}

/** Portion picker, amount, live preview, meal and time (see useMealWhen). */
export function AmountForm(props: {
  food: Scalable;
  initial: MealWhenStart & { portionLabel: string; amount: number };
  /** New entries (D69): the latest time already logged for a meal on a date. */
  mealTime?: MealTime;
  saveLabel: string;
  /** Hide the meal and time (linking a drink to a food, D65). */
  noMealTime?: boolean;
  onSave: (v: AmountValues) => Promise<void> | void;
  children?: ReactNode; // e.g. a Delete button
}) {
  const { food } = props;
  const [portionLabel, setPortionLabel] = useState(props.initial.portionLabel);
  const [amount, setAmount] = useState(String(props.initial.amount));
  const mw = useMealWhen(props.initial, props.mealTime);
  const [busy, setBusy] = useState(false);

  const portion = food.portions.find((p) => p.label === portionLabel) ?? food.portions[0];
  const n = parseAmount(amount);
  const v = n != null && portion ? entryValues(food, portion, n) : null;
  const validTime = props.noMealTime || mw.ok;

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!v || !validTime || busy) return;
        setBusy(true);
        try {
          await props.onSave({ portion, amount: n!, meal: mw.meal, when: mw.when });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="field-row amount-row">
        <label className="field">
          <span className="label">Amount</span>
          <input className="text big-input" inputMode="decimal" enterKeyHint="done" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Portion</span>
          <select className="text" value={portion?.label} onChange={(e) => setPortionLabel(e.target.value)}>
            {food.portions.map((p) => (
              <option key={p.label} value={p.label}>
                {portionText(p)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {v ? (
        <>
          {v.grams != null && <p className="muted small-text">{fmtNutrient(v.grams, 'g')} g</p>}
          <NutrientPreview n={v.nutrients} />
        </>
      ) : (
        <p className="muted small-text">Type an amount above zero.</p>
      )}
      {!props.noMealTime && <MealWhenFields s={mw} />}
      <button type="submit" className="button primary" disabled={!v || !validTime || busy}>
        {props.saveLabel}
      </button>
      {props.children}
    </form>
  );
}

/** "Nature Valley · 190 kcal per serving" style line for a library food. */
export function foodLine(f: Pick<Food, 'brand' | 'kind' | 'basis' | 'nutrients' | 'portions' | 'usdaDataType' | 'source'>): string {
  const kcal = f.nutrients.energy_kcal;
  const serving = f.portions.find((p) => p.servings === 1);
  const per = f.basis === 'per100g' ? 'per 100 g' : serving ? `per ${portionText(serving)}` : 'per serving';
  const who = f.brand ?? (f.source === 'Claude estimate' ? f.source : f.kind === 'custom' ? 'My food' : f.kind === 'estimate' ? 'Estimate' : f.usdaDataType === 'Branded' ? null : f.usdaDataType === DISH_TYPE ? 'Dish' : 'Whole food');
  return [who, kcal != null ? `${Math.round(kcal)} kcal ${per}` : null].filter(Boolean).join(' · ');
}
