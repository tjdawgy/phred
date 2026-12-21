// Heart-rate zones: the Settings section (max HR), a workout's time in zones, and the Training
// tab's weekly Zone 2 card. Zones = the standard 5 (50–60–70–80–90% of max HR), see zones.ts.
import { useEffect, useMemo, useState } from 'react';
import { db, type Workout } from '../db';
import { navigate } from '../router';
import { Chart, type ChartSeries } from '../ui/Chart';
import { axisDate } from '../ui/axis';
import { isoDate } from '../util/time';
import { formatDuration } from '../util/units';
import { parseMaxHr, saveMaxHr, timeInZones, useMaxHr, weeklyZone2, zoneBounds, zoneRangeText, type ManualZone2 } from '../training/zones';

export function HrZonesSection() {
  const maxHr = useMaxHr(db);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (maxHr !== undefined) setText(maxHr == null ? '' : String(maxHr));
  }, [maxHr]);
  if (maxHr === undefined) return null;

  const save = async () => {
    const r = parseMaxHr(text);
    if ('error' in r) return setError(r.error);
    setError(null);
    await saveMaxHr(db, r.value);
  };

  return (
    <>
      <h2>Heart-rate zones</h2>
      <section className="card">
        <p className="muted small-text">
          COROS doesn’t share your zones with Phred, so they’re worked out from your max heart rate: the standard 5 zones at 50, 60, 70, 80 and 90% of it. Time in zones comes from each workout’s FIT file.
        </p>
        <div className="key-row">
          <input
            className="text"
            inputMode="numeric"
            placeholder="Max HR (bpm)"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            aria-label="Max heart rate in bpm"
          />
          <span className="muted">bpm</span>
        </div>
        <div className="button-row">
          <button className="button primary small" onClick={save} disabled={text.trim() === '' || text.trim() === String(maxHr ?? '')}>
            Save
          </button>
          {maxHr != null && (
            <button
              className="button danger-text small"
              onClick={async () => {
                setText('');
                setError(null);
                await saveMaxHr(db, null);
              }}
            >
              Remove
            </button>
          )}
        </div>
        {error && <p className="error small-text">{error}</p>}
        {maxHr != null && (
          <dl>
            {zoneBounds(maxHr).map((z) => (
              <div className="pair" key={z.zone}>
                <dt>Zone {z.zone}</dt>
                <dd>{zoneRangeText(z)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    </>
  );
}

/** A workout's time in each zone from its FIT heart rate. */
export function WorkoutZones({ w, inline = false }: { w: Workout; inline?: boolean }) {
  const maxHr = useMaxHr(db);
  const hist = w.fit?.hrSeconds;
  if (maxHr === undefined || !w.fit) return null;
  // Inside a lifting session's COROS card (D81): just the rows, under a small label.
  if (inline)
    return maxHr && hist ? (
      <div className="test-result">
        <p className="label">Time in zones</p>
        <ZoneRows times={timeInZones(hist, maxHr)} maxHr={maxHr} strength={w.isStrength} />
      </div>
    ) : null;
  return (
    <>
      <h2>Heart-rate zones</h2>
      <section className="card">
        {maxHr == null ? (
          <p className="muted small-text">
            Set your max heart rate in{' '}
            <button className="text-link" onClick={() => navigate({ name: 'settings' })}>
              Settings
            </button>{' '}
            to see time in zones.
          </p>
        ) : !hist ? (
          <p className="muted small-text">This workout’s FIT file was loaded before Phred counted zones. Load it again (above) to see them.</p>
        ) : (
          <ZoneRows times={timeInZones(hist, maxHr)} maxHr={maxHr} strength={w.isStrength} />
        )}
      </section>
    </>
  );
}

function ZoneRows({ times, maxHr, strength }: { times: ReturnType<typeof timeInZones>; maxHr: number; strength: boolean }) {
  const zones = zoneBounds(maxHr);
  const pct = (s: number) => (times.total > 0 ? Math.round((s / times.total) * 100) : 0);
  return (
    <>
      {[...zones].reverse().map((z) => {
        const s = times.zones[z.zone - 1];
        return (
          <div className="zone-row" key={z.zone}>
            <div className="zone-head">
              <span>
                <strong>Zone {z.zone}</strong> <span className="muted small-text">{zoneRangeText(z)}</span>
              </span>
              <span className="tabular">
                {formatDuration(s)} <span className="muted small-text">{pct(s)}%</span>
              </span>
            </div>
            <div className="bar">
              <div style={{ width: `${pct(s)}%` }} />
            </div>
          </div>
        );
      })}
      {times.below > 0 && (
        <p className="muted small-text">
          Below zone 1: {formatDuration(times.below)} ({pct(times.below)}%)
        </p>
      )}
      <p className="muted small-text">
        From the FIT heart rate, max HR {maxHr} bpm (Settings).{strength ? ' Heart rate while lifting is low trust.' : ''}
      </p>
    </>
  );
}


/** Training tab: Zone 2 minutes per week (8 weeks), from workouts whose FIT file is loaded. */
export function Zone2Card({ workouts, manual = [] }: { workouts: Workout[]; manual?: ManualZone2[] }) {
  const maxHr = useMaxHr(db);
  const weeks = useMemo(() => (maxHr ? weeklyZone2(workouts, isoDate(new Date()), maxHr, 8, manual) : null), [workouts, maxHr, manual]);
  const labels = useMemo(() => (weeks ? weeks.map((w) => axisDate(w.weekStart)) : []), [weeks]);
  const series = useMemo<ChartSeries[]>(() => (weeks ? [{ label: 'Zone 2', values: weeks.map((w) => w.minutes), kind: 'bar', format: (v) => `${Math.round(v)}` }] : []), [weeks]);
  if (maxHr === undefined) return null;
  const now = weeks?.[weeks.length - 1];
  return (
    <section className="card">
      <h2 className="card-title">Zone 2</h2>
      {!weeks || !now ? (
        <p className="muted small-text">
          Set your max heart rate in{' '}
          <button className="text-link" onClick={() => navigate({ name: 'settings' })}>
            Settings
          </button>{' '}
          to see weekly Zone 2 minutes.
        </p>
      ) : (
        <>
          <div className="stat">
            <div className="label">This week</div>
            <div className="value">
              {now.minutes == null ? '—' : now.minutes}
              {now.minutes != null && <span className="unit"> min</span>}
            </div>
          </div>
          {now.manualMin > 0 && <p className="small-text muted">includes {now.manualMin} min entered by hand</p>}
          {weeks.some((w) => w.minutes != null) && <Chart labels={labels} series={series} ariaLabel="Zone 2 minutes per week, last 8 weeks" />}
          <p className="muted small-text">
            {now.workouts === 0
              ? now.manualMin > 0
                ? 'No COROS cardio workouts this week yet.'
                : 'No cardio workouts this week yet.'
              : `From ${now.withHr} of ${now.workouts} workouts this week (new workouts load their FIT file during the sync, up to 10 a day; older ones from the workout screen).`}{' '}
            Strength workouts aren’t counted. Weeks start Monday.
          </p>
        </>
      )}
    </section>
  );
}
