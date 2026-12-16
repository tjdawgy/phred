// Goals: every target in one place. Saving makes a new version starting today,
// so past days keep the goal they had.
import { useEffect, useState, type ReactNode } from 'react';
import { db, type CaffeineTarget, type EatingWindowTarget, type FoodTarget, type SleepTarget, type WaterTarget, type WeightTarget } from '../db';
import { goalOn, saveGoal, useGoals, waterGoal, WEEKDAYS, type Goals as GoalsData } from '../goals';
import { parseAmount } from '../logging/store';
import { cutoffLabel, fmt } from '../logging/summary';
import { hoursMinutes } from '../readiness';
import { isoDate } from '../util/time';
import { BackBar } from './BackBar';
import { NumberField } from './logParts';
import { listWeights, WEIGHTS_EVENT } from '../weight/store';
import { DEFAULT_TARGET_FACTOR, parseWeight, resolveWeightGoal, type WeighIn } from '../weight/weight';

const longDay = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

/** A whole number or decimal ≥ 0 (for steps and bonuses that may be 0). */
const zeroOrMore = (s: string) => {
  if (s.trim() === '0') return 0;
  return parseAmount(s);
};

export function Goals() {
  const goals = useGoals(db);
  if (!goals) return <main />;
  const today = isoDate(new Date());
  return (
    <main>
      <BackBar title="Goals" />
      <p className="muted small-text">Saving a goal starts it today. Past days keep the goal they had.</p>
      <WaterGoal goals={goals} today={today} />
      <CaffeineGoal goals={goals} today={today} />
      <SleepGoal goals={goals} today={today} />
      <WeightGoal goals={goals} today={today} />
      <FoodGoal goals={goals} today={today} />
      <EatingWindowGoal goals={goals} today={today} />
    </main>
  );
}

function GoalCard(props: { title: string; current: string; since: string; children: ReactNode; valid: boolean; onSave: () => Promise<void> }) {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <h2>{props.title}</h2>
      <section className="card">
        <div className="goal-current">
          <div className="big-value">{props.current}</div>
          <div className="muted small-text">since {longDay(props.since)}</div>
        </div>
        {props.children}
        <button
          className="button primary"
          disabled={!props.valid}
          onClick={async () => {
            await props.onSave();
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
          }}
        >
          {saved ? 'Saved' : `Save ${props.title.toLowerCase()} goal`}
        </button>
      </section>
    </>
  );
}

function WaterGoal({ goals, today }: { goals: GoalsData; today: string }) {
  const g = goalOn(goals, 'water', today);
  const init = (t: WaterTarget) => ({
    mode: t.mode,
    fixedOz: String(t.fixedOz),
    rampStart: t.rampStart,
    startOz: String(t.startOz),
    stepOz: String(t.stepOz),
    stepDay: t.stepDay,
    goalOz: String(t.goalOz),
    activeBonusOz: String(t.activeBonusOz),
    activeMinutes: String(t.activeMinutes),
  });
  const [f, setF] = useState(() => init(g));
  // Reload the form when a different version is in effect (e.g. just saved).
  useEffect(() => setF(init(g)), [g.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = {
    fixedOz: parseAmount(f.fixedOz),
    startOz: parseAmount(f.startOz),
    stepOz: zeroOrMore(f.stepOz),
    goalOz: parseAmount(f.goalOz),
    activeBonusOz: zeroOrMore(f.activeBonusOz),
    activeMinutes: zeroOrMore(f.activeMinutes),
  };
  const valid =
    n.activeBonusOz != null &&
    n.activeMinutes != null &&
    (f.mode === 'fixed' ? n.fixedOz != null : /^\d{4}-\d{2}-\d{2}$/.test(f.rampStart) && n.startOz != null && n.stepOz != null && n.goalOz != null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  const todayOz = waterGoal(g, today, null).baseOz;
  const current =
    g.mode === 'fixed'
      ? `${fmt(g.fixedOz)} oz a day`
      : `${fmt(todayOz)} oz today`;
  const detail =
    g.mode === 'ramp'
      ? `Ramp: ${fmt(g.startOz)} oz, +${fmt(g.stepOz)} oz each ${WEEKDAYS[g.stepDay]}, up to ${fmt(g.goalOz)} oz.`
      : 'Fixed amount.';

  return (
    <GoalCard
      title="Water"
      current={current}
      since={g.startDate}
      valid={valid}
      onSave={() =>
        saveGoal(db, {
          kind: 'water',
          mode: f.mode,
          fixedOz: n.fixedOz ?? g.fixedOz,
          rampStart: f.rampStart,
          startOz: n.startOz ?? g.startOz,
          stepOz: n.stepOz ?? g.stepOz,
          stepDay: f.stepDay,
          goalOz: n.goalOz ?? g.goalOz,
          activeBonusOz: n.activeBonusOz!,
          activeMinutes: n.activeMinutes!,
          source: 'manual',
        })
      }
    >
      <p className="muted small-text">
        {detail} Active days (COROS exercise ≥ {fmt(g.activeMinutes)} min) add {fmt(g.activeBonusOz)} oz.
      </p>
      <div className="segmented" role="radiogroup" aria-label="Water goal mode">
        {(['fixed', 'ramp'] as const).map((m) => (
          <button key={m} role="radio" aria-checked={f.mode === m} className={f.mode === m ? 'on' : ''} onClick={() => setF({ ...f, mode: m })}>
            {m === 'fixed' ? 'Fixed' : 'Ramp'}
          </button>
        ))}
      </div>
      {f.mode === 'fixed' ? (
        <NumberField label="Water per day (oz)" value={f.fixedOz} onChange={set('fixedOz')} />
      ) : (
        <>
          <label className="field">
            <span className="label">Ramp starts the week of</span>
            <input className="text" type="date" value={f.rampStart} onChange={(e) => set('rampStart')(e.target.value)} />
          </label>
          <div className="field-row">
            <NumberField label="Start (oz)" value={f.startOz} onChange={set('startOz')} />
            <NumberField label="Step per week (oz)" value={f.stepOz} onChange={set('stepOz')} />
          </div>
          <div className="field-row">
            <label className="field">
              <span className="label">Step day</span>
              <select className="text" value={f.stepDay} onChange={(e) => setF({ ...f, stepDay: Number(e.target.value) })}>
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <NumberField label="Final goal (oz)" value={f.goalOz} onChange={set('goalOz')} />
          </div>
        </>
      )}
      <div className="field-row">
        <NumberField label="Active-day bonus (oz)" value={f.activeBonusOz} onChange={set('activeBonusOz')} />
        <NumberField label="Active day = exercise ≥ (min)" value={f.activeMinutes} onChange={set('activeMinutes')} />
      </div>
    </GoalCard>
  );
}

function CaffeineGoal({ goals, today }: { goals: GoalsData; today: string }) {
  const g: CaffeineTarget = goalOn(goals, 'caffeine', today);
  const [cap, setCap] = useState(String(g.capMg));
  const [cutoff, setCutoff] = useState(g.cutoff);
  useEffect(() => {
    setCap(String(g.capMg));
    setCutoff(g.cutoff);
  }, [g.id, g.capMg, g.cutoff]);
  const capValue = parseAmount(cap);
  return (
    <GoalCard
      title="Caffeine"
      current={`${fmt(g.capMg)} mg a day`}
      since={g.startDate}
      valid={capValue != null && /^\d{2}:\d{2}$/.test(cutoff)}
      onSave={() => saveGoal(db, { kind: 'caffeine', capMg: capValue!, cutoff, source: 'manual' })}
    >
      <p className="muted small-text">Cap per day. Caffeine at or after {cutoffLabel(g.cutoff)} counts as late.</p>
      <div className="field-row">
        <NumberField label="Daily cap (mg)" value={cap} onChange={setCap} />
        <label className="field">
          <span className="label">Late after</span>
          <input className="text" type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
        </label>
      </div>
    </GoalCard>
  );
}

function SleepGoal({ goals, today }: { goals: GoalsData; today: string }) {
  const g: SleepTarget = goalOn(goals, 'sleep', today);
  const [hours, setHours] = useState(fmt(g.targetMin / 60));
  useEffect(() => setHours(fmt(g.targetMin / 60)), [g.id, g.targetMin]);
  const h = parseAmount(hours);
  const valid = h != null && h <= 24;
  return (
    <GoalCard
      title="Sleep"
      current={`${hoursMinutes(g.targetMin)} asleep`}
      since={g.startDate}
      valid={valid}
      onSave={() => saveGoal(db, { kind: 'sleep', targetMin: Math.round(h! * 60), source: 'manual' })}
    >
      <p className="muted small-text">Used by the Sleep card and Readiness.</p>
      <NumberField label="Target hours asleep (e.g. 7.5)" value={hours} onChange={setHours} />
    </GoalCard>
  );
}

/** Weigh-ins (date and lb only), reloaded when they change. */
function useWeighIns(): WeighIn[] {
  const [rows, setRows] = useState<WeighIn[]>([]);
  useEffect(() => {
    const load = () => listWeights(db).then((w) => setRows(w.map(({ date, lb }) => ({ date, lb }))));
    load();
    window.addEventListener(WEIGHTS_EVENT, load);
    return () => window.removeEventListener(WEIGHTS_EVENT, load);
  }, []);
  return rows;
}

function WeightGoal({ goals, today }: { goals: GoalsData; today: string }) {
  const g: WeightTarget = goalOn(goals, 'weight', today);
  const weighIns = useWeighIns();
  const [fromDate, setFromDate] = useState(g.fromDate);
  const [start, setStart] = useState(g.startLb == null ? '' : g.startLb.toFixed(1));
  const [target, setTarget] = useState(g.targetLb == null ? '' : g.targetLb.toFixed(1));
  useEffect(() => {
    setFromDate(g.fromDate);
    setStart(g.startLb == null ? '' : g.startLb.toFixed(1));
    setTarget(g.targetLb == null ? '' : g.targetLb.toFixed(1));
  }, [g.id, g.fromDate, g.startLb, g.targetLb]);

  const startLb = start.trim() === '' ? null : parseWeight(start);
  const targetLb = target.trim() === '' ? null : parseWeight(target);
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && (start.trim() === '' || startLb != null) && (target.trim() === '' || targetLb != null);
  const resolved = resolveWeightGoal(g, weighIns);
  const preview = resolveWeightGoal({ fromDate, startLb, targetLb }, weighIns);
  const pct = Math.round((1 - DEFAULT_TARGET_FACTOR) * 100);

  return (
    <GoalCard
      title="Weight"
      current={resolved ? `${resolved.startLb.toFixed(1)} → ${resolved.targetLb.toFixed(1)} lb` : 'Set after your first weigh-in'}
      since={g.startDate}
      valid={valid}
      onSave={() => saveGoal(db, { kind: 'weight', fromDate, startLb, targetLb, source: 'manual' })}
    >
      <p className="muted small-text">
        Leave start blank to use your first weigh-in on or after the start date. Leave target blank for {pct}% below the start
        {preview ? ` (${preview.targetLb.toFixed(1)} lb)` : ''}.
      </p>
      <label className="field">
        <span className="label">Start date</span>
        <input className="text" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
      </label>
      <div className="field-row">
        <NumberField label="Start weight (lb)" value={start} onChange={setStart} />
        <NumberField label="Target (lb)" value={target} onChange={setTarget} />
      </div>
    </GoalCard>
  );
}

function FoodGoal({ goals, today }: { goals: GoalsData; today: string }) {
  const g: FoodTarget = goalOn(goals, 'food', today);
  const [meal, setMeal] = useState(String(g.mealCarbsG));
  const [day, setDay] = useState(String(g.dayCarbsG));
  const [fiber, setFiber] = useState(String(g.fiberG));
  useEffect(() => {
    setMeal(String(g.mealCarbsG));
    setDay(String(g.dayCarbsG));
    setFiber(String(g.fiberG));
  }, [g.id, g.mealCarbsG, g.dayCarbsG, g.fiberG]);
  const n = { meal: parseAmount(meal), day: parseAmount(day), fiber: parseAmount(fiber) };
  return (
    <GoalCard
      title="Food"
      current={`Carbs ≤ ${fmt(g.dayCarbsG)} g · fiber ${fmt(g.fiberG)} g`}
      since={g.startDate}
      valid={n.meal != null && n.day != null && n.fiber != null}
      onSave={() => saveGoal(db, { kind: 'food', mealCarbsG: n.meal!, dayCarbsG: n.day!, fiberG: n.fiber!, source: 'manual' })}
    >
      <p className="muted small-text">
        Carbs over a limit turn amber (≤ {fmt(g.mealCarbsG)} g per meal, ≤ {fmt(g.dayCarbsG)} g per day). Fiber is a goal to reach. Calories, protein and fat
        are shown without targets.
      </p>
      <div className="field-row">
        <NumberField label="Carbs per meal ≤ (g)" value={meal} onChange={setMeal} />
        <NumberField label="Carbs per day ≤ (g)" value={day} onChange={setDay} />
      </div>
      <NumberField label="Fiber per day (g)" value={fiber} onChange={setFiber} />
    </GoalCard>
  );
}

function EatingWindowGoal({ goals, today }: { goals: GoalsData; today: string }) {
  const g: EatingWindowTarget = goalOn(goals, 'eatingWindow', today);
  const [enabled, setEnabled] = useState(g.enabled);
  const [start, setStart] = useState(g.start);
  const [end, setEnd] = useState(g.end);
  useEffect(() => {
    setEnabled(g.enabled);
    setStart(g.start);
    setEnd(g.end);
  }, [g.id, g.enabled, g.start, g.end]);
  const timesOk = /^\d{2}:\d{2}$/.test(start) && /^\d{2}:\d{2}$/.test(end) && end > start;
  return (
    <GoalCard
      title="Eating window"
      current={g.enabled ? `${cutoffLabel(g.start)} – ${cutoffLabel(g.end)}` : 'Off'}
      since={g.startDate}
      valid={!enabled || timesOk}
      onSave={() => saveGoal(db, { kind: 'eatingWindow', enabled, start, end, source: 'manual' })}
    >
      <p className="muted small-text">
        Optional. When on, Food shows whether the window is open and how long is left, tags entries outside it, and shows last night's fasting hours.
        Turning it on or off starts today; past days keep what they had.
      </p>
      <label className="toggle">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Use an eating window</span>
      </label>
      {enabled && (
        <div className="field-row">
          <label className="field">
            <span className="label">Opens</span>
            <input className="text" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="field">
            <span className="label">Closes</span>
            <input className="text" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
      )}
      {enabled && !timesOk && <p className="error small-text">Closing time must be after opening time (same day).</p>}
    </GoalCard>
  );
}
