// Food tab (D46, D49–D52): today's totals (carbs and fiber vs the food
// targets, eating window and overnight fast when the window is on), the four
// Water and Caffeine cards right under the totals, then the four meal sections
// with "+ Add".
import { useState } from 'react';
import type { SyncController } from '../coros/useSync';
import { db, type FoodLog, type Meal } from '../db';
import { amountText, durationText, foodDay, MEAL_LABEL, MEALS, outsideWindow, overnightFast, windowOn, windowRangeText, windowStatus, type FoodDay } from '../food/food';
import { fmtNutrient } from '../food/nutrients';
import { useFood, type FoodScreenData } from '../food/store';
import { clock12 } from '../logging/day';
import { goTab, navigate } from '../router';
import { ChevronRight } from '../ui/icons';
import { useMinute } from './FoodParts';
import { Bar, LogCards } from './LogCards';

const LIMIT_COLOR = { ok: 'var(--c-accent)', over: 'var(--c-moderate)' } as const;
const g = (v: number | undefined) => fmtNutrient(v ?? 0, 'g');

export function Food({ s }: { s: SyncController }) {
  const data = useFood(db, s.version);
  useMinute();
  return (
    <main className="tab-page">
      <h1>Food</h1>
      {data && <FoodToday data={data} version={s.version} />}
      <section className="card small">
        <button className="workout" onClick={() => navigate({ name: 'library' })}>
          <span>
            <strong>Food library</strong>
            <span className="muted block">Foods you've logged or created</span>
          </span>
          <span className="chevron">
            <ChevronRight />
          </span>
        </button>
      </section>
    </main>
  );
}

function FoodToday({ data, version }: { data: FoodScreenData; version: number }) {
  const day = foodDay(data.today, data.logs, data.goals);
  return (
    <>
      <TotalsCard day={day} data={data} />
      <div className="food-cards">
        <LogCards version={version} />
      </div>
      {MEALS.map((m) => (
        <MealSection key={m} meal={m} day={day} data={data} />
      ))}
    </>
  );
}

function TotalsCard({ day, data }: { day: FoodDay; data: FoodScreenData }) {
  const [open, setOpen] = useState(false);
  const t = day.totals;
  const w = windowOn(data.goals, data.today);
  return (
    <section className="card food-totals">
      <button className="card-button" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h2 className="card-title">Today</h2>
        <div className="log-value big">
          {fmtNutrient(t.energy_kcal ?? 0, 'kcal')} <span className="unit">kcal</span>
        </div>
        <div className="macro-line muted">
          Protein <strong>{g(t.protein)} g</strong> · Fat <strong>{g(t.fat)} g</strong>
        </div>
        <MacroBar label="Carbs" value={day.carbs} max={day.target.dayCarbsG} color={LIMIT_COLOR[day.carbStatus]} />
        <MacroBar label="Fiber" value={day.fiber} max={day.target.fiberG} color="var(--c-accent)" />
        {open && (
          <ul className="parts more-macros">
            <li>
              <span>Saturated fat</span>
              <span className="num">{g(t.sat_fat)} g</span>
            </li>
            <li>
              <span>Sugars</span>
              <span className="num">{g(t.sugars)} g</span>
            </li>
            <li>
              <span>Added sugars</span>
              <span className="num">{g(t.added_sugars)} g</span>
            </li>
            <li>
              <span>Sodium</span>
              <span className="num">{fmtNutrient(t.sodium ?? 0, 'mg')} mg</span>
            </li>
          </ul>
        )}
        {!open && <div className="log-note">Tap for sat fat, sugars, sodium</div>}
      </button>
      {w && <WindowLine data={data} start={w.start} end={w.end} />}
      <div className="goal-line">
        <span />
        <button className="text-link" onClick={() => navigate({ name: 'goals' })}>
          Edit goals
        </button>
      </div>
    </section>
  );
}

function MacroBar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  return (
    <div className="macro-bar">
      <div className="macro-bar-head">
        <span className="label">{label}</span>
        <span className="num" style={value > max && color !== 'var(--c-accent)' ? { color } : undefined}>
          {g(value)} <span className="muted">/ {max} g</span>
        </span>
      </div>
      <Bar value={value} max={max} color={color} />
    </div>
  );
}

/** "Window 10:30–6:30 · open, 3h 12m left" and the overnight fast. */
function WindowLine({ data, start, end }: { data: FoodScreenData; start: string; end: string }) {
  const now = new Date();
  const st = windowStatus({ start, end }, now);
  const state = st.state === 'open' ? `open, ${durationText(st.minutes)} left` : st.state === 'before' ? `opens in ${durationText(st.minutes)}` : 'closed';
  const fast = overnightFast(data.logs, data.today, now);
  return (
    <div className="window-line">
      <div>
        Window {windowRangeText({ start, end })} · <span style={{ color: st.state === 'open' ? 'var(--c-good)' : undefined }}>{state}</span>
      </div>
      {fast && (
        <div className="muted small-text">
          {fast.ongoing ? `Fasting ${durationText(fast.minutes)} so far` : `Last night's fast ${durationText(fast.minutes)}`}
        </div>
      )}
    </div>
  );
}

function MealSection({ meal, day, data }: { meal: Meal; day: FoodDay; data: FoodScreenData }) {
  const m = day.meals[meal];
  const over = m.status === 'over';
  return (
    <section className="card meal-card">
      <div className="meal-head">
        <h2 className="card-title">{MEAL_LABEL[meal]}</h2>
        {m.logs.length > 0 && (
          <span className="small-text num" style={over ? { color: 'var(--c-moderate)' } : undefined}>
            {g(m.carbs)} / {day.target.mealCarbsG} g carbs
          </span>
        )}
      </div>
      {m.logs.length > 0 && (
        <ul className="entries">
          {m.logs.map((l) => (
            <FoodEntryRow key={l.id} log={l} outside={outsideWindow(data.goals, l)} />
          ))}
        </ul>
      )}
      <button className="button secondary small add-food" onClick={() => navigate({ name: 'foodAdd', meal })}>
        + Add
      </button>
    </section>
  );
}

export const amountLabel = (l: Pick<FoodLog, 'amount' | 'portionLabel'>) => amountText(l.amount, l.portionLabel);

function FoodEntryRow({ log, outside }: { log: FoodLog; outside: boolean }) {
  const n = log.nutrients;
  return (
    <li>
      <button className="entry food-entry" onClick={() => navigate({ name: 'foodEntry', id: String(log.id) })}>
        <span className="food-entry-main">
          <span className="one-line">{log.foodName}</span>
          <span className="muted small-text block one-line">
            {amountLabel(log)} · {clock12(log.at)}
            {outside && <span className="tag outside">outside window</span>}
          </span>
        </span>
        <span className="food-entry-nums num">
          <span>{fmtNutrient(n.energy_kcal ?? 0, 'kcal')} kcal</span>
          <span className="muted small-text block">{g(n.carbs)} g carbs</span>
        </span>
      </button>
    </li>
  );
}

/** Today's Food tile: "1,420 kcal" and "88 g carbs · 21 g fiber" (full width). */
export function FoodTile({ version }: { version: number }) {
  const data = useFood(db, version);
  if (!data) return null;
  const day = foodDay(data.today, data.logs, data.goals);
  const empty = day.meals.breakfast.logs.length + day.meals.lunch.logs.length + day.meals.dinner.logs.length + day.meals.snack.logs.length === 0;
  return (
    <section className="card tile wide-tile">
      <button className="card-button" onClick={() => goTab('food')}>
        <h2 className="card-title">Food</h2>
        <div className="log-value">
          {fmtNutrient(day.totals.energy_kcal ?? 0, 'kcal')} <span className="unit">kcal</span>
        </div>
        <div className="log-note one-line" style={day.carbStatus === 'over' ? { color: 'var(--c-moderate)' } : undefined}>
          {empty ? 'Nothing logged yet' : `${g(day.carbs)} g carbs · ${g(day.fiber)} g fiber`}
        </div>
      </button>
    </section>
  );
}
