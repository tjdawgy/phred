// Shared pieces of the food screens: the amount form (portion, amount, live
// nutrient preview, meal and time), the meal picker and the nutrient preview.
import { useEffect, useState, type ReactNode } from 'react';
import type { Food, Meal, Nutrients, Portion } from '../db';
import { entryValues, MEAL_LABEL, MEALS, mealForTime, portionText } from '../food/food';
import { fmtNutrient, MACROS, MICROS, unitOf } from '../food/nutrients';
import { parseAmount } from '../logging/store';
import { whenProblem, type When } from '../logging/when';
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

/**
 * Portion picker, amount, live preview, meal and time. The meal follows the
 * time (D50) until it's picked by hand (or came from the meal's "+ Add").
 */
export function AmountForm(props: {
  food: Scalable;
  initial: { portionLabel: string; amount: number; meal: Meal | null; when: When; lateNight?: boolean; baseTime?: string };
  /** New entries (D69): the latest time already logged for a meal on a date. Picking that meal moves the time there (until the time is changed by hand). */
  mealTime?: (meal: Meal, date: string) => string | null;
  saveLabel: string;
  /** Hide the meal and time (linking a drink to a food, D65). */
  noMealTime?: boolean;
  onSave: (v: AmountValues) => Promise<void> | void;
  children?: ReactNode; // e.g. a Delete button
}) {
  const { food } = props;
  const [portionLabel, setPortionLabel] = useState(props.initial.portionLabel);
  const [amount, setAmount] = useState(String(props.initial.amount));
  const [when, setWhen] = useState<When>(props.initial.when);
  const [meal, setMeal] = useState<Meal>(props.initial.meal ?? mealForTime(props.initial.when.time));
  const [mealTouched, setMealTouched] = useState(props.initial.meal != null);
  const [timeTouched, setTimeTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const portion = food.portions.find((p) => p.label === portionLabel) ?? food.portions[0];
  const n = parseAmount(amount);
  const v = n != null && portion ? entryValues(food, portion, n) : null;
  const validTime = props.noMealTime || whenProblem(when) == null;

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!v || !validTime || busy) return;
        setBusy(true);
        try {
          await props.onSave({ portion, amount: n!, meal, when });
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
      {!props.noMealTime && (
        <>
      <span className="label">Meal</span>
      <MealPicker
        meal={meal}
        onChange={(m) => {
          setMeal(m);
          setMealTouched(true);
          if (props.mealTime && !timeTouched) setWhen({ ...when, time: props.mealTime(m, when.date) ?? props.initial.baseTime ?? when.time });
        }}
      />
      <WhenField
        value={when}
        lateNight={props.initial.lateNight}
        onChange={(w) => {
          if (w.time !== when.time) setTimeTouched(true);
          setWhen(w);
          if (!mealTouched && /^\d{2}:\d{2}$/.test(w.time)) setMeal(mealForTime(w.time));
        }}
      />
        </>
      )}
      <button type="submit" className="button primary" disabled={!v || !validTime || busy}>
        {props.saveLabel}
      </button>
      {props.children}
    </form>
  );
}

/** "Nature Valley · 190 kcal per serving" style line for a library food. */
export function foodLine(f: Pick<Food, 'brand' | 'kind' | 'basis' | 'nutrients' | 'portions' | 'usdaDataType'>): string {
  const kcal = f.nutrients.energy_kcal;
  const serving = f.portions.find((p) => p.servings === 1);
  const per = f.basis === 'per100g' ? 'per 100 g' : serving ? `per ${portionText(serving)}` : 'per serving';
  const who = f.brand ?? (f.kind === 'custom' ? 'My food' : f.kind === 'estimate' ? 'Estimate' : f.usdaDataType === 'Branded' ? null : 'Whole food');
  return [who, kcal != null ? `${Math.round(kcal)} kcal ${per}` : null].filter(Boolean).join(' · ');
}
