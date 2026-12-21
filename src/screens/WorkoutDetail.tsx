import { useEffect, useMemo, useState } from 'react';
import { LinkedSessionNote } from './TrainingEntries';
import { callCorosToolContent } from '../coros/mcp';
import { browserFetchBytes, loadWorkoutFit } from '../training/fitLoad';
import { paceText } from '../training/fitSeries';
import { Chart, TimeChart, type ChartSeries } from '../ui/Chart';
import { colors } from '../theme';
import { SHOWN_ABOVE, lapCell, lapHeading, lapPaceMinPerMile, parseLapTable, strengthGroupText, strengthSetText, summaryRows, type LapTable } from '../training/detail';
import { db, type StrengthSummary, type Workout } from '../db';
import { RawBox } from '../coros/RawBox';
import { whenLabel } from '../today/model';
import { formatDuration, kmToMiles } from '../util/units';
import { BackBar } from './BackBar';
import { WorkoutZones } from './HrZones';
import { sportRecordBlock, workoutRawReport } from '../training/training';
import { decodeText } from '../coros/parsers';

export function WorkoutDetail({ id, version }: { id: string; version: number }) {
  const [w, setW] = useState<Workout | null | undefined>(undefined);
  const [raw, setRaw] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    (async () => {
      const x = (await db.workouts.get(id)) ?? null;
      setW(x);
      if (x) setRaw(workoutRawReport(x, await rawParts(x)));
    })();
  }, [id, version, reload]);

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
      <LinkedSessionNote labelId={w.labelId} />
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
      <DetailsCard w={w} />
      {!w.isStrength && <LapsSection w={w} />}
      {w.isStrength && (
        <>
          <h2>Sets</h2>
          <section className="card">
            {w.strength ? <StrengthSets s={w.strength} /> : <p className="muted">No set data yet. It's fetched on the next sync.</p>}
          </section>
        </>
      )}
      <FitSection w={w} onLoaded={() => setReload((n) => n + 1)} />
      <WorkoutZones w={w} />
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

/** Every field of the activity summary (or the older activity detail), in US units; unknown ones as sent. */
function DetailsCard({ w }: { w: Workout }) {
  const rows = summaryRows(w.summaryFields ?? w.detailFields, { skip: SHOWN_ABOVE, strength: w.isStrength });
  if (rows.length === 0) return null;
  return (
    <>
      <h2>Details</h2>
      <section className="card">
        <dl>
          {rows.map((r) => (
            <div className="pair" key={r.label}>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
        {rows.some((r) => r.asSent) && <p className="muted small-text">Some values are shown exactly as COROS sent them.</p>}
      </section>
    </>
  );
}

const MAIN_LAP_COLUMNS = ['distance', 'time', 'avgPace'];

/** COROS's laps (the watch's auto laps): a pace-per-lap chart with avg HR, then one row per lap and the total. */
function LapsSection({ w }: { w: Workout }) {
  const t = useMemo(() => parseLapTable(w.lapRaw), [w.lapRaw]);
  const labels = useMemo(() => (t ? t.laps.map((l) => String(l.index)) : []), [t]);
  const series = useMemo<ChartSeries[]>(() => {
    if (!t) return [];
    const pace = t.laps.map(lapPaceMinPerMile);
    const hr = t.laps.map((l) => l.values.avgHr ?? null);
    return [
      ...(pace.some((p) => p != null) ? [{ label: 'Pace', values: pace, kind: 'bar', format: paceText } as ChartSeries] : []),
      ...(hr.some((h) => h != null) ? [{ label: 'Avg HR', values: hr, kind: 'line', axis: 'right', color: colors.muted, format: fmtBpm } as ChartSeries] : []),
    ];
  }, [t]);
  if (!w.lapRaw) return null;
  if (!t)
    return (
      <>
        <h2>Laps</h2>
        <section className="card">
          <p className="muted small-text">Couldn't read this workout's lap data. It's kept in the raw data below.</p>
        </section>
      </>
    );
  if (t.laps.length === 0) return null;
  return (
    <>
      <h2>Laps ({t.laps.length})</h2>
      <section className="card">
        {t.laps.length >= 2 && series.length > 0 && (
          <>
            <Chart labels={labels} series={series} ariaLabel="Pace and average heart rate per lap" />
            <div className="chart-legend small-text">
              <span>
                <span className="legend-swatch" style={{ background: 'var(--c-accent)' }} /> pace per lap (min/mi, lower is faster)
              </span>
              <span>
                <span className="legend-swatch" style={{ background: 'var(--c-muted)' }} /> avg HR
              </span>
            </div>
          </>
        )}
        <ol className="laps">
          {t.laps.map((l) => (
            <LapRow key={l.index} t={t} label={`Lap ${l.index}`} values={l.values} />
          ))}
          {t.total && <LapRow t={t} label="Total" values={t.total.values} />}
        </ol>
        <p className="muted small-text">Laps as the watch recorded them.</p>
      </section>
    </>
  );
}

function LapRow({ t, label, values }: { t: LapTable; label: string; values: Record<string, number> }) {
  const cell = (name: string) => (name in values ? lapCell(name, values[name]) : null);
  const main = MAIN_LAP_COLUMNS.map(cell).filter(Boolean);
  const rest = t.columns
    .filter((c) => !MAIN_LAP_COLUMNS.includes(c.name) && c.name in values)
    .map((c) => `${lapHeading(c)} ${lapCell(c.name, values[c.name])}`);
  return (
    <li className={label === 'Total' ? 'lap total' : 'lap'}>
      <div>
        <strong>{label}</strong> {main.length > 0 && <span className="tabular">· {main.join(' · ')}</span>}
      </div>
      {rest.length > 0 && <div className="muted small-text">{rest.join(' · ')}</div>}
    </li>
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

/** A strength workout's sets: per-set chart (time bars, avg HR line), then the sets by exercise group. */
export function StrengthSets({ s }: { s: StrengthSummary }) {
  const labels = useMemo(() => s.sets.map((_, i) => String(i + 1)), [s]);
  const series = useMemo<ChartSeries[]>(
    () => [
      { label: 'Set time', values: s.sets.map((x) => x.seconds), kind: 'bar', format: (v) => formatDuration(v) },
      ...(s.sets.some((x) => x.avgHr != null) ? [{ label: 'Avg HR', values: s.sets.map((x) => x.avgHr), kind: 'line', axis: 'right', color: colors.muted, format: fmtBpm } as ChartSeries] : []),
    ],
    [s],
  );
  const groups = s.groups ?? [];
  const numbered = s.sets.map((set, i) => ({ set, n: i + 1 }));
  return (
    <div className="sets">
      <div className="muted">
        {[
          `${s.totalSets} sets`,
          s.totalReps > 0 && `${s.totalReps} reps counted`,
          s.totalRestSec != null && `rest ${formatDuration(s.totalRestSec)}`,
          s.bodyParts.length > 0 && s.bodyParts.join(', '),
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
      {s.sets.length >= 2 && (
        <>
          <Chart labels={labels} series={series} ariaLabel="Time and average heart rate per set" />
          <div className="chart-legend small-text">
            <span>
              <span className="legend-swatch" style={{ background: 'var(--c-accent)' }} /> time per set
            </span>
            <span>
              <span className="legend-swatch" style={{ background: 'var(--c-muted)' }} /> avg HR (low trust while lifting)
            </span>
          </div>
        </>
      )}
      {groups.length > 0 ? (
        groups.map((g, gi) => (
          <div className="set-group" key={gi}>
            <div className="set-group-title">{strengthGroupText(g)}</div>
            <ol>
              {numbered
                .filter(({ set }) => set.group === gi + 1)
                .map(({ set, n }) => (
                  <li key={n}>{strengthSetText(n, set)}</li>
                ))}
            </ol>
          </div>
        ))
      ) : (
        <ol>
          {numbered.map(({ set, n }) => (
            <li key={n}>{strengthSetText(n, set)}</li>
          ))}
        </ol>
      )}
      <p className="muted small-text">The exercise name is a body-part group from the watch; reps are approximate (D25).</p>
    </div>
  );
}

const fmtBpm = (v: number) => `${Math.round(v)}`;
const fmtFt = (v: number) => `${Math.round(v)}`;

/** Heart rate, pace and elevation over time, from the workout's FIT file (loaded on request). */
function FitSection({ w, onLoaded }: { w: Workout; onLoaded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);
  const fit = w.fit ?? null;
  const s = fit?.series;
  // Stable references so the charts aren't rebuilt on every render.
  const charts = useMemo(() => s, [s]);

  async function load() {
    setBusy(true);
    setLog(null);
    try {
      const r = await loadWorkoutFit(db, w, {
        call: (tool, args) => callCorosToolContent(db, tool, args),
        fetchBytes: browserFetchBytes,
      });
      setLog(r.log);
      onLoaded();
    } finally {
      setBusy(false);
    }
  }

  const shownLog = log ?? (fit ? null : (w.fitLog ?? null));
  return (
    <>
      <h2>Heart rate, pace & elevation</h2>
      {charts && (charts.has.hr || charts.has.pace || charts.has.elevation) ? (
        <section className="card">
          {charts.has.hr && (
            <>
              <div className="muted small-text">Heart rate (bpm){w.isStrength ? ' · low trust while lifting' : ''}</div>
              <TimeChart minutes={charts.minutes} values={charts.hr} format={fmtBpm} ariaLabel="Heart rate over time" />
            </>
          )}
          {charts.has.pace && (
            <>
              <div className="muted small-text">Pace (min/mi, faster is higher; gaps = stopped)</div>
              <TimeChart minutes={charts.minutes} values={charts.pace} format={paceText} invert ariaLabel="Pace over time" />
            </>
          )}
          {charts.has.elevation && (
            <>
              <div className="muted small-text">
                Elevation (ft){fit?.elevation ? ` · gain ${fit.elevation.gainFt} ft · loss ${fit.elevation.lossFt} ft` : ''}
              </div>
              <TimeChart minutes={charts.minutes} values={charts.elevationFt} format={fmtFt} ariaLabel="Elevation over time" />
            </>
          )}
          <p className="muted small-text">From the workout's FIT file, read on the phone.</p>
          {fit && (!fit.hrSeconds || (w.isStrength && !fit.sets)) && (
            <button className="button" onClick={load} disabled={busy}>
              {busy ? 'Loading FIT file…' : 'Load FIT file again (to count heart-rate zones)'}
            </button>
          )}
        </section>
      ) : (
        <section className="card">
          <p className="muted small-text">
            {fit ? 'The FIT file had no heart rate, pace or elevation samples.' : 'Load this workout’s FIT file from COROS to see heart rate, pace and elevation over time. New workouts load by themselves during the sync (up to 10 a day); older ones load here. Each load uses 1–2 of COROS’s 50 FIT downloads a day.'}
          </p>
          {!fit && (
            <button className="button primary" onClick={load} disabled={busy || w.sportType === null}>
              {busy ? 'Loading FIT file…' : 'Load FIT file'}
            </button>
          )}
        </section>
      )}
      {shownLog && (
        <section className="card">
          <ol className="small-text fit-log">
            {shownLog.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
