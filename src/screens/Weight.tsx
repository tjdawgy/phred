// Weight (D38–D40): the Today card, the "+ Add" / edit sheet, and the Weight screen.
import { useState, type ReactNode } from 'react';
import { db, type WeightEntry } from '../db';
import { goalOn, type Goals } from '../goals';
import { goTab, navigate } from '../router';
import { useToast } from '../ui/Toast';
import { rangeOf, sparkGeometry, sparkPoints } from '../ui/sparkline';
import { isoDate } from '../util/time';
import { hhmmOf } from '../logging/day';
import { defaultWhen, whenProblem, type When } from '../logging/when';
import { WhenField } from './WhenField';
import { deleteWeight, restoreWeight, saveWeight, updateWeight, useWeights } from '../weight/store';
import {
  addDays,
  dailySeries,
  goalProgress,
  HINT,
  needsConfirm,
  parseWeight,
  rateIsFast,
  resolveWeightGoal,
  signed1,
  trendOn,
  trendPoints,
  weeklyRate,
} from '../weight/weight';
import { Sheet, useSheet } from './AddSheets';
import { BackBar } from './BackBar';
import { Bar } from './LogCards';
import { EditGoalLink, Section } from './logParts';

/** "Today", "Yesterday", "Dec 14" (adds the year when it isn't this year). */
export function dayLabel(date: string, today = isoDate(new Date())): string {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number);
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (y !== Number(today.slice(0, 4))) opts.year = 'numeric';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', opts);
}

const lb1 = (n: number) => n.toFixed(1);

/** Everything both the card and the screen show. */
function summarize(weights: WeightEntry[], goals: Goals, today: string) {
  const points = trendPoints(weights);
  const latest = weights.length ? weights.reduce((a, b) => (b.date > a.date ? b : a)) : null;
  const trend = trendOn(points, today);
  const rate = weeklyRate(points, today);
  const goal = resolveWeightGoal(goalOn(goals, 'weight', today), weights);
  const progress = goal ? goalProgress(goal, trend) : null;
  return { points, latest, trend, rate, fast: rateIsFast(rate, trend), goal, progress };
}

type Summary = ReturnType<typeof summarize>;

function RateLine({ s }: { s: Summary }) {
  if (s.rate == null) return <span className="muted">Weekly rate after 7 days</span>;
  return (
    <span className="weight-rate" style={s.fast ? { color: 'var(--c-moderate)' } : undefined}>
      {signed1(s.rate)} lb/wk
    </span>
  );
}

function GoalLine({ s }: { s: Summary }) {
  if (!s.goal) return <div className="muted small-text">Goal: Set after your first weigh-in</div>;
  if (!s.progress) return null;
  const { done, total } = s.progress;
  return (
    <>
      <div className="weight-goal-text small-text">
        <span>
          {Math.round(done * 10) < 0 ? '−' : ''}
          {lb1(Math.abs(done))} of {lb1(total)} lb
        </span>
        <span className="muted"> · goal {lb1(s.goal.targetLb)} lb</span>
      </div>
      <Bar value={Math.max(0, done)} max={total} color="var(--c-accent)" />
    </>
  );
}

const W = 120;
const H = 32;

/** Trend line (accent) with small dots for the scale weights, on one scale. Hand-drawn SVG. */
export function WeightSparkline({ trend, scale, label }: { trend: (number | null)[]; scale: (number | null)[]; label: string }) {
  const range = rangeOf(trend, scale);
  const g = range ? sparkGeometry(trend, W, H, 3, range) : { paths: [], dots: [], last: null };
  const dots = range ? sparkPoints(scale, W, H, range) : [];
  return (
    <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {dots.map((p, i) => (
        <circle key={`s${i}`} cx={p.x} cy={p.y} r="1.3" fill="var(--c-muted)" />
      ))}
      {g.paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--c-accent)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {g.dots.map((p, i) => (
        <circle key={`d${i}`} cx={p.x} cy={p.y} r="1.5" fill="var(--c-accent)" />
      ))}
      {g.last && <circle cx={g.last.x} cy={g.last.y} r="3" fill="var(--c-accent)" stroke="var(--c-card)" strokeWidth="1.5" />}
    </svg>
  );
}

function Headline({ s, today }: { s: Summary; today: string }) {
  if (!s.latest || s.trend == null) return <p className="muted empty">No weigh-ins yet. {HINT}</p>;
  return (
    <>
      <div className="split">
        <div>
          <div className="big-value">
            {lb1(s.trend)} <span className="unit">lb</span>
          </div>
          <div className="label">trend</div>
        </div>
        <div className="right">
          <div className="weight-scale">
            {lb1(s.latest.lb)} <span className="unit">lb</span>
          </div>
          <div className="label">scale · {dayLabel(s.latest.date, today)}</div>
        </div>
      </div>
      <div className="weight-rate-row">
        <RateLine s={s} />
      </div>
    </>
  );
}

/** Today's small Weight tile: trend + weekly rate; opens the Health tab. */
export function WeightTile({ version }: { version: number }) {
  const data = useWeights(db, version);
  const today = isoDate(new Date());
  const s = data ? summarize(data.weights, data.goals, today) : null;
  return (
    <section className="card tile">
      <button className="card-button" onClick={() => goTab('health')}>
        <h2 className="card-title">Weight</h2>
        <div className="log-value">
          {s?.trend == null ? '—' : lb1(s.trend)} {s?.trend != null && <span className="unit">lb</span>}
        </div>
        <div className="log-note one-line">{!s || s.trend == null ? 'No weigh-ins yet' : <RateLine s={s} />}</div>
      </button>
    </section>
  );
}

/** The Health tab's Weight card (opens the Weight screen). */
export function WeightCard({ version }: { version: number }) {
  const data = useWeights(db, version);
  if (!data) return <section className="card" />;
  const today = isoDate(new Date());
  const s = summarize(data.weights, data.goals, today);
  const spark = dailySeries(s.points, today, 30);
  return (
    <section className="card">
      <button className="card-button" onClick={() => navigate({ name: 'weight' })}>
        <h2 className="card-title">Weight</h2>
        <Headline s={s} today={today} />
        <GoalLine s={s} />
        {s.points.length > 0 && (
          <div className="spark-row">
            <span className="label">30 days</span>
            <WeightSparkline trend={spark.trend} scale={spark.scale} label="Weight trend and scale weights, last 30 days" />
          </div>
        )}
      </button>
      <WeightSheetButton weights={data.weights} className="button primary add-button" />
    </section>
  );
}

/** The Weight screen: the same info, 90 days, and every weigh-in (newest first). */
export function WeightDetail() {
  const data = useWeights(db);
  const toast = useToast();
  if (!data) return <main />;
  const today = isoDate(new Date());
  const s = summarize(data.weights, data.goals, today);
  const spark = dailySeries(s.points, today, 90);
  const trendByDate = new Map(s.points.map((p) => [p.date, p.trend]));
  const newestFirst = [...data.weights].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <main>
      <BackBar title="Weight" />
      <section className="card">
        <Headline s={s} today={today} />
        <GoalLine s={s} />
        <div className="goal-line">
          <span className="muted small-text">{s.fast ? 'Losing faster than 1% of body weight a week.' : ''}</span>
          <EditGoalLink />
        </div>
        {s.points.length > 0 && (
          <div className="spark-row">
            <span className="label">90 days</span>
            <WeightSparkline trend={spark.trend} scale={spark.scale} label="Weight trend and scale weights, last 90 days" />
          </div>
        )}
        <WeightSheetButton weights={data.weights} className="button primary" />
        <p className="muted small-text">{HINT}</p>
      </section>

      <Section title="Weigh-ins">
        {newestFirst.length === 0 && <p className="muted">Nothing logged yet.</p>}
        <ul className="entries">
          {newestFirst.map((e) => (
            <li key={e.id}>
              <WeightSheetButton
                weights={data.weights}
                entry={e}
                className="entry"
                onDelete={async () => {
                  const row = await deleteWeight(db, e.id!);
                  if (row) toast(`Deleted ${lb1(row.lb)} lb (${dayLabel(row.date, today)})`, () => restoreWeight(db, row));
                }}
              >
                <span className="entry-time">{dayLabel(e.date, today)}</span>
                <span className="entry-amount">{lb1(e.lb)} lb</span>
                <span className="entry-name muted">trend {lb1(trendByDate.get(e.date) ?? e.lb)}</span>
              </WeightSheetButton>
            </li>
          ))}
        </ul>
      </Section>
    </main>
  );
}

/**
 * A button that opens the weigh-in sheet: "+ Add" (date defaults to today) or,
 * with `entry`, edit that weigh-in (with Delete).
 */
function WeightSheetButton(props: {
  weights: WeightEntry[];
  entry?: WeightEntry;
  className: string;
  onDelete?: () => Promise<void>;
  children?: ReactNode;
}) {
  const { weights, entry } = props;
  const sheet = useSheet();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [when, setWhen] = useState<When>({ date: '', time: '' });
  const [lateNight, setLateNight] = useState(false);
  const [asking, setAsking] = useState(false);
  const today = isoDate(new Date());

  const lb = parseWeight(amount);
  const date = when.date;
  const validDate = whenProblem(when) == null;
  const clash = weights.find((w) => w.date === date && w.id !== entry?.id);
  const unusual = lb != null && needsConfirm(lb);

  const open = () => {
    setAmount(entry ? lb1(entry.lb) : '');
    const start = defaultWhen(null);
    setWhen(entry ? { date: entry.date, time: hhmmOf(entry.time) } : { date: start.date, time: start.time });
    setLateNight(!entry && start.lateNight);
    setAsking(false);
    sheet.show();
  };

  const save = async () => {
    if (lb == null || !validDate) return;
    sheet.close();
    if (entry) {
      const before = { ...entry };
      await updateWeight(db, entry.id!, date, lb, new Date(), when.time);
      const replaced = clash ? { ...clash } : null;
      toast(`Saved ${lb1(lb)} lb (${dayLabel(date, today)})`, async () => {
        await updateWeight(db, entry.id!, before.date, before.lb, new Date(), hhmmOf(before.time)); // frees the date it moved to…
        if (replaced) await restoreWeight(db, replaced); // …so the weigh-in it replaced can come back
      });
    } else {
      const replaced = clash ? { ...clash } : null;
      const id = await saveWeight(db, date, lb, new Date(), when.time);
      toast(`${replaced ? 'Replaced with' : 'Added'} ${lb1(lb)} lb (${dayLabel(date, today)})`, async () => {
        await deleteWeight(db, id);
        if (replaced) await restoreWeight(db, replaced);
      });
    }
  };

  const submit = () => {
    if (lb == null || !validDate) return;
    if ((clash || unusual) && !asking) setAsking(true);
    else save();
  };

  return (
    <>
      <button className={props.className} onClick={open}>
        {props.children ?? '+ Add'}
      </button>
      {sheet.open && (
        <Sheet title={entry ? 'Edit weigh-in' : 'Add weight'} onClose={sheet.close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label className="amount-field">
              <input
                ref={sheet.focusRef}
                className="amount-input"
                inputMode="decimal"
                enterKeyHint="done"
                autoFocus
                placeholder="0.0"
                style={{ width: `${Math.max(3, amount.length) + 0.3}ch` }}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setAsking(false);
                }}
                aria-label="Weight in pounds"
              />
              <span className="amount-unit">lb</span>
            </label>
            <p className="muted small-text">{HINT}</p>
            <WhenField
              value={when}
              lateNight={lateNight}
              onChange={(w) => {
                setWhen(w);
                setAsking(false);
              }}
            />
            {asking && (
              <div className="confirm-box">
                {unusual && <p>{lb1(lb!)} lb is outside 80–500 lb. Is that right?</p>}
                {clash && (
                  <p>
                    {dayLabel(date, today)} already has {lb1(clash.lb)} lb. Replace it?
                  </p>
                )}
                <div className="button-row">
                  <button type="button" className="button primary small" onClick={save}>
                    {clash ? 'Replace' : 'Yes, save'}
                  </button>
                  <button type="button" className="button secondary small" onClick={() => setAsking(false)}>
                    Change
                  </button>
                </div>
              </div>
            )}
            {!asking && (
              <button type="submit" className="button primary" disabled={lb == null || !validDate}>
                {entry ? 'Save' : 'Add'}
              </button>
            )}
            {entry && props.onDelete && (
              <button
                type="button"
                className="button danger-text"
                onClick={async () => {
                  sheet.close();
                  await props.onDelete!();
                }}
              >
                Delete
              </button>
            )}
          </form>
        </Sheet>
      )}
    </>
  );

}
