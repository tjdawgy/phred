// Training tab (D46): Today's workout (the program's day, D73/D76), Activity, the weekly summary (last 8 weeks), and every workout
// (newest first, filter chips by sport); each opens the workout detail.
import { useEffect, useMemo, useState } from 'react';
import { db, type DailyMetrics, type Workout } from '../db';
import type { SyncController } from '../coros/useSync';
import { navigate } from '../router';
import { type TodayData } from '../today/model';
import { colors } from '../theme';
import { LOAD_CHART_DAYS, loadSeries, recoveryText, sportFilters, weeklyTotals, workoutDate } from '../training/training';
import { useWorkouts } from '../training/useWorkouts';
import { Chart, type ChartSeries } from '../ui/Chart';
import { axisDate } from '../ui/axis';
import { isoDate } from '../util/time';
import { useTodayData } from '../today/useTodayData';
import { ChevronRight } from '../ui/icons';
import { Zone2Card } from './HrZones';
import { TodaysWorkoutCard } from './Lifting';
import { GoalsCard, ThisWeeksTests } from './ProgramTests';
import { formatDuration, kmToMiles } from '../util/units';

const num = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US'));

export function Training({ s }: { s: SyncController }) {
  const data = useTodayData(s.version);
  const workouts = useWorkouts(db, s.version);
  return (
    <main className="tab-page">
      <h1>Training</h1>
      <TodaysWorkoutCard />
      <ThisWeeksTests />
      <GoalsCard />
      {data && <ActivityCard data={data} />}
      <LoadCard version={s.version} />
      {workouts && <WeeklySummary workouts={workouts} />}
      {workouts && <Zone2Card workouts={workouts} />}
      {workouts && <WorkoutList workouts={workouts} />}
    </main>
  );
}

export function ActivityCard({ data }: { data: TodayData }) {
  const [today, yesterday] = data.days;
  return (
    <section className="card">
      <h2 className="card-title">Activity</h2>
      <div className="grid2">
        <Stat label="Steps today" value={num(today.daily?.steps)} />
        <Stat label="Yesterday" value={num(yesterday?.daily?.steps)} />
        <Stat label="Exercise" value={today.daily?.exerciseMin == null ? '—' : `${today.daily.exerciseMin}`} unit="min" />
        <Stat label="Avg stress" value={num(today.daily?.stressAvg ?? today.daily?.stress)} />
      </div>
    </section>
  );
}

export function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">
        {value}
        {unit && value !== '—' && <span className="unit"> {unit}</span>}
      </div>
    </div>
  );
}

/** COROS EvoLab: today's training load (short-term, long-term, ratio, comment), the last 28 days as lines, and recovery (trend only, D23). */
function LoadCard({ version }: { version: number }) {
  const [rows, setRows] = useState<DailyMetrics[] | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  useEffect(() => {
    db.dailyMetrics.toArray().then(setRows);
    db.recoverySnapshots.orderBy('syncedAt').last().then((r) => setRecovery(recoveryText(r?.fields)));
  }, [version]);
  const today = isoDate(new Date());
  const { days, latest } = useMemo(() => loadSeries(rows ?? [], today), [rows, today]);
  const labels = useMemo(() => days.map((d) => axisDate(d.date)), [days]);
  const series = useMemo<ChartSeries[]>(
    () => [
      { label: 'Short-term', values: days.map((d) => d.short), kind: 'line', format: (v) => `${Math.round(v)}` },
      { label: 'Long-term', values: days.map((d) => d.long), kind: 'line', color: colors.muted, format: (v) => `${Math.round(v)}` },
    ],
    [days],
  );
  if (!rows || (!latest && !recovery)) return null;
  const chartable = days.filter((d) => d.short != null || d.long != null).length >= 2;
  return (
    <section className="card">
      <h2 className="card-title">Training load</h2>
      {latest && (
        <>
          <div className="grid2">
            <Stat label="Short-term" value={num(latest.short)} />
            <Stat label="Long-term" value={num(latest.long)} />
            <Stat label="Ratio" value={latest.ratio == null ? '—' : latest.ratio.toFixed(2)} />
            <Stat label="COROS says" value={latest.comment ?? '—'} />
          </div>
          {latest.date !== today && <p className="small-text muted">As of {shortDate(latest.date)}</p>}
          {chartable && (
            <>
              <Chart labels={labels} series={series} ariaLabel={`Short-term and long-term training load, last ${LOAD_CHART_DAYS} days`} />
              <div className="chart-legend small-text">
                <span>
                  <span className="legend-swatch" style={{ background: 'var(--c-accent)' }} /> short-term
                </span>
                <span>
                  <span className="legend-swatch" style={{ background: 'var(--c-muted)' }} /> long-term
                </span>
              </div>
            </>
          )}
        </>
      )}
      {recovery && <p className="small-text muted">{recovery} (COROS estimate, trend only)</p>}
    </section>
  );
}

/** Short facts for a workout: duration, avg HR, miles, sets/reps. */
export function workoutFacts(w: Workout): string {
  const sets = w.strength?.totalSets ?? w.sets;
  const reps = w.strength?.totalReps;
  return [
    w.durationSec != null && formatDuration(w.durationSec),
    w.avgHr != null && `${w.avgHr} bpm avg`,
    w.calories != null && `${w.calories} kcal (estimate)`,
    w.distanceKm != null && w.distanceKm > 0 && `${kmToMiles(w.distanceKm).toFixed(2)} mi`,
    w.isStrength && sets != null && `${sets} sets`,
    w.isStrength && reps != null && `${reps} reps`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' });
}


/** Last 8 weeks: minutes per week (bars) and training load (line, when COROS gave any); this week's count and minutes. */
function WeeklySummary({ workouts }: { workouts: Workout[] }) {
  const weeks = useMemo(() => weeklyTotals(workouts, isoDate(new Date()), 8), [workouts]);
  const hasLoad = weeks.some((w) => w.load != null);
  const labels = useMemo(() => weeks.map((w) => axisDate(w.weekStart)), [weeks]);
  const series = useMemo<ChartSeries[]>(
    () => [
      { label: 'Minutes', values: weeks.map((w) => w.minutes), kind: 'bar', format: (v) => `${Math.round(v)}` },
      ...(hasLoad ? [{ label: 'Training load', values: weeks.map((w) => w.load), kind: 'line', axis: 'right', color: colors.moderate, format: (v: number) => `${Math.round(v)}` } as ChartSeries] : []),
    ],
    [weeks, hasLoad],
  );
  const now = weeks[weeks.length - 1];
  return (
    <section className="card">
      <h2 className="card-title">Weekly</h2>
      <div className="grid2">
        <Stat label="This week" value={String(now.count)} unit={now.count === 1 ? 'workout' : 'workouts'} />
        <Stat label="Minutes" value={String(now.minutes)} unit="min" />
      </div>
      <Chart labels={labels} series={series} ariaLabel="Workout minutes per week, last 8 weeks" />
      <div className="chart-legend small-text">
        <span>
          <span className="legend-swatch" style={{ background: 'var(--c-accent)' }} /> minutes per week (weeks start Monday)
        </span>
        {hasLoad && (
          <span>
            <span className="legend-swatch" style={{ background: 'var(--c-moderate)' }} /> training load
          </span>
        )}
      </div>
    </section>
  );
}

/** Every workout, newest first, with a chip per sport. */
function WorkoutList({ workouts }: { workouts: Workout[] }) {
  const [sport, setSport] = useState<string | null>(null);
  const filters = sportFilters(workouts);
  const shown = sport ? workouts.filter((w) => w.sportName === sport) : workouts;
  return (
    <>
      <h2>Workouts ({shown.length})</h2>
      {filters.length > 1 && (
        <div className="chips sport-chips">
          <button className={`chip${sport == null ? ' on' : ''}`} onClick={() => setSport(null)}>
            All
          </button>
          {filters.map((f) => (
            <button key={f.sport} className={`chip${sport === f.sport ? ' on' : ''}`} onClick={() => setSport(sport === f.sport ? null : f.sport)}>
              {f.sport} <span className="chip-count">{f.count}</span>
            </button>
          ))}
        </div>
      )}
      {workouts.length === 0 && <p className="muted">No workouts yet.</p>}
      {shown.map((w) => (
        <section className="card small" key={w.labelId}>
          <button className="workout" onClick={() => navigate({ name: 'workout', id: w.labelId })}>
            <span className="row-text">
              <strong className="clamp-2">
                {w.sportName} · {shortDate(workoutDate(w))}
              </strong>
              <span className="muted block">{workoutFacts(w)}</span>
            </span>
            <span className="chevron">
              <ChevronRight />
            </span>
          </button>
        </section>
      ))}
    </>
  );
}
