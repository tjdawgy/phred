// Settings: COROS connection and sync, plus the temporary data view
// (last 14 days, last 10 workouts) for checking the sync.
import { useEffect, useState } from 'react';
import { db, type DailyMetrics, type SleepNight, type Workout } from '../db';
import type { SyncController } from '../coros/useSync';
import { WarningsBox } from '../coros/WarningsBox';
import { navigate } from '../router';
import { ChevronRight } from '../ui/icons';
import { hasSleep, isLowHrv, isNotWorn } from '../util/display';
import { daysAgo, isoDate } from '../util/time';
import { formatDuration, kmToMiles } from '../util/units';
import { BackBar } from './BackBar';
import { BackupSection } from './BackupSection';
import { TagsSection } from './TagsSection';

function formatWhen(iso: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`;
  return `${ago} (${d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`;
}

function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' });
}

const hm = (min: number | null | undefined) => (!min ? '—' : `${Math.floor(min / 60)}h ${min % 60}m`);
const dash = (v: number | null | undefined, suffix = '') => (v == null ? '—' : `${v}${suffix}`);

interface DayRow {
  date: string;
  sleep?: SleepNight;
  daily?: DailyMetrics;
}

export function Settings({ s }: { s: SyncController }) {
  const [codeText, setCodeText] = useState('');
  const [days, setDays] = useState<DayRow[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);

  useEffect(() => {
    (async () => {
      const dates = Array.from({ length: 14 }, (_, i) => isoDate(daysAgo(i)));
      const [sleeps, dailies] = await Promise.all([db.sleepNights.bulkGet(dates), db.dailyMetrics.bulkGet(dates)]);
      setDays(dates.map((date, i) => ({ date, sleep: sleeps[i], daily: dailies[i] })));
      const all = await db.workouts.toArray();
      all.sort((a, b) => (b.startTs ?? 0) - (a.startTs ?? 0) || b.date.localeCompare(a.date));
      setWorkouts(all.slice(0, 10));
    })();
  }, [s.version]);

  function onPasteCode() {
    navigator.clipboard.readText().then(
      (t) => setCodeText(t.trim()),
      (err) => s.setError(`Couldn't read the clipboard: ${String(err)}. Long-press the field and choose Paste.`),
    );
  }

  async function onFinish() {
    try {
      await s.finishWithCode(codeText);
      setCodeText('');
    } catch {
      // shown as the error
    }
  }

  const lastError = s.error ?? (s.offline ? null : s.sync?.lastError ?? null);
  const status = !s.tokens ? 'Not connected' : lastError ? 'Error' : 'Connected';

  return (
    <main>
      <BackBar title="Settings" />

      <section className="card small">
        <button className="workout" onClick={() => navigate({ name: 'goals' })}>
          <span>
            <strong>Goals</strong>
            <span className="muted block">Water, caffeine and sleep targets</span>
          </span>
          <span className="chevron">
            <ChevronRight />
          </span>
        </button>
      </section>

      <TagsSection />

      <h2>COROS sync</h2>
      <section className={`card${lastError ? ' danger' : ''}`}>
        <dl>
          <dt>COROS</dt>
          <dd>
            <strong>{status}</strong>
          </dd>
          <dt>Last sync</dt>
          <dd>{formatWhen(s.sync?.lastSyncAt ?? null)}</dd>
        </dl>
        {s.progress && <p className="muted">Syncing… {s.progress}</p>}
        {s.offline && !s.progress && <p className="muted">Offline, last synced {formatWhen(s.sync?.lastSyncAt ?? null)}</p>}
        {lastError && !s.progress && <p className="error mono">{lastError}</p>}
      </section>

      {s.tokens ? (
        <button className="button primary" onClick={s.syncNow} disabled={!!s.progress}>
          {s.progress ? 'Syncing…' : 'Sync now'}
        </button>
      ) : (
        <button className="button primary" onClick={s.connect}>
          Connect COROS
        </button>
      )}

      {!s.tokens && s.hasPending && (
        <section className="card">
          <label htmlFor="coros-code">Signed in but ended up in Safari? Copy the code there, then paste it here:</label>
          <input
            id="coros-code"
            className="text"
            value={codeText}
            onChange={(e) => setCodeText(e.target.value)}
            placeholder="Authorization code"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button className="button secondary" onClick={onPasteCode}>
            Paste code
          </button>
          <button className="button primary" onClick={onFinish} disabled={codeText.trim() === ''}>
            Finish sign-in
          </button>
        </section>
      )}

      <WarningsBox warnings={s.sync?.warnings ?? []} />

      <BackupSection s={s} />

      <h2>Last 14 days</h2>
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Sleep score</th>
              <th>Asleep</th>
              <th>RHR</th>
              <th>HRV</th>
            </tr>
          </thead>
          <tbody>
            {days.map(({ date, sleep, daily }) =>
              isNotWorn(daily, sleep) ? (
                <tr key={date} className="not-worn">
                  <td>{shortDate(date)}</td>
                  <td colSpan={4}>Not worn</td>
                </tr>
              ) : (
                <tr key={date}>
                  <td>{shortDate(date)}</td>
                  <td>{hasSleep(sleep) ? dash(sleep!.sleepScore) : '—'}</td>
                  <td>{hasSleep(sleep) ? hm(sleep!.asleepMin) : '—'}</td>
                  <td>{dash(daily?.rhr)}</td>
                  <td>
                    {daily?.hrvAvg == null ? '—' : `${daily.hrvAvg}`}
                    {daily?.hrvStatus ? <span className={`hrv${isLowHrv(daily.hrvStatus) ? ' low' : daily.hrvStatus === 'Above' ? ' above' : ''}`}> {daily.hrvStatus}</span> : ''}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>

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

      {s.tokens && (
        <button className="button destructive-outline" onClick={s.disconnect}>
          Disconnect COROS
        </button>
      )}
    </main>
  );
}
