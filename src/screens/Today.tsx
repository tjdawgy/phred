// Today tab (D46): a compact snapshot. Greeting, sync status, gear → Settings,
// the backup banner, Readiness, the Water and Caffeine tiles (side by side, with
// "+ Add"), a check-in prompt when due (else a slim status row), the Supplements
// and Food tiles (full width), then small tiles that open their tabs.
import { useState, type ReactNode } from 'react';
import { agoShort, type SyncController } from '../coros/useSync';
import { CheckinPrompts } from './Checkins';
import { CHECKIN_MAX, CHECKIN_POINTS, checkinAdjustment, computeReadiness, hoursMinutes, readinessInputs, WEIGHTS, type Readiness } from '../readiness';
import { goTab, navigate, type Tab } from '../router';
import { LogCards } from './LogCards';
import { WeightTile } from './Weight';
import { SupplementsTile } from './Supplements';
import { FoodTile } from './Food';
import { LabsPrepCard } from './Labs';
import { BackupBanner } from './BackupSection';
import { greeting, longDate, type TodayData } from '../today/model';
import { useTodayData } from '../today/useTodayData';
import { GearIcon } from '../ui/icons';
import { Ring } from '../ui/Ring';
import { hasSleep, isNotWorn } from '../util/display';
import { db } from '../db';
import { clock12 } from '../logging/day';
import { workoutDayLabel } from '../training/training';
import { entriesTile, entryTitle } from '../training/entries';
import { useTraining } from '../training/useTraining';
import { openEntry } from './TrainingEntries';
import { isoDate } from '../util/time';
import { formatDuration } from '../util/units';

const STATUS_VAR = { good: 'var(--c-good)', moderate: 'var(--c-moderate)', low: 'var(--c-low)', none: 'var(--c-faint)' };
const num = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US'));

export function Today({ s }: { s: SyncController }) {
  const data = useTodayData(s.version); // reloads after a sync, goal edit or check-in

  return (
    <main className="tab-page today">
      <header className="today-header">
        <div>
          <h1>{greeting()}, Ty</h1>
          <div className="muted">{longDate()}</div>
          <div className="synced">{syncLine(s)}</div>
        </div>
        <button className="icon-button" onClick={() => navigate({ name: 'settings' })} aria-label="Settings">
          <GearIcon />
        </button>
      </header>
      <BackupBanner />
      {data && <Cards data={data} version={s.version} />}
    </main>
  );
}

function syncLine(s: SyncController): string {
  if (!s.tokens) return 'COROS not connected';
  if (s.progress) return 'Syncing…';
  if (s.offline) return `Offline · synced ${agoShort(s.sync?.lastSyncAt ?? null)}`;
  if (s.error || s.sync?.lastError) return `Sync problem · see Settings`;
  return `Synced ${agoShort(s.sync?.lastSyncAt ?? null)}`;
}

function Cards({ data, version }: { data: TodayData; version: number }) {
  const today = data.days[0];
  const history = data.days.slice(1);
  const readiness = computeReadiness(readinessInputs(today, history), data.sleepTargetMin, data.morning?.answers);
  return (
    <>
      <ReadinessCard
        r={readiness}
        sleepTargetMin={data.sleepTargetMin}
        date={today.date}
        needsCheckin={checkinAdjustment(data.morning?.answers) == null}
      />
      <div className="tile-grid">
        <LogCards version={version} tiles />
      </div>
      <CheckinPrompts version={version} />
      <LabsPrepCard version={version} />
      <SupplementsTile version={version} />
      <FoodTile version={version} />
      <div className="tile-grid">
        <SleepTile data={data} />
        <WeightTile version={version} />
        <ActivityTile data={data} />
        <WorkoutsTile version={version} />
      </div>
    </>
  );
}

/** A small Today tile that opens its tab. */
function Tile({ title, tab, value, note }: { title: string; tab: Tab; value: ReactNode; note: ReactNode }) {
  return (
    <section className="card tile">
      <button className="card-button" onClick={() => goTab(tab)}>
        <h2 className="card-title">{title}</h2>
        <div className="log-value">{value}</div>
        <div className="log-note one-line">{note}</div>
      </button>
    </section>
  );
}

function SleepTile({ data }: { data: TodayData }) {
  const night = data.days[0];
  const ok = hasSleep(night.sleep) && !isNotWorn(night.daily, night.sleep) && night.sleep!.asleepMin;
  if (!ok) return <Tile title="Sleep" tab="health" value="—" note="No data for last night" />;
  const sl = night.sleep!;
  return <Tile title="Sleep" tab="health" value={hoursMinutes(sl.asleepMin!)} note={`Score ${sl.sleepScore ?? '—'}`} />;
}

function ActivityTile({ data }: { data: TodayData }) {
  const d = data.days[0].daily;
  return (
    <Tile
      title="Activity"
      tab="training"
      value={
        <>
          {num(d?.steps)} {d?.steps != null && <span className="unit">steps</span>}
        </>
      }
      note={d?.exerciseMin == null ? 'Exercise —' : `${d.exerciseMin} min exercise`}
    />
  );
}

/**
 * Today's workouts (each opens its detail), else the last one and the days since it. COROS, manual
 * and finished Phred workouts; a Phred workout and its linked COROS workouts count once (D74, D81).
 */
function WorkoutsTile({ version }: { version: number }) {
  const data = useTraining(db, version);
  const t = data ? entriesTile(data.entries) : null;
  if (!t || t.kind !== 'today')
    return (
      <section className="card tile">
        <button className="card-button" onClick={() => (t?.kind === 'last' ? openEntry(t.entry, 'training') : goTab('training'))}>
          <h2 className="card-title">Workouts</h2>
          {t?.kind === 'last' ? (
            <>
              <div className="log-value">
                {t.daysSince} <span className="unit">{t.daysSince === 1 ? 'day since' : 'days since'}</span>
              </div>
              <div className="log-note one-line">
                Last: {entryTitle(t.entry)} · {workoutDayLabel(t.entry.date, isoDate(new Date()))}
              </div>
            </>
          ) : (
            <div className="one-line tile-line">{t ? 'No workouts yet' : ''}</div>
          )}
        </button>
      </section>
    );
  const shown = t.entries.slice(0, TILE_MAX);
  const more = t.entries.length - shown.length;
  return (
    <section className="card tile">
      <h2 className="card-title">Workouts today</h2>
      <ul className="tile-workouts">
        {shown.map((e) => (
          <li key={e.key}>
            <button className="tile-workout" onClick={() => openEntry(e, 'training')}>
              <span className="one-line">{entryTitle(e)}</span>
              <span className="log-note one-line">
                {[e.startMs != null && clock12(new Date(e.startMs).toISOString()), e.durationSec != null && formatDuration(e.durationSec)].filter(Boolean).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button className="text-link" onClick={() => goTab('training')}>
          +{more} more
        </button>
      )}
    </section>
  );
}

/** Workouts listed on the tile at most (the rest: "+N more" → Training). */
const TILE_MAX = 3;

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '+0');

function ReadinessCard(props: { r: Readiness; sleepTargetMin: number; date: string; needsCheckin: boolean }) {
  const { r, sleepTargetMin, date, needsCheckin } = props;
  const [open, setOpen] = useState(false);
  const color = r.enough ? STATUS_VAR[r.status] : 'var(--c-faint)';
  return (
    <section className="card hero">
      <button className="card-button" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h2 className="card-title">Readiness</h2>
        <div className="hero-row">
          <Ring value={r.enough ? r.score : null} color={color}>
            <span className={r.enough ? 'hero-number' : 'hero-none'}>{r.enough ? r.score : '—'}</span>
          </Ring>
          <div className="hero-text">
            <div className="hero-label" style={{ color }}>
              {r.enough ? r.label : 'Not enough data'}
            </div>
            <ul className="reasons">
              {r.reasons.map((reason) => (
                <li key={reason.text}>
                  <span className="dot" style={{ background: STATUS_VAR[reason.status] }} />
                  {reason.text}
                </li>
              ))}
            </ul>
            {r.enough && r.checkin != null && (
              <div className="breakdown">
                Watch {r.watch} · Check-in {signed(r.checkin)}
              </div>
            )}
          </div>
        </div>
      </button>
      {needsCheckin && (
        <button className="text-link checkin-link" onClick={() => navigate({ name: 'checkin', kind: 'morning', date })}>
          Add morning check-in
        </button>
      )}
      {open && <ReadinessExplainer r={r} sleepTargetMin={sleepTargetMin} />}
    </section>
  );
}

function ReadinessExplainer({ r, sleepTargetMin }: { r: Readiness; sleepTargetMin: number }) {
  const goal = hoursMinutes(sleepTargetMin);
  const part = (name: string, key: keyof typeof WEIGHTS) => (
    <li>
      <span>
        {name} <span className="muted">· {Math.round(WEIGHTS[key] * 100)}%</span>
      </span>
      <span className="num">{r.components[key] == null ? 'missing' : Math.round(r.components[key]!)}</span>
    </li>
  );
  return (
    <div className="explainer">
      <p>Readiness blends three scores, each 0–100:</p>
      <ul className="parts">
        {part('HRV vs your COROS normal range', 'hrv')}
        {part('Resting HR vs your usual', 'rhr')}
        {part(`Hours asleep vs your ${goal} goal`, 'sleep')}
      </ul>
      <p className="muted">
        HRV scores 70 at your baseline and moves 30 points for each half-range above or below it. Resting HR scores 85 at
        your usual (median of your last 30 worn days) and loses 7 points per bpm above it. Sleep scores 100 at your sleep goal ({goal}).
        If one score is missing, the other two share its weight. With two missing, there isn't enough data.
      </p>
      <p className="muted">
        Morning check-in: the average of Rested, Energy, Mood and Soreness (counted the other way round) moves the watch
        score {CHECKIN_POINTS} points for each step away from OK, at most ±{CHECKIN_MAX}. With no check-in, or not enough
        watch data, it changes nothing.
      </p>
      <p className="muted">70+ Ready · 50–69 Moderate · under 50 Take it easy.</p>
    </div>
  );
}

