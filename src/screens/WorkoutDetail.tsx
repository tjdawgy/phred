import { useEffect, useState } from 'react';
import { db, type StrengthSummary, type Workout } from '../db';
import { RawBox } from '../coros/RawBox';
import { whenLabel } from '../today/model';
import { formatDuration, kmToMiles } from '../util/units';
import { BackBar } from './BackBar';
import { sportRecordBlock, workoutRawReport } from '../training/training';
import { decodeText } from '../coros/parsers';

export function WorkoutDetail({ id, version }: { id: string; version: number }) {
  const [w, setW] = useState<Workout | null | undefined>(undefined);
  const [raw, setRaw] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      const x = (await db.workouts.get(id)) ?? null;
      setW(x);
      if (x) setRaw(workoutRawReport(x, await rawParts(x)));
    })();
  }, [id, version]);

  if (w === undefined) return <main />;
  if (w === null)
    return (
      <main>
        <BackBar title="Workout" />
        <p className="muted">This workout isn't stored on the phone.</p>
      </main>
    );

  const facts: [string, string][] = [
    ['When', whenLabel(w) + (w.endTs != null ? `–${new Date(w.endTs * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : '')],
    ...(w.durationSec != null ? [['Duration', formatDuration(w.durationSec)] as [string, string]] : []),
    ...(w.avgHr != null ? [[w.isStrength ? 'Avg HR (low trust while lifting)' : 'Avg HR', `${w.avgHr} bpm`] as [string, string]] : []),
    ...(w.distanceKm != null && w.distanceKm > 0 ? [['Distance', `${kmToMiles(w.distanceKm).toFixed(2)} mi`] as [string, string]] : []),
    ...(w.calories != null ? [['Calories (estimate)', `${w.calories} kcal`] as [string, string]] : []),
  ];

  return (
    <main>
      <BackBar title={w.sportName} />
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
        </>
      )}
      <h2>Raw COROS data</h2>
      <section className="card">
        <p className="muted small-text">
          Everything COROS sent for this workout (no sign-in data). Copy it and paste it to Claude to build the full workout screen.
        </p>
        <CopyButton text={raw} />
      </section>
      {raw && <RawBox title={`Show raw data (labelId ${w.labelId}, sportType ${w.sportType ?? '?'})`} text={raw} />}
    </main>
  );
}

/** This workout's sport-record block and its activity-detail response, from the stored raw responses. */
async function rawParts(w: Workout): Promise<{ sportRecord: string | null; summary: string | null; detail: string | null; detailTool?: string }> {
  const detailRow = w.detailRawId != null ? await db.corosRaw.get(w.detailRawId) : undefined;
  const detail = detailRow?.rawText ?? null;
  const summary = w.summaryRawId != null ? ((await db.corosRaw.get(w.summaryRawId))?.rawText ?? null) : null;
  const records = await db.corosRaw.where('tool').equals('querySportRecords').toArray();
  let sportRecord: string | null = null;
  for (const r of records.sort((a, b) => (b.id ?? 0) - (a.id ?? 0))) {
    if (r.isError || !r.rawText.includes(w.labelId)) continue;
    sportRecord = sportRecordBlock(decodeText(r.rawText), w.labelId);
    if (sportRecord) break;
  }
  return { sportRecord, summary, detail, detailTool: detailRow?.tool };
}

function CopyButton({ text }: { text: string | null }) {
  const [msg, setMsg] = useState('');
  return (
    <button
      className="button primary"
      disabled={!text}
      onClick={() => {
        navigator.clipboard.writeText(text!).then(
          () => setMsg('Copied'),
          () => setMsg("Couldn't copy: open “Show raw data” below and select the text"),
        );
        setTimeout(() => setMsg(''), 3000);
      }}
    >
      {msg || 'Copy raw data'}
    </button>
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
