import { useEffect, useState } from 'react';
import { db, type StrengthSummary, type Workout } from '../db';
import { RawBox } from '../coros/RawBox';
import { whenLabel } from '../today/model';
import { formatDuration, kmToMiles } from '../util/units';
import { BackBar } from './BackBar';

export function WorkoutDetail({ id, version }: { id: string; version: number }) {
  const [w, setW] = useState<Workout | null | undefined>(undefined);
  useEffect(() => {
    db.workouts.get(id).then((x) => setW(x ?? null));
  }, [id, version]);

  if (w === undefined) return <main />;
  if (w === null)
    return (
      <main>
        <BackBar title="Workout" back="Back" />
        <p className="muted">This workout isn't stored on the phone.</p>
      </main>
    );

  const facts: [string, string][] = [
    ['When', whenLabel(w)],
    ...(w.durationSec != null ? [['Duration', formatDuration(w.durationSec)] as [string, string]] : []),
    ...(w.avgHr != null ? [['Avg HR', `${w.avgHr} bpm`] as [string, string]] : []),
    ...(w.distanceKm != null && w.distanceKm > 0 ? [['Distance', `${kmToMiles(w.distanceKm).toFixed(2)} mi`] as [string, string]] : []),
    ...(w.calories != null ? [['Calories', `${w.calories} kcal`] as [string, string]] : []),
  ];

  return (
    <main>
      <BackBar title={w.sportName} back="Back" />
      <section className="card">
        <dl>
          {facts.map(([k, v]) => (
            <div className="pair" key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      {w.isStrength && (
        <>
          <h2>Sets</h2>
          <section className="card">
            {w.strength ? <StrengthSets s={w.strength} /> : <p className="muted">No set data yet. It's fetched on the next sync.</p>}
          </section>
          {w.lapRaw !== null && <RawBox title={`Raw lap data (labelId ${w.labelId}, sportType ${w.sportType})`} text={w.lapRaw} />}
        </>
      )}
    </main>
  );
}

/** Simple set list for a strength workout. */
export function StrengthSets({ s }: { s: StrengthSummary }) {
  return (
    <div className="sets">
      <div className="muted">
        {[
          `${s.totalSets} sets`,
          `${s.totalReps} reps`,
          s.totalRestSec != null && `rest ${formatDuration(s.totalRestSec)}`,
          s.bodyParts.length > 0 && s.bodyParts.join(', '),
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
      <ol>
        {s.sets.map((set, i) => (
          <li key={i}>
            Set {i + 1}:{' '}
            {[
              `${set.reps} reps`,
              set.seconds != null && formatDuration(set.seconds),
              set.avgHr != null && `avg ${set.avgHr} bpm`,
              set.maxHr != null && `max ${set.maxHr}`,
              set.weight != null && `weight ${set.weight}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </li>
        ))}
      </ol>
    </div>
  );
}
