// Training tab (D46): Activity, Last workout, and the recent workouts list
// (moved from Settings; each opens the workout detail with its strength set list).
import { useEffect, useState } from 'react';
import { db, type Workout } from '../db';
import type { SyncController } from '../coros/useSync';
import { navigate } from '../router';
import { whenLabel, type TodayData } from '../today/model';
import { useTodayData } from '../today/useTodayData';
import { ChevronRight } from '../ui/icons';
import { formatDuration, kmToMiles } from '../util/units';

const num = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US'));

export function Training({ s }: { s: SyncController }) {
  const data = useTodayData(s.version);
  return (
    <main className="tab-page">
      <h1>Training</h1>
      {data && <ActivityCard data={data} />}
      {data && <WorkoutCard data={data} />}
      <WorkoutList version={s.version} />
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

/** Short facts for a workout: duration, avg HR, miles, sets/reps. */
export function workoutFacts(w: Workout): string {
  const sets = w.strength?.totalSets ?? w.sets;
  const reps = w.strength?.totalReps;
  return [
    w.durationSec != null && formatDuration(w.durationSec),
    w.avgHr != null && `${w.avgHr} bpm avg`,
    w.distanceKm != null && w.distanceKm > 0 && `${kmToMiles(w.distanceKm).toFixed(2)} mi`,
    w.isStrength && sets != null && `${sets} sets`,
    w.isStrength && reps != null && `${reps} reps`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function WorkoutCard({ data }: { data: TodayData }) {
  const w = data.lastWorkout;
  if (!w) {
    return (
      <section className="card">
        <h2 className="card-title">Last workout</h2>
        <p className="muted empty">No workouts yet</p>
      </section>
    );
  }
  return (
    <section className="card">
      <button className="card-button" onClick={() => navigate({ name: 'workout', id: w.labelId })}>
        <h2 className="card-title">Last workout</h2>
        <div className="workout-row">
          <div>
            <div className="workout-name">{w.sportName}</div>
            <div className="muted">{whenLabel(w)}</div>
            <div className="facts">{workoutFacts(w)}</div>
          </div>
          <span className="chevron">
            <ChevronRight />
          </span>
        </div>
      </button>
    </section>
  );
}

function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' });
}

/** The last 10 workouts (moved from Settings). */
function WorkoutList({ version }: { version: number }) {
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  useEffect(() => {
    db.workouts.toArray().then((all) => {
      all.sort((a, b) => (b.startTs ?? 0) - (a.startTs ?? 0) || b.date.localeCompare(a.date));
      setWorkouts(all.slice(0, 10));
    });
  }, [version]);
  if (!workouts) return null;
  return (
    <>
      <h2>Last 10 workouts</h2>
      {workouts.length === 0 && <p className="muted">No workouts yet.</p>}
      {workouts.map((w) => (
        <section className="card small" key={w.labelId}>
          <button className="workout" onClick={() => navigate({ name: 'workout', id: w.labelId })}>
            <span>
              <strong>
                {w.sportName} · {shortDate(w.date)}
              </strong>
              <span className="muted block">
                {[
                  w.durationSec != null && formatDuration(w.durationSec),
                  w.avgHr != null && `${w.avgHr} bpm avg`,
                  w.calories != null && `${w.calories} kcal`,
                  w.distanceKm != null && `${kmToMiles(w.distanceKm).toFixed(2)} mi`,
                  w.isStrength && w.strength && `${w.strength.totalSets} sets`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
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
