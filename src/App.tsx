import { useCallback, useEffect, useRef, useState } from 'react';
import { db, type DailyMetrics, type SleepNight, type StrengthSummary, type Workout } from './db';
import { RawBox } from './coros/RawBox';
import { callCorosTool, resetConnection } from './coros/mcp';
import { disconnect, errorText, finishSignIn, getPending, startSignIn } from './coros/oauth';
import { parseCodeInput } from './coros/pkce';
import { getSyncState, isNetworkError, reparseIfParsersChanged, runSync, shouldAutoSync, type SyncState } from './coros/sync';
import { WarningsBox } from './coros/WarningsBox';
import { loadTokens, type StoredTokens } from './coros/tokens';
import { daysAgo, isoDate } from './util/time';
import { formatDuration, kmToMiles } from './util/units';
import { hasSleep, isLowHrv, isNotWorn } from './util/display';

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

export default function App() {
  const [tokens, setTokens] = useState<StoredTokens | null>(null);
  const [hasPending, setHasPending] = useState(false);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [progress, setProgress] = useState('');
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeText, setCodeText] = useState('');
  const [days, setDays] = useState<DayRow[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [openWorkout, setOpenWorkout] = useState<string | null>(null);
  const syncing = useRef(false);

  const refresh = useCallback(async () => {
    const [t, pending, s] = await Promise.all([loadTokens(db), getPending(db), getSyncState(db)]);
    setTokens(t);
    setHasPending(pending !== null);
    setSync(s);

    const dates = Array.from({ length: 14 }, (_, i) => isoDate(daysAgo(i)));
    const [sleeps, dailies] = await Promise.all([db.sleepNights.bulkGet(dates), db.dailyMetrics.bulkGet(dates)]);
    setDays(dates.map((date, i) => ({ date, sleep: sleeps[i], daily: dailies[i] })));

    const all = await db.workouts.toArray();
    all.sort((a, b) => (b.startTs ?? 0) - (a.startTs ?? 0) || b.date.localeCompare(a.date));
    setWorkouts(all.slice(0, 10));
    return { tokens: t, sync: s };
  }, []);

  const doSync = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    setError(null);
    setOffline(false);
    setProgress('Starting…');
    try {
      await runSync(db, (tool, args) => callCorosTool(db, tool, args), { onProgress: setProgress });
    } catch (err) {
      if (!navigator.onLine || isNetworkError(err)) setOffline(true);
      else setError(errorText(err));
    } finally {
      syncing.current = false;
      setProgress('');
      await refresh();
    }
  }, [refresh]);

  /** On open (or coming back to the app): sync if it's been over an hour. */
  const maybeAutoSync = useCallback(async () => {
    const { tokens: t, sync: s } = await refresh();
    if (!t) return;
    if (!navigator.onLine) {
      setOffline(true);
      return;
    }
    if (shouldAutoSync(s, Date.now(), true)) doSync();
  }, [refresh, doSync]);

  useEffect(() => {
    navigator.storage?.persist?.().catch(() => {}); // ask iOS not to clear our data
    // After a parser update, re-read stored responses first (no network needed).
    reparseIfParsersChanged(db)
      .catch((err) => setError(`Re-reading stored COROS data failed: ${errorText(err)}`))
      .finally(() => maybeAutoSync());
    const onVisible = () => document.visibilityState === 'visible' && maybeAutoSync();
    const onOnline = () => setOffline(false);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [maybeAutoSync]);

  async function onConnect() {
    setError(null);
    try {
      location.href = await startSignIn(db);
    } catch (err) {
      setError(errorText(err));
    }
  }

  function onPasteCode() {
    navigator.clipboard.readText().then(
      (t) => setCodeText(t.trim()),
      (err) => setError(`Couldn't read the clipboard: ${String(err)}. Long-press the field and choose Paste.`),
    );
  }

  async function onFinish() {
    setError(null);
    try {
      const parsed = parseCodeInput(codeText);
      if (!parsed) throw new Error('Paste the code first.');
      await finishSignIn(db, parsed.code, parsed.state);
      setCodeText('');
      await maybeAutoSync();
    } catch (err) {
      setError(errorText(err));
      await refresh();
    }
  }

  async function onDisconnect() {
    await resetConnection();
    await disconnect(db);
    setError(null);
    await refresh();
  }

  const lastError = error ?? (offline ? null : sync?.lastError ?? null);
  const status = !tokens ? 'Not connected' : lastError ? 'Error' : 'Connected';
  const warnings = sync?.warnings ?? [];

  return (
    <main>
      <h1>Sync</h1>

      <section className={`card${lastError ? ' danger' : ''}`}>
        <dl>
          <dt>COROS</dt>
          <dd>
            <strong>{status}</strong>
          </dd>
          <dt>Last sync</dt>
          <dd>{formatWhen(sync?.lastSyncAt ?? null)}</dd>
        </dl>
        {progress && <p className="muted">Syncing… {progress}</p>}
        {offline && !progress && <p className="muted">Offline, last synced {formatWhen(sync?.lastSyncAt ?? null)}</p>}
        {lastError && !progress && <p className="error mono">{lastError}</p>}
      </section>

      {tokens ? (
        <button className="button primary big" onClick={doSync} disabled={!!progress}>
          {progress ? 'Syncing…' : 'Sync now'}
        </button>
      ) : (
        <button className="button primary big" onClick={onConnect}>
          Connect COROS
        </button>
      )}

      {!tokens && hasPending && (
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

      <WarningsBox warnings={warnings} />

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
          <button
            className={`workout${w.isStrength ? ' tappable' : ''}`}
            onClick={() => w.isStrength && setOpenWorkout(openWorkout === w.labelId ? null : w.labelId)}
          >
            <strong>
              {w.sportName} · {shortDate(w.date)}
            </strong>
            {w.isStrength && <span className="muted"> {openWorkout === w.labelId ? '▲' : '▼'} sets</span>}
            <div className="muted">
              {[
                w.durationSec != null && formatDuration(w.durationSec),
                w.avgHr != null && `${w.avgHr} bpm avg`,
                w.calories != null && `${w.calories} kcal`,
                w.distanceKm != null && `${kmToMiles(w.distanceKm).toFixed(2)} mi`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </button>
          {openWorkout === w.labelId && w.strength && <StrengthSets s={w.strength} />}
          {openWorkout === w.labelId &&
            (w.lapRaw !== null ? (
              <RawBox title={`Raw lap data (labelId ${w.labelId}, sportType ${w.sportType})`} text={w.lapRaw} />
            ) : (
              <p className="muted">No lap data yet. It's fetched on the next sync.</p>
            ))}
        </section>
      ))}

      {tokens && (
        <button className="button destructive-outline" onClick={onDisconnect}>
          Disconnect COROS
        </button>
      )}
    </main>
  );
}

/** Simple set list for a strength workout. */
function StrengthSets({ s }: { s: StrengthSummary }) {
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

