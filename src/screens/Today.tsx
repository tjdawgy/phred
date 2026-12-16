import { useEffect, useState } from 'react';
import { db } from '../db';
import { agoShort, type SyncController } from '../coros/useSync';
import { GOALS_EVENT } from '../goals';
import { CHECKINS_EVENT } from '../checkins/store';
import { CheckinCards } from './Checkins';
import { CHECKIN_MAX, CHECKIN_POINTS, checkinAdjustment, computeReadiness, hoursMinutes, readinessInputs, usualRhr, WEIGHTS, type Readiness } from '../readiness';
import { navigate } from '../router';
import { LogCards } from './LogCards';
import { WeightCard } from './Weight';
import { BackupBanner } from './BackupSection';
import { asleepHours, clockTime, greeting, loadToday, longDate, series, whenLabel, type TodayData } from '../today/model';
import { GearIcon, ChevronRight } from '../ui/icons';
import { Ring } from '../ui/Ring';
import { Sparkline } from '../ui/Sparkline';
import { hasSleep, isLowHrv, isNotWorn } from '../util/display';
import { formatDuration, kmToMiles } from '../util/units';

const STATUS_VAR = { good: 'var(--c-good)', moderate: 'var(--c-moderate)', low: 'var(--c-low)', none: 'var(--c-faint)' };
const num = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-US'));

export function Today({ s }: { s: SyncController }) {
  const [data, setData] = useState<TodayData | null>(null);

  // Reload whenever a sync or re-parse may have changed the stored data.
  useEffect(() => {
    const load = () => loadToday(db).then(setData);
    load();
    window.addEventListener(GOALS_EVENT, load); // sleep goal edited
    window.addEventListener(CHECKINS_EVENT, load); // morning check-in changes Readiness
    return () => {
      window.removeEventListener(GOALS_EVENT, load);
      window.removeEventListener(CHECKINS_EVENT, load);
    };
  }, [s.version]);

  return (
    <main className="today">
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
  const [today, yesterday] = data.days;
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
      <CheckinCards version={version} />
      <LogCards version={version} />
      <SleepCard data={data} />
      <WeightCard version={version} />
      <HeartCard data={data} usual={usualRhr(history)} />
      <section className="card">
        <h2 className="card-title">Activity</h2>
        <div className="grid2">
          <Stat label="Steps today" value={num(today.daily?.steps)} />
          <Stat label="Yesterday" value={num(yesterday?.daily?.steps)} />
          <Stat label="Exercise" value={today.daily?.exerciseMin == null ? '—' : `${today.daily.exerciseMin}`} unit="min" />
          <Stat label="Avg stress" value={num(today.daily?.stressAvg ?? today.daily?.stress)} />
        </div>
      </section>
      <WorkoutCard data={data} />
    </>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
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

function SleepCard({ data }: { data: TodayData }) {
  const night = data.days[0];
  const ok = hasSleep(night.sleep) && !isNotWorn(night.daily, night.sleep) && night.sleep!.asleepMin;
  const target = data.sleepTargetMin;
  const spark = <Sparkline values={series(data.days, 7, asleepHours)} label="Hours asleep, last 7 nights" />;
  if (!ok) {
    return (
      <section className="card">
        <h2 className="card-title">Sleep</h2>
        <p className="muted empty">No sleep data for last night</p>
        <div className="spark-row">
          <span className="label">7 nights</span>
          {spark}
        </div>
      </section>
    );
  }
  const sl = night.sleep!;
  const asleep = sl.asleepMin!;
  const bed = clockTime(sl.sleepStartLocal ?? sl.sleepStart);
  const wake = clockTime(sl.sleepEndLocal ?? sl.sleepEnd);
  return (
    <section className="card">
      <h2 className="card-title">Sleep</h2>
      <div className="split">
        <div>
          <div className="big-value">{hoursMinutes(asleep)}</div>
          <div className="label">asleep · goal {hoursMinutes(target)}</div>
        </div>
        <div className="right">
          <div className="big-value">{sl.sleepScore ?? '—'}</div>
          <div className="label">sleep score</div>
        </div>
      </div>
      <div className="bar" role="progressbar" aria-valuenow={Math.round((asleep / target) * 100)}>
        <div style={{ width: `${Math.min(100, (asleep / target) * 100)}%` }} />
      </div>
      {bed && wake && (
        <div className="muted times">
          {bed} → {wake}
        </div>
      )}
      <div className="spark-row">
        <span className="label">7 nights</span>
        {spark}
      </div>
    </section>
  );
}

function HeartCard({ data, usual }: { data: TodayData; usual: number | null }) {
  const d = data.days[0].daily;
  const rhr = d?.rhr ?? null;
  const diff = rhr != null && usual != null ? Math.round(rhr - usual) : null;
  const diffText = diff == null ? null : diff === 0 ? 'same as usual' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} vs usual`;
  const diffColor = diff == null ? undefined : diff >= 5 ? 'var(--c-low)' : diff >= 3 ? 'var(--c-moderate)' : 'var(--c-good)';
  const status = d?.hrvStatus ?? null;
  const statusColor = !status ? undefined : isLowHrv(status) ? 'var(--c-low)' : status === 'Normal' || status === 'Above' ? 'var(--c-good)' : 'var(--c-muted)';
  return (
    <section className="card">
      <h2 className="card-title">Heart</h2>
      <div className="grid2">
        <div className="stat">
          <div className="label">Resting HR</div>
          <div className="value">
            {rhr ?? '—'}
            {rhr != null && <span className="unit"> bpm</span>}
          </div>
          <div className="sub" style={{ color: diffColor }}>
            {diffText ?? (usual == null ? 'no usual yet' : '')}
            {usual != null && <span className="muted"> · usual {Math.round(usual)}</span>}
          </div>
          <Sparkline values={series(data.days, 7, (x) => x.daily?.rhr)} label="Resting HR, last 7 days" />
        </div>
        <div className="stat">
          <div className="label">HRV</div>
          <div className="value">
            {d?.hrvAvg ?? '—'}
            {d?.hrvAvg != null && <span className="unit"> ms</span>}
          </div>
          <div className="sub" style={{ color: statusColor }}>
            {status ?? ''}
          </div>
          <Sparkline values={series(data.days, 7, (x) => x.daily?.hrvAvg)} label="HRV, last 7 days" />
        </div>
      </div>
    </section>
  );
}

function WorkoutCard({ data }: { data: TodayData }) {
  const w = data.lastWorkout;
  if (!w) {
    return (
      <section className="card">
        <h2 className="card-title">Last workout</h2>
        <p className="muted empty">No workouts yet</p>
      </section>
    );
  }
  const sets = w.strength?.totalSets ?? w.sets;
  const reps = w.strength?.totalReps;
  const facts = [
    w.durationSec != null && formatDuration(w.durationSec),
    w.avgHr != null && `${w.avgHr} bpm avg`,
    w.distanceKm != null && w.distanceKm > 0 && `${kmToMiles(w.distanceKm).toFixed(2)} mi`,
    w.isStrength && sets != null && `${sets} sets`,
    w.isStrength && reps != null && `${reps} reps`,
  ].filter(Boolean);
  return (
    <section className="card">
      <button className="card-button" onClick={() => navigate({ name: 'workout', id: w.labelId })}>
        <h2 className="card-title">Last workout</h2>
        <div className="workout-row">
          <div>
            <div className="workout-name">{w.sportName}</div>
            <div className="muted">{whenLabel(w)}</div>
            <div className="facts">{facts.join(' · ')}</div>
          </div>
          <span className="chevron">
            <ChevronRight />
          </span>
        </div>
      </button>
    </section>
  );
}
