// The one workouts list (D74, D81): rows for COROS workouts, manual workouts and Phred lifting
// sessions (a session shows its linked COROS workouts inside), the "workouts to link" banner, and
// the session page's COROS card (suggestions, linked workouts, manual linking, unlink).
import { useState } from 'react';
import { db, type Workout, type WorkoutSession } from '../db';
import { clock12 } from '../logging/day';
import { navigate, type Tab } from '../router';
import { type TrainingEntry, entryTitle } from '../training/entries';
import { workoutDate } from '../training/training';
import { useTraining } from '../training/useTraining';
import { TimeChart } from '../ui/Chart';
import { ChevronRight } from '../ui/icons';
import { useToast } from '../ui/Toast';
import { formatDuration, kmToMiles } from '../util/units';
import { corosSetsView, linkCandidates, linkedIds } from '../workouts/links';
import { dismissSuggestion, linkWorkout, undismiss, unlinkWorkout } from '../workouts/linkStore';
import { cardioText } from '../workouts/cardio';
import { lbText } from '../workouts/program';
import { CorosSetDetail } from './CorosSets';
import { WorkoutZones } from './HrZones';

const fmtBpm = (v: number) => `${Math.round(v)}`;

/**
 * Short facts for a COROS workout: duration, avg HR, miles, and the watch's sets/reps. `sets: false`
 * leaves those out (linking to a Phred workout, whose own sets are the real ones, D82).
 */
export function workoutFacts(w: Workout, opts: { sets?: boolean } = {}): string {
  const showSets = w.isStrength && opts.sets !== false;
  const sets = w.strength?.totalSets ?? w.sets;
  const reps = w.strength?.totalReps;
  return [
    w.durationSec != null && formatDuration(w.durationSec),
    w.avgHr != null && `${w.avgHr} bpm avg`,
    w.calories != null && `${w.calories} kcal (estimate)`,
    w.distanceKm != null && w.distanceKm > 0 && `${kmToMiles(w.distanceKm).toFixed(2)} mi`,
    showSets && sets != null && `${sets} sets`,
    showSets && reps != null && `${reps} reps`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** A COROS workout's max HR: from its FIT heart rate, else the summary's "Max Heart Rate". */
export function maxHrOf(w: Workout): number | null {
  const hist = w.fit?.hrSeconds;
  if (hist) {
    const bpms = Object.keys(hist).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (bpms.length) return Math.max(...bpms);
  }
  const t = w.summaryFields?.['Max Heart Rate'] ?? w.detailFields?.['Max Heart Rate'];
  const m = t?.match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

const clockTs = (ts: number) => clock12(new Date(ts * 1000).toISOString());

/** "12:05–1:10 PM" for a COROS workout (start only when there's no end). */
export function corosTimeText(w: Workout): string {
  if (w.startTs == null) return '';
  const end = w.endTs ?? (w.durationSec != null ? w.startTs + w.durationSec : null);
  if (end == null) return clockTs(w.startTs);
  const a = clockTs(w.startTs);
  const b = clockTs(end);
  const [aT, aP] = a.split(' ');
  const [, bP] = b.split(' ');
  return aP === bP ? `${aT}–${b}` : `${a}–${b}`;
}

/** The facts line for any entry. */
export function entryFacts(e: TrainingEntry): string {
  if (e.kind === 'coros') return workoutFacts(e.workout);
  if (e.kind === 'manual') {
    const m = e.manual;
    return [formatDuration(m.durationMin * 60), m.distanceMi != null && `${m.distanceMi.toFixed(2)} mi`, m.effort != null && `effort ${m.effort}/10`, m.zone2Min != null && `Zone 2 ~${m.zone2Min} min`]
      .filter(Boolean)
      .join(' · ');
  }
  const hr = e.linked.find((w) => w.avgHr != null)?.avgHr;
  const kcal = e.linked.reduce<number | null>((t, w) => (w.calories == null ? t : (t ?? 0) + w.calories), null);
  return [
    e.durationSec != null && formatDuration(e.durationSec),
    `${e.setsDone} set${e.setsDone === 1 ? '' : 's'}`,
    `${lbText(e.lb)} lb`,
    cardioText(e.session),
    hr != null && `${hr} bpm avg`,
    kcal != null && `${kcal} kcal (estimate)`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Opens an entry: a session's log, a manual workout's form, a COROS workout's detail. */
export function openEntry(e: TrainingEntry, tab?: Tab) {
  if (e.kind === 'session') navigate({ name: 'session', id: String(e.session.id) }, tab);
  else if (e.kind === 'manual') navigate({ name: 'manualWorkout', id: String(e.manual.id) }, tab);
  else navigate({ name: 'workout', id: e.workout.labelId }, tab);
}

function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'numeric', day: 'numeric' });
}

export function EntryRow({ e }: { e: TrainingEntry }) {
  return (
    <section className="card small">
      <button className="workout" onClick={() => openEntry(e)}>
        <span className="row-text">
          <strong className="clamp-2">
            {entryTitle(e)} · {shortDate(e.date)}
            {e.kind === 'manual' && <span className="tag linked">Manual</span>}
            {e.kind === 'session' && <span className="tag linked">{e.linked.length ? `Phred + COROS${e.linked.length > 1 ? ` ×${e.linked.length}` : ''}` : 'Phred'}</span>}
          </strong>
          <span className="muted block">{entryFacts(e)}</span>
          {e.kind === 'session' && e.linked.length > 0 && <span className="muted block small-text">{e.linked.map((w) => `${w.sportName} ${corosTimeText(w)}`).join(' · ')}</span>}
        </span>
        <span className="chevron">
          <ChevronRight />
        </span>
      </button>
    </section>
  );
}

/** Training tab: "1 workout to link" until each suggestion is answered → the first session with one. */
export function LinkBanner({ version }: { version: number }) {
  const t = useTraining(db, version);
  if (!t || t.suggestions.length === 0) return null;
  const n = t.suggestions.length;
  return (
    <section className="card small test-card">
      <button className="list-row" onClick={() => navigate({ name: 'session', id: String(t.suggestions[0].sessionId) })}>
        <span className="row-text">
          <strong>
            {n} workout{n === 1 ? '' : 's'} to link
          </strong>
          <span className="small-text muted block">COROS recorded something during a Phred workout. Tap to check.</span>
        </span>
        <span className="chevron">
          <ChevronRight />
        </span>
      </button>
    </section>
  );
}

async function linkWithToast(toast: ReturnType<typeof useToast>, sessionId: number, w: Workout) {
  const r = await linkWorkout(db, sessionId, w.labelId);
  if (r === 'linked-elsewhere') toast('That COROS workout is linked to another Phred workout. Unlink it there first.');
  else if (r === 'linked') toast(`Linked COROS ${w.sportName}`, () => unlinkWorkout(db, sessionId, w.labelId));
}

/** Session page, at the top: "Link to COROS Strength 12:05–1:10 PM?" until answered. */
export function CorosSuggestions({ session: s }: { session: WorkoutSession }) {
  const toast = useToast();
  const t = useTraining(db);
  if (!t) return null;
  const byId = new Map(t.workouts.map((w) => [w.labelId, w]));
  const suggested = t.suggestions.filter((x) => x.sessionId === s.id).map((x) => byId.get(x.labelId)).filter((w): w is Workout => !!w);
  return (
    <>
      {suggested.map((w) => (
        <section className="card test-card" key={`sug-${w.labelId}`}>
          <p>
            Link to COROS {w.sportName} {corosTimeText(w)}?
          </p>
          <p className="small-text muted">{workoutFacts(w, { sets: false })}</p>
          <div className="button-row">
            <button className="button small primary" onClick={() => linkWithToast(toast, s.id!, w)}>
              Link
            </button>
            <button
              className="button small secondary"
              onClick={async () => {
                const id = await dismissSuggestion(db, s.id!, w.labelId);
                toast('Not linked', id != null ? () => undismiss(db, id) : undefined);
              }}
            >
              Not this one
            </button>
          </div>
        </section>
      ))}
    </>
  );
}

/**
 * Session page, below Phred's exercises and sets (D82): each linked COROS workout's time, HR, calories,
 * zones and HR chart (its own set list collapsed), "Link a COROS workout", Unlink.
 */
export function CorosLinksCard({ session }: { session: WorkoutSession }) {
  const toast = useToast();
  const t = useTraining(db);
  const [picking, setPicking] = useState(false);
  if (!t) return null;
  const s = t.sessions.find((x) => x.id === session.id) ?? session;
  const byId = new Map(t.workouts.map((w) => [w.labelId, w]));
  const linked = linkedIds(s).map((id) => byId.get(id)).filter((w): w is Workout => !!w);
  const candidates = linkCandidates(s, t.sessions, t.workouts, workoutDate);
  if (s.status !== 'done' && !linked.length) return null;
  return (
    <>
      {linked.map((w) => (
        <section className="card" key={`lnk-${w.labelId}`}>
          <h2 className="card-title">COROS · {w.sportName}</h2>
          <p className="num">
            {corosTimeText(w)}
            {w.durationSec != null && ` · ${formatDuration(w.durationSec)}`}
          </p>
          <p className="small-text">
            {[
              w.avgHr != null && `avg ${w.avgHr} bpm`,
              maxHrOf(w) != null && `max ${maxHrOf(w)} bpm`,
              w.calories != null && `${w.calories} kcal (estimate)`,
              w.distanceKm != null && w.distanceKm > 0 && `${kmToMiles(w.distanceKm).toFixed(2)} mi`,
            ]
              .filter(Boolean)
              .join(' · ') || 'No heart rate yet'}
            {w.isStrength && w.avgHr != null && <span className="muted"> (HR low trust while lifting)</span>}
          </p>
          <WorkoutZones w={w} inline />
          {w.fit?.series?.has.hr && (
            <div className="test-result">
              <p className="label">Heart rate (bpm)</p>
              <TimeChart minutes={w.fit.series.minutes} values={w.fit.series.hr} format={fmtBpm} ariaLabel="Heart rate over time" />
            </div>
          )}
          {corosSetsView(w, true) === 'collapsed' && <CorosSetDetail w={w} />}
          <div className="button-row">
            <button className="button small secondary" onClick={() => navigate({ name: 'workout', id: w.labelId })}>
              Heart rate & charts
            </button>
            <button
              className="button small secondary"
              onClick={async () => {
                await unlinkWorkout(db, s.id!, w.labelId);
                toast(`Unlinked COROS ${w.sportName}`, () => linkWorkout(db, s.id!, w.labelId).then(() => undefined));
              }}
            >
              Unlink
            </button>
          </div>
        </section>
      ))}
      {s.status === 'done' && (
        <section className="card small">
          {!picking ? (
            <button className="text-link" onClick={() => setPicking(true)}>
              Link a COROS workout
            </button>
          ) : (
            <>
              <p className="label">COROS workouts that day, not linked yet</p>
              {candidates.length === 0 && <p className="muted small-text">None. COROS workouts show here after the watch syncs.</p>}
              {candidates.map((w) => (
                <button
                  className="list-row"
                  key={w.labelId}
                  onClick={async () => {
                    await linkWithToast(toast, s.id!, w);
                    setPicking(false);
                  }}
                >
                  <span className="row-text">
                    <strong className="clamp-2">
                      {w.sportName} · {corosTimeText(w)}
                    </strong>
                    <span className="small-text muted block">{workoutFacts(w, { sets: false })}</span>
                  </span>
                  <span className="row-nums text-link">Link</span>
                </button>
              ))}
              <button className="text-link" onClick={() => setPicking(false)}>
                Cancel
              </button>
            </>
          )}
        </section>
      )}
    </>
  );
}

/** Workout detail: "Part of Phred workout: Leg Day 1" when the COROS workout is linked. */
export function LinkedSessionNote({ labelId }: { labelId: string }) {
  const t = useTraining(db);
  const s = t?.sessions.find((x) => linkedIds(x).includes(labelId));
  if (!s) return null;
  return (
    <section className="card small">
      <button className="list-row" onClick={() => navigate({ name: 'session', id: String(s.id) })}>
        <span className="row-text">
          Part of Phred workout: <strong>{s.dayName || 'Lifting'}</strong>
        </span>
        <span className="chevron">
          <ChevronRight />
        </span>
      </button>
    </section>
  );
}
