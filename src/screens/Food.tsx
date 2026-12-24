// Food tab (D46, D49–D52, D58–D61): today's totals (the per-day nutrient goals,
// supplements counted, the full nutrient panel with %DV and upper limits, the
// eating window and overnight fast when the window is on), the Water and
// Caffeine cards right under the totals, then the four meal sections with
// their per-meal goals and "+ Add".
import { useState } from 'react';
import type { SyncController } from '../coros/useSync';
import { db, type FoodLog, type Meal } from '../db';
import {
  amountText,
  anyOver,
  durationText,
  foodDay,
  logLabel,
  MEAL_LABEL,
  MEALS,
  outsideWindow,
  overnightFast,
  windowOn,
  windowRangeText,
  windowStatus,
  type FoodDay,
  type GoalProgress,
} from '../food/food';
import { barMax, goalValueText, STATUS_COLOR } from '../food/nutrientGoals';
import { fmtNutrient, foodNutrient, unitOf, type FoodUnit } from '../food/nutrients';
import { dayNutrition, rowsBySection, supplementLine, type DayNutrition, type PanelRow } from '../food/panel';
import { approveUpperLimit, removeApproval, restoreApproval, setIncludeSupplements, useFood, type FoodScreenData } from '../food/store';
import { formatAmount } from '../supplements/ingredients';
import { shortDate } from '../supplements/supplements';
import { clock12 } from '../logging/day';
import { goTab, navigate, setDay } from '../router';
import { dayText, viewDay } from '../logging/when';
import { isoDate } from '../util/time';
import { DateControl } from './DateControl';
import { ChevronRight } from '../ui/icons';
import { useToast } from '../ui/Toast';
import { useMinute } from './FoodParts';
import { Bar, LogCards } from './LogCards';
import { SaveMealSheet } from './SavedMeals';

const g = (v: number | undefined) => fmtNutrient(v ?? 0, 'g');
const fmtKey = (v: number | null | undefined, key: string) => fmtNutrient(v, (unitOf(key) ?? 'g') as FoodUnit);
const shortName = (key: string) => (foodNutrient(key)?.name ?? key).toLowerCase();

/** The shown day's food + supplement nutrition (the totals every card uses). */
export function nutritionOf(data: FoodScreenData): DayNutrition {
  return dayNutrition(data.logs, data.supplementLogs, data.supplementItems, data.day, { includeSupplements: data.includeSupplements, approvals: data.approvals });
}

/** The Food tab, on today or a past day (`day`, from the address: D70). */
export function Food({ s, day: routeDay }: { s: SyncController; day?: string }) {
  useMinute();
  const today = isoDate(new Date());
  const day = viewDay(routeDay);
  const data = useFood(db, s.version, day);
  return (
    <main className="tab-page food-day">
      <h1>Food</h1>
      <DateControl date={day} today={today} onChange={(d) => setDay(d >= today ? null : d)} />
      {day !== today && (
        <button className="text-link back-today" onClick={() => setDay(null)}>
          Back to today
        </button>
      )}
      {data && data.day === day && <FoodToday data={data} version={s.version} />}
      <section className="card small">
        <button className="workout" onClick={() => navigate({ name: 'savedMeals' })}>
          <span className="row-text">
            <strong>Saved meals</strong>
            <span className="muted block">Rename, change items or delete</span>
          </span>
          <span className="chevron">
            <ChevronRight />
          </span>
        </button>
      </section>
      <section className="card small">
        <button className="workout" onClick={() => navigate({ name: 'library' })}>
          <span className="row-text">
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
  const nutrition = nutritionOf(data);
  const day = foodDay(data.day, data.logs, data.goals, nutrition.totals);
  return (
    <>
      <TotalsCard day={day} data={data} nutrition={nutrition} />
      <div className="food-cards">
        <LogCards version={version} day={data.day} />
      </div>
      {MEALS.map((m) => (
        <MealSection key={m} meal={m} day={day} data={data} />
      ))}
    </>
  );
}

function TotalsCard({ day, data, nutrition }: { day: FoodDay; data: FoodScreenData; nutrition: DayNutrition }) {
  const [open, setOpen] = useState(false);
  const t = nutrition.totals;
  const w = windowOn(data.goals, data.day);
  const supp = nutrition.supplements;
  const suppText = supplementLine(supp.nutrients, (v, key) => fmtKey(v, key));
  const above = nutrition.aboveUpper.length;
  return (
    <section className="card food-totals">
      <h2 className="card-title">{dayText(data.day, data.today)}</h2>
      <div className="log-value big">
        {fmtNutrient(t.energy_kcal ?? 0, 'kcal')} <span className="unit">kcal</span>
      </div>
      <div className="macro-line muted">
        Protein <strong>{g(t.protein)} g</strong> · Fat <strong>{g(t.fat)} g</strong> · Carbs <strong>{g(t.carbs)} g</strong>
      </div>
      {day.dayGoals.map((p) => (
        <GoalBar key={p.goal.goalId} p={p} />
      ))}
      {supp.doses > 0 && (
        <div className="supp-line">
          <span className="row-text small-text">
            <span className={data.includeSupplements ? '' : 'muted'}>Supplements</span>
            {suppText && <span className="muted"> · {suppText}</span>}
            {!data.includeSupplements && <span className="muted"> · not in totals</span>}
          </span>
        </div>
      )}
      {above > 0 && (
        <button className="text-link amber-note" onClick={() => setOpen(true)}>
          {above === 1 ? '1 nutrient above upper limit' : `${above} nutrients above upper limit`}
        </button>
      )}
      <button className="button secondary small all-nutrients" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide nutrients' : 'All nutrients'}
      </button>
      {open && <NutrientPanel data={data} nutrition={nutrition} />}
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

/** A nutrient goal: label, "37 / 50 g" (range: "80 g · 60–100 g"), bar. Over a max amber; a met min mint; otherwise neutral. */
export function GoalBar({ p }: { p: GoalProgress }) {
  const { goal, value, status } = p;
  const name = foodNutrient(goal.key)?.name ?? goal.key;
  const target = barMax(goal);
  const unit = unitOf(goal.key) ?? 'g';
  const color = STATUS_COLOR[status];
  return (
    <div className="macro-bar">
      <div className="macro-bar-head">
        <span className="label row-text one-line">{name}</span>
        <span className="num" style={status === 'over' ? { color } : undefined}>
          {fmtKey(value, goal.key)}
          {goal.type === 'range' ? <span className="muted"> {unit} · {goalValueText(goal)}</span> : <span className="muted"> / {fmtKey(target, goal.key)} {unit}</span>}
        </span>
      </div>
      <Bar value={value ?? 0} max={target} color={color} />
    </div>
  );
}

/** All nutrients (D59): sections, %DV, the food / supplements split, upper limits (D60). */
function NutrientPanel({ data, nutrition }: { data: FoodScreenData; nutrition: DayNutrition }) {
  const [detail, setDetail] = useState<string | null>(null);
  const supp = nutrition.supplements;
  return (
    <div className="nutrient-panel">
      {nutrition.supplements.doses > 0 && (
        <label className="toggle">
          <input type="checkbox" checked={data.includeSupplements} onChange={(e) => setIncludeSupplements(db, e.target.checked)} />
          <span>Include supplements</span>
        </label>
      )}
      {nutrition.rows.length === 0 && <p className="muted small-text">Nothing logged yet.</p>}
      {rowsBySection(nutrition.rows).map(({ section, rows }) => (
        <div key={section}>
          <h3 className="panel-section">{section}</h3>
          <ul className="parts nutrient-rows">
            {rows.map((r) => (
              <NutrientRow key={r.key} r={r} today={data.today} open={detail === r.key} onToggle={() => setDetail(detail === r.key ? null : r.key)} />
            ))}
          </ul>
        </div>
      ))}
      {supp.other.length > 0 && (
        <>
          <h3 className="panel-section">Other (supplements)</h3>
          <ul className="parts nutrient-rows">
            {supp.other.map((o) => (
              <li key={`${o.name}|${o.unit}`} className="list-row">
                <span className="row-text clamp-2">{o.name}</span>
                <span className="row-nums num">
                  {formatAmount(Math.round(o.amount * 100) / 100)}
                  {o.unit === 'other' ? '' : ` ${o.unit}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {supp.notConverted.length > 0 && (
        <>
          <h3 className="panel-section">Not converted</h3>
          <p className="muted small-text">Taken but not added to the totals: the unit can't be converted exactly.</p>
          <ul className="parts nutrient-rows">
            {supp.notConverted.map((n) => (
              <li key={`${n.key ?? n.name}|${n.unit}`} className="list-row">
                <span className="row-text">
                  <span className="clamp-2">{n.name}</span>
                  <span className="muted small-text block">not converted ({n.reason})</span>
                </span>
                <span className="row-nums num">
                  {formatAmount(Math.round(n.amount * 100) / 100)} {n.unit}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small-text">%DV: FDA Daily Values for adults. Upper limits: adult values (NIH). Informational only.</p>
    </div>
  );
}

function NutrientRow({ r, today, open, onToggle }: { r: PanelRow; today: string; open: boolean; onToggle: () => void }) {
  const toast = useToast();
  const unit = r.unit;
  const split = r.supplements != null && r.supplements > 0;
  return (
    <li className="nutrient-row">
      <button className="list-row nutrient-button" onClick={onToggle} aria-expanded={open}>
        <span className="row-text">
          <span className="clamp-2">{r.name}</span>
          {split && (
            <span className="muted small-text block">
              food {fmtNutrient(r.food, unit)} / supplements {fmtNutrient(r.supplements, unit)}
            </span>
          )}
          {r.warn && <span className="amber small-text block">Above upper limit ({fmtNutrient(r.upper!.limit.amount, unit)} {unit})</span>}
          {r.approved && r.upper?.above && <span className="muted small-text block">Provider-approved since {shortDate(r.approved.since, true)}</span>}
        </span>
        <span className="row-nums num">
          <span>
            {fmtNutrient(r.total, unit)} {unit}
          </span>
          <span className="muted small-text block">{r.dv != null ? `${r.dv}% DV` : ''}</span>
        </span>
      </button>
      {open && (
        <div className="nutrient-detail small-text">
          {r.upper ? (
            <>
              <p>
                Adult upper limit: {fmtNutrient(r.upper.limit.amount, unit)} {unit} a day
                {r.upper.limit.supplementsOnly ? ', from supplements only' : ''}. Counted this day: {fmtNutrient(r.upper.counted, unit)} {unit}.
              </p>
              {r.upper.limit.note && <p className="muted">{r.upper.limit.note}</p>}
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={!!r.approved}
                  onChange={async (e) => {
                    if (e.target.checked) {
                      await approveUpperLimit(db, r.key, today);
                      toast(`${r.name}: provider-approved`, () => removeApproval(db, r.key).then(() => undefined));
                    } else {
                      const old = await removeApproval(db, r.key);
                      if (old) toast(`${r.name}: approval removed`, () => restoreApproval(db, old));
                    }
                  }}
                />
                <span>Provider-approved{r.approved ? ` since ${shortDate(r.approved.since, true)}` : ''}</span>
              </label>
            </>
          ) : (
            <p className="muted">No adult upper limit.</p>
          )}
        </div>
      )}
    </li>
  );
}

/** "Window 10:30–6:30 · open, 3h 12m left" and the overnight fast. */
function WindowLine({ data, start, end }: { data: FoodScreenData; start: string; end: string }) {
  const now = new Date();
  const isToday = data.day === data.today;
  const st = windowStatus({ start, end }, now);
  const state = st.state === 'open' ? `open, ${durationText(st.minutes)} left` : st.state === 'before' ? `opens in ${durationText(st.minutes)}` : 'closed';
  const fast = overnightFast(data.logs, data.day, now);
  return (
    <div className="window-line">
      <div>
        Window {windowRangeText({ start, end })}
        {isToday && (
          <>
            {' · '}
            <span style={{ color: st.state === 'open' ? 'var(--c-good)' : undefined }}>{state}</span>
          </>
        )}
      </div>
      {fast && (
        <div className="muted small-text">
          {fast.ongoing ? `Fasting ${durationText(fast.minutes)} so far` : `${isToday ? "Last night's" : 'Overnight'} fast ${durationText(fast.minutes)}`}
        </div>
      )}
    </div>
  );
}

/** "37 / 50 g carbs" for each per-meal goal (amber when over a max). */
function MealGoals({ goals }: { goals: GoalProgress[] }) {
  return (
    <span className="meal-goals small-text num">
      {goals.map((p, i) => (
        <span key={p.goal.goalId} style={p.status === 'over' ? { color: 'var(--c-moderate)' } : p.status === 'met' && p.goal.type !== 'max' ? { color: 'var(--c-accent)' } : undefined}>
          {i > 0 && <span className="muted"> · </span>}
          {fmtKey(p.value, p.goal.key)}
          {p.goal.type === 'range' ? ` (${goalValueText(p.goal)})` : ` / ${fmtKey(barMax(p.goal), p.goal.key)} ${unitOf(p.goal.key)}`} {shortName(p.goal.key)}
        </span>
      ))}
    </span>
  );
}

function MealSection({ meal, day, data }: { meal: Meal; day: FoodDay; data: FoodScreenData }) {
  const m = day.meals[meal];
  const [saving, setSaving] = useState(false);
  return (
    <section className="card meal-card">
      <div className="meal-head">
        <h2 className="card-title">{MEAL_LABEL[meal]}</h2>
        {m.logs.length > 0 && m.goals.length > 0 && <MealGoals goals={m.goals} />}
      </div>
      {m.logs.length > 0 && (
        <ul className="entries">
          {m.logs.map((l) => (
            <FoodEntryRow key={l.id} log={l} name={logLabel(l, data.foods)} outside={outsideWindow(data.goals, l)} />
          ))}
        </ul>
      )}
      <div className="button-row meal-actions">
        <button className="button secondary small" onClick={() => navigate({ name: 'foodAdd', meal })}>
          + Add
        </button>
        {m.logs.length > 0 && (
          <button className="button secondary small" onClick={() => setSaving(true)}>
            Save as meal
          </button>
        )}
      </div>
      {saving && <SaveMealSheet meal={meal} logs={m.logs} foods={data.foods} onClose={() => setSaving(false)} />}
    </section>
  );
}

export const amountLabel = (l: Pick<FoodLog, 'amount' | 'portionLabel'>) => amountText(l.amount, l.portionLabel);

function FoodEntryRow({ log, name, outside }: { log: FoodLog; name: string; outside: boolean }) {
  const n = log.nutrients;
  return (
    <li>
      <button className="entry list-row" onClick={() => navigate({ name: 'foodEntry', id: String(log.id) })}>
        <span className="row-text">
          <span className="clamp-2">{name}</span>
          <span className="muted small-text block clamp-2">
            {amountLabel(log)} · {clock12(log.at)}
            {log.kind === 'estimate' && <span className="tag linked">estimate</span>}
            {outside && <span className="tag outside">outside window</span>}
            {log.caffeineEntryId != null && (
              <span className="tag linked" aria-label="Logged with a caffeine drink">
                ☕
              </span>
            )}
          </span>
        </span>
        <span className="row-nums num">
          <span>{fmtNutrient(n.energy_kcal ?? 0, 'kcal')} kcal</span>
          <span className="muted small-text block">{g(n.carbs)} g carbs</span>
        </span>
      </button>
    </li>
  );
}

/** Today's Food tile: "1,420 kcal" and the first two day goals ("88 g carbs · 21 g fiber"), amber when one is over (full width). */
export function FoodTile({ version }: { version: number }) {
  const data = useFood(db, version);
  if (!data) return null;
  const nutrition = nutritionOf(data);
  const day = foodDay(data.day, data.logs, data.goals, nutrition.totals);
  const empty = MEALS.every((m) => day.meals[m].logs.length === 0);
  const shown = day.dayGoals.slice(0, 2);
  const line = shown.length
    ? shown.map((p) => `${fmtKey(p.value ?? 0, p.goal.key)} ${unitOf(p.goal.key)} ${shortName(p.goal.key)}`).join(' · ')
    : `${g(nutrition.totals.protein)} g protein · ${g(nutrition.totals.carbs)} g carbs`;
  return (
    <section className="card tile wide-tile">
      <button className="card-button" onClick={() => goTab('food')}>
        <h2 className="card-title">Food</h2>
        <div className="log-value">
          {fmtNutrient(nutrition.totals.energy_kcal ?? 0, 'kcal')} <span className="unit">kcal</span>
        </div>
        <div className="log-note one-line" style={anyOver(shown) ? { color: 'var(--c-moderate)' } : undefined}>
          {empty ? 'Nothing logged yet' : line}
        </div>
      </button>
    </section>
  );
}
