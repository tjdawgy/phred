// Lifting log (D76, D77): Training's "Today's workout" card, the live log (every change saved
// at once), past sessions, and an exercise's history.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db, type Program, type WorkoutSession, type WorkoutSet } from '../db';
import { clock12, dayOf, hhmmOf } from '../logging/day';
import { dayText, whenIso, whenProblem, type When } from '../logging/when';
import { goBack, navigate } from '../router';
import { isoDate } from '../util/time';
import { useToast } from '../ui/Toast';
import { CalculatorIcon, ChevronRight } from '../ui/icons';
import {
  bestSet,
  dayPlan,
  dayPreview,
  daysOfWeek,
  dayTitle,
  groupItems,
  lastText,
  lbText,
  LOADS,
  loggedName,
  programWeek,
  repsPlaceholder,
  setsText,
  setVolume,
  shortDay,
  startText,
  targetText,
  weekdayOf,
  weightHint,
  weightIsEach,
  WEEKDAY_SHORT,
  type Load,
  type RepUnit,
  type SessionItem,
} from '../workouts/program';
import { actualMinutes, customMachines, MACHINES, tidyMachine, timedText } from '../workouts/cardio';
import {
  addExtra,
  addSet,
  applyWeight,
  deleteSession,
  exerciseHistory,
  finishSession,
  lastSetsFor,
  loadSession,
  loggedExerciseNames,
  moveSession,
  removeExtra,
  removeSet,
  restoreSession,
  setTimed,
  setItemDone,
  setItemNote,
  setSkipped,
  startSession,
  swapItem,
  updateSet,
  useLifting,
  LIFTING_EVENT,
  type HistoryEntry,
  type SessionData,
} from '../workouts/store';
import { testsForDay } from '../workouts/tests';
import { BackBar } from './BackBar';
import { DayTests, sessionResultAt } from './ProgramTests';
import { afterKeyboard } from './AddSheets';
import { WeightCalcSheet } from './WeightCalc';
import { WhenField } from './WhenField';
import { CorosLinksCard, CorosSuggestions } from './TrainingEntries';

const minutesBetween = (a: string, b: string | null) => (b ? Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)) : null);
const sessionVolume = (sets: WorkoutSet[]) => sets.filter((s) => s.done).reduce((t, s) => t + setVolume(s), 0);

/** Training tab: today's day from the program (by weekday), Start, or pick another day; the workout in progress; this week's lb. */
export function TodaysWorkoutCard() {
  const data = useLifting(db);
  const today = isoDate(new Date());
  if (!data) return null;
  const p = data.program;
  const doneToday = data.sessions.filter((s) => s.status === 'done' && s.date === today);
  const footer = (
    <div className="lift-footer">
      <span className="small-text">
        This week: <strong className="num">{lbText(data.weekLb)} lb</strong> lifted
      </span>
      <span className="lift-links">
        {data.sessions.length > 0 && (
          <button className="text-link" onClick={() => navigate({ name: 'sessions' })}>
            Sessions
          </button>
        )}
        <button className="text-link" onClick={() => navigate({ name: 'program' })}>
          Program
        </button>
      </span>
    </div>
  );
  if (data.active) {
    const a = data.active;
    return (
      <section className="card">
        <h2 className="card-title">Workout in progress</h2>
        <p className="lift-day">{dayTitle(a.dayName, a.week, a.phase)}</p>
        <p className="small-text muted">Started {dayText(a.date, today) === 'Today' ? '' : `${dayText(a.date, today)} `}{clock12(a.startedAt)}</p>
        <button className="button primary" onClick={() => navigate({ name: 'session', id: String(a.id) })}>
          Resume
        </button>
        {footer}
      </section>
    );
  }
  if (!p)
    return (
      <section className="card">
        <h2 className="card-title">Today's workout</h2>
        <p className="muted">No program yet. Import one to get a workout for each day.</p>
        <button className="button secondary" onClick={() => navigate({ name: 'programImport' })}>
          Import program
        </button>
        {footer}
      </section>
    );
  const pw = programWeek(p.rows, p.startDate, today);
  const weekday = weekdayOf(today);
  const day = dayPlan(p.rows, pw.planWeek, weekday);
  const days = daysOfWeek(p.rows, pw.planWeek);
  const exercises = day?.rows.filter((r) => r.kind === 'exercise') ?? [];
  const todaysTests = testsForDay(p.rows, p.startDate, today, weekday, pw.week);
  const others = day?.rows.filter((r) => r.kind !== 'exercise') ?? [];
  return (
    <section className="card">
      <h2 className="card-title">Today's workout</h2>
      {pw.beforeStart && <p className="small-text lift-note">Starts {startText(p.startDate)} · you can try any day now</p>}
      {todaysTests.length > 0 && <p className="small-text lift-note">Test first: {todaysTests.map((r) => r.name).join(' · ')}</p>}
      {day ? (
        <>
          <button className="lift-day lift-day-link" onClick={() => navigate({ name: 'dayPreview', weekday })}>
            {dayTitle(day.dayName, pw.week, day.phase)} <ChevronRight />
          </button>
          <p className="small-text muted clamp-2">
            {exercises.map((r) => r.name).join(' · ')}
            {others.length > 0 && ` · ${others.map((r) => `${r.name} ${r.minutes} min`).join(' · ')}`}
          </p>
          {day.settings.easy && <p className="small-text lift-note">Easy: half the sets, about 10% lighter</p>}
          {day.settings.notes.map((n, i) => (
            <p className="small-text muted" key={i}>
              {n}
            </p>
          ))}
          {doneToday.length > 0 && <p className="small-text good-text">Done today ✓ {doneToday.map((s) => s.dayName).join(', ')}</p>}
          <StartButton programId={p.id!} weekday={weekday} />
        </>
      ) : (
        <>
          <p className="lift-day">Rest day · Week {pw.week}</p>
          {todaysTests.length > 0 && (
            <button className="button secondary" onClick={() => navigate({ name: 'dayPreview', weekday })}>
              Enter test result
            </button>
          )}
        </>
      )}
      {days.length > 0 && (
        <>
          <p className="label">Preview or do another day</p>
          <div className="chips">
            {days.map((d) => (
              <button key={d.weekday} className={`chip${weekday === d.weekday ? ' on' : ''}`} onClick={() => navigate({ name: 'dayPreview', weekday: d.weekday })}>
                {WEEKDAY_SHORT[d.weekday]} · {d.dayName}
              </button>
            ))}
          </div>
        </>
      )}
      {footer}
    </section>
  );
}

/** Start a program day (its week: the current one unless given) and open the log. */
function StartButton({ programId, weekday, week, label = 'Start' }: { programId: number; weekday: number; week?: number; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        className="button primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const program = await db.programs.get(programId);
            if (!program) throw new Error('That program is gone.');
            const id = await startSession(db, program, weekday, new Date(), week);
            navigate({ name: 'session', id: String(id) });
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </button>
      {error && <p className="error small-text">{error}</p>}
    </>
  );
}

// ---- read-only day preview

/** A program day for a week, as Start would create it. Opening it never creates or changes a session. */
export function DayPreviewScreen({ weekday, week }: { weekday: number; week?: number }) {
  const data = useLifting(db);
  const today = isoDate(new Date());
  if (!data) return <main><BackBar title="Workout day" /></main>;
  const p = data.program;
  if (!p)
    return (
      <main>
        <BackBar title="Workout day" />
        <p className="muted">No active program.</p>
      </main>
    );
  const current = programWeek(p.rows, p.startDate, today);
  const pv = dayPreview(p.rows, p.startDate, today, weekday, week);
  const day = pv.day;
  const isCurrentWeek = pv.week === current.week;
  const groups = groupItems(pv.items);
  // Tests (D80): from the start date on; results can be entered when this is the current week.
  const tests = testsForDay(p.rows, p.startDate, today, weekday, pv.week);
  const canEnter = isCurrentWeek && !current.beforeStart;
  return (
    <main className="lift-page">
      <BackBar title={day ? day.dayName : `${WEEKDAY_SHORT[weekday]} · Week ${pv.week}`} />
      <DayTests program={p} rows={tests} readOnly={!canEnter} note={canEnter ? undefined : `Enter this result in week ${pv.week}, or any time on Training goals.`} />
      {day ? (
        <>
          <p className="small-text muted">
            {WEEKDAY_SHORT[weekday]} · {dayTitle('', pv.week, day.phase)}
            {pv.planWeek !== pv.week && ` (repeats week ${pv.planWeek})`}
            {isCurrentWeek ? ' · this week' : ''}
          </p>
          {day.settings.easy && <p className="small-text lift-note">Easy: half the sets, about 10% lighter</p>}
          {day.settings.notes.map((n, i) => (
            <p className="small-text lift-note" key={i}>
              {n}
            </p>
          ))}
          {groups.map((g) =>
            g.pair && g.items.length > 1 ? (
              <section className="card lift-pair" key={g.pair}>
                <p className="label">Pair {g.pair} · alternate sets</p>
                {g.items.map((i) => (
                  <PreviewItem key={i.id} item={i} />
                ))}
              </section>
            ) : (
              <section className="card" key={g.items[0].id}>
                <PreviewItem item={g.items[0]} />
              </section>
            ),
          )}
          {data.active ? (
            <>
              <p className="small-text muted">A workout is in progress. Finish it before starting another.</p>
              <button className="button secondary" onClick={() => navigate({ name: 'session', id: String(data.active!.id) })}>
                Resume workout
              </button>
            </>
          ) : (
            <>
              {!isCurrentWeek && <p className="small-text muted">You're in week {current.week}. Starting this logs it as week {pv.week}.</p>}
              <StartButton programId={p.id!} weekday={weekday} week={pv.week} label={isCurrentWeek ? 'Start' : `Start week ${pv.week}`} />
            </>
          )}
        </>
      ) : (
        <p className="muted">Nothing planned on {WEEKDAY_SHORT[weekday]} in week {pv.week}.</p>
      )}
    </main>
  );
}

function PreviewItem({ item }: { item: SessionItem }) {
  if (item.kind !== 'exercise')
    return (
      <div className="lift-item">
        <div className="lift-head">
          <strong>{item.name}</strong>
          <span className="muted">· {item.minutes} min</span>
          {item.optional && <span className="tag">optional</span>}
        </div>
        {item.notes && <p className="small-text muted lift-cue">{item.notes}</p>}
      </div>
    );
  return (
    <div className="lift-item">
      <div className="lift-head">
        <button className="lift-name" onClick={() => navigate({ name: 'exercise', id: item.name })}>
          {item.name}
        </button>
        {item.optional && <span className="tag">optional</span>}
      </div>
      <p className="small-text lift-target">{targetText(item)}</p>
      {item.notes && <p className="small-text muted lift-cue">{item.notes}</p>}
      {item.swapName && (
        <p className="small-text faint">
          Swap: {item.swapName}
          {item.swapReason && ` (${item.swapReason})`}
        </p>
      )}
    </div>
  );
}

// ---- the live log

type Lasts = Record<string, { date: string; sets: WorkoutSet[] } | null>;

export function SessionScreen({ id }: { id: string }) {
  const toast = useToast();
  const sid = Number(id);
  const [data, setData] = useState<SessionData | null | undefined>(undefined);
  const [lasts, setLasts] = useState<Lasts>({});
  const [program, setProgram] = useState<Program | null>(null);
  const [rev, setRev] = useState(0);
  const today = isoDate(new Date());

  const reload = useCallback(async () => {
    const d = await loadSession(db, sid);
    setData(d);
    setRev((r) => r + 1);
    if (!d) return;
    setProgram(d.session.programId != null ? ((await db.programs.get(d.session.programId)) ?? null) : null);
    const out: Lasts = {};
    for (const i of d.session.items) if (i.kind === 'exercise') out[i.id] = await lastSetsFor(db, loggedName(i), sid);
    setLasts(out);
  }, [sid]);
  useEffect(() => {
    reload();
  }, [reload]);
  // lb lifted so far, kept current as sets are typed and ticked (without redrawing the rows).
  const [liveLb, setLiveLb] = useState<number | null>(null);
  useEffect(() => {
    const update = () => db.workoutSets.where('sessionId').equals(sid).toArray().then((s) => setLiveLb(sessionVolume(s)));
    update();
    window.addEventListener(LIFTING_EVENT, update);
    return () => window.removeEventListener(LIFTING_EVENT, update);
  }, [sid]);

  if (data === undefined) return <main><BackBar title="Workout" /></main>;
  if (data === null)
    return (
      <main>
        <BackBar title="Workout" />
        <p className="muted">This workout isn't here any more.</p>
      </main>
    );
  const { session, sets } = data;
  const active = session.status === 'active';
  const groups = groupItems(session.items);
  const lb = liveLb ?? sessionVolume(sets);
  return (
    <main className="lift-page">
      <BackBar title={session.dayName || 'Workout'} />
      <p className="small-text muted">
        {dayTitle('', session.week, session.phase)}
        {session.programName && ` · ${session.programName}`}
      </p>
      <p className="small-text muted">
        {active ? `Started ${clock12(session.startedAt)}` : `${dayText(session.date, today)} · ${clock12(session.startedAt)}–${session.endedAt ? clock12(session.endedAt) : '?'}`}
        {!active && session.endedAt && ` · ${minutesBetween(session.startedAt, session.endedAt)} min`} · {lbText(lb)} lb lifted
      </p>
      {session.weekNotes.map((n, i) => (
        <p className="small-text lift-note" key={i}>
          {n}
        </p>
      ))}
      <CorosSuggestions session={session} />
      {program && <DayTests program={program} rows={testsForDay(program.rows, program.startDate, session.date, session.weekday, session.week)} at={sessionResultAt(session)} sessionId={session.id!} />}
      {groups.map((g) =>
        g.pair && g.items.length > 1 ? (
          <section className="card lift-pair" key={g.pair}>
            <p className="label">Pair {g.pair} · alternate sets</p>
            {g.items.map((i) => (
              <ItemBlock key={i.id} item={i} session={session} sets={sets.filter((s) => s.itemId === i.id)} last={lasts[i.id] ?? null} rev={rev} reload={reload} today={today} />
            ))}
          </section>
        ) : (
          <section className="card" key={g.items[0].id}>
            <ItemBlock item={g.items[0]} session={session} sets={sets.filter((s) => s.itemId === g.items[0].id)} last={lasts[g.items[0].id] ?? null} rev={rev} reload={reload} today={today} />
          </section>
        ),
      )}
      <AddExercise sessionId={sid} onAdded={reload} />
      <CorosLinksCard session={session} />
      {active ? (
        <button
          className="button primary big"
          onClick={async () => {
            await finishSession(db, sid);
            const fresh = await db.workoutSets.where('sessionId').equals(sid).toArray();
            const done = fresh.filter((s) => s.done).length;
            toast(`Workout saved · ${done} set${done === 1 ? '' : 's'} · ${lbText(sessionVolume(fresh))} lb`);
            goBack();
          }}
        >
          Finish workout
        </button>
      ) : (
        <SessionTimes key={`${session.startedAt}-${session.endedAt}`} session={session} onSaved={reload} />
      )}
      <DeleteSession session={session} />
    </main>
  );
}

function ItemBlock({
  item,
  session,
  sets,
  last,
  rev,
  reload,
  today,
}: {
  item: SessionItem;
  session: WorkoutSession;
  sets: WorkoutSet[];
  last: { date: string; sets: WorkoutSet[] } | null;
  rev: number;
  reload: () => void;
  today: string;
}) {
  const sid = session.id!;
  const [noteOpen, setNoteOpen] = useState(item.note !== '');
  const [note, setNote] = useState(item.note);
  const [done, setDone] = useState(item.done);
  if (item.kind !== 'exercise')
    return (
      <div className="lift-item">
        <label className="toggle lift-check">
          <input
            type="checkbox"
            checked={done}
            onChange={(e) => {
              setDone(e.target.checked);
              setItemDone(db, sid, item.id, e.target.checked);
            }}
          />
          <span className="row-text">
            <strong>{item.name}</strong> {item.minutes != null && <span className="muted">· {item.minutes} min</span>}
            {item.optional && <span className="tag">optional</span>}
          </span>
        </label>
        <TimedFields sid={sid} item={item} />
        {item.notes && <p className="small-text muted lift-cue">{item.notes}</p>}
      </div>
    );
  const name = loggedName(item);
  const hint = weightHint(item, last);
  const hintApplies = hint && sets.some((s) => !s.done && (s.weightLb ?? 0) < hint.to);
  const lt = lastText(last, today);
  return (
    <div className={`lift-item${item.skipped ? ' skipped' : ''}`}>
      <div className="lift-head">
        <button className="lift-name" onClick={() => navigate({ name: 'exercise', id: name })}>
          {name}
        </button>
        {item.optional && <span className="tag">optional</span>}
        {item.extra && <span className="tag">added</span>}
      </div>
      {item.swapped && <p className="small-text muted">Swapped for {item.name}{item.swapReason && ` (${item.swapReason})`}</p>}
      {!item.extra && <p className="small-text lift-target">{targetText(item)}</p>}
      {item.notes && !item.swapped && <p className="small-text muted lift-cue">{item.notes}</p>}
      {lt && <p className="small-text faint">{lt}</p>}
      {hintApplies && (
        <button
          className="chip lift-hint"
          onClick={async () => {
            await applyWeight(db, sid, item.id, hint!.to);
            reload();
          }}
        >
          Try +{hint!.step} lb → {hint!.to}
        </button>
      )}
      {item.skipped ? (
        <p className="small-text muted">Skipped</p>
      ) : (
        sets.map((s, n) => <SetRow key={`${s.id}-${rev}`} set={s} n={n + 1} item={item} />)
      )}
      <div className="lift-actions">
        {!item.skipped && (
          <>
            <button
              className="text-link"
              onClick={async () => {
                await addSet(db, sid, item.id);
                reload();
              }}
            >
              + Set
            </button>
            {sets.length > 0 && (
              <button
                className="text-link"
                onClick={async () => {
                  await removeSet(db, sets[sets.length - 1].id!);
                  reload();
                }}
              >
                − Set
              </button>
            )}
          </>
        )}
        {item.swapName && (
          <button
            className="text-link"
            onClick={async () => {
              await swapItem(db, sid, item.id, !item.swapped);
              reload();
            }}
          >
            {item.swapped ? `Back to ${item.name}` : `Swap: ${item.swapName}`}
          </button>
        )}
        {item.extra ? (
          <button
            className="text-link danger"
            onClick={async () => {
              await removeExtra(db, sid, item.id);
              reload();
            }}
          >
            Remove
          </button>
        ) : (
          <button
            className="text-link"
            onClick={async () => {
              await setSkipped(db, sid, item.id, !item.skipped);
              reload();
            }}
          >
            {item.skipped ? 'Unskip' : 'Skip'}
          </button>
        )}
        {!noteOpen && (
          <button className="text-link" onClick={() => setNoteOpen(true)}>
            Note
          </button>
        )}
      </div>
      {noteOpen && (
        <textarea
          className="text lift-note-box"
          rows={2}
          value={note}
          placeholder="Note for this exercise"
          onChange={(e) => {
            setNote(e.target.value);
            setItemNote(db, sid, item.id, e.target.value);
          }}
        />
      )}
    </div>
  );
}

/** Minutes done (cardio D83, stretch D87) and, for cardio, the machine. Every change is saved. Zone 2 never comes from these minutes. */
function TimedFields({ sid, item }: { sid: number; item: SessionItem }) {
  const [minutes, setMinutes] = useState(() => String(actualMinutes(item) ?? ''));
  const [machine, setMachine] = useState(item.machine ?? '');
  const [typing, setTyping] = useState(false);
  const [custom, setCustom] = useState<string[]>([]);
  const isCardio = item.kind === 'cardio';
  useEffect(() => {
    if (isCardio) db.workoutSessions.toArray().then((all) => setCustom(customMachines(all)));
  }, [isCardio]);
  const save = (name: string) => {
    setMachine(name);
    setTimed(db, sid, item.id, { machine: tidyMachine(name) || null });
  };
  const options = [...MACHINES, ...custom];
  if (!typing && machine && !options.includes(machine)) options.push(machine);
  return (
    <>
      <div className="cardio-fields">
        <label className="field">
          <span className="label">Minutes</span>
          <input
            className="text"
            inputMode="decimal"
            value={minutes}
            placeholder={item.minutes == null ? 'min' : String(item.minutes)}
            onChange={(e) => {
              setMinutes(e.target.value);
              setTimed(db, sid, item.id, { actualMin: numOrNull(e.target.value) });
            }}
          />
        </label>
        {isCardio && (
          <label className="field">
            <span className="label">Machine</span>
            <select
              className="text"
              aria-label="Machine"
              value={typing ? 'other:' : machine}
              onChange={(e) => {
                const other = e.target.value === 'other:';
                setTyping(other);
                save(other ? '' : e.target.value);
              }}
            >
              <option value="">Pick one</option>
              {options.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              <option value="other:">Other…</option>
            </select>
          </label>
        )}
      </div>
      {typing && <input className="text" value={machine} placeholder="Machine name" aria-label="Machine name" autoFocus onChange={(e) => save(e.target.value)} />}
    </>
  );
}

const unitLabel = (u: RepUnit) => (u === 'sec' ? 'sec' : u);
const numOrNull = (s: string) => {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** One set: weight (lb), reps, reps-left chips, ✓. Every keystroke is saved. */
function SetRow({ set, n, item }: { set: WorkoutSet; n: number; item: SessionItem }) {
  const [weight, setWeight] = useState(set.weightLb == null ? '' : String(set.weightLb));
  const [reps, setReps] = useState(set.reps == null ? '' : String(set.reps));
  const [left, setLeft] = useState<number | null>(set.repsLeft);
  const [done, setDone] = useState(set.done);
  const [calc, setCalc] = useState(false);
  const hasWeight = set.load !== 'band';
  const wUnit = set.load === 'bodyweight' ? '+lb' : weightIsEach(set) ? 'lb each' : 'lb';
  const saveWeight = (text: string) => {
    setWeight(text);
    updateSet(db, set.id!, { weightLb: numOrNull(text) ?? (set.load === 'bodyweight' ? 0 : null) });
  };
  return (
    <div className={`set-row${done ? ' done' : ''}`}>
      <div className="set-main">
        <span className="set-n muted">{n}</span>
        {hasWeight ? (
          <label className="set-field">
            <span className="muted set-unit">{wUnit}</span>
            <input
              className="text set-input"
              inputMode="decimal"
              value={weight}
              placeholder={set.load === 'bodyweight' ? '0' : 'lb'}
              aria-label={`Set ${n} ${set.load === 'bodyweight' ? 'added weight' : 'weight'} ${wUnit === 'lb each' ? 'lb each' : 'lb'}`}
              onChange={(e) => saveWeight(e.target.value)}
            />
          </label>
        ) : (
          <span className="muted small-text set-band">band</span>
        )}
        {hasWeight && (
          <button
            type="button"
            className="icon-button set-calc"
            aria-label={`Set ${n} weight calculator`}
            onClick={() => afterKeyboard(() => setCalc(true))}
          >
            <CalculatorIcon />
          </button>
        )}
        <label className="set-field">
          <span className="muted set-unit">{unitLabel(set.unit)}</span>
          <input
            className="text set-input"
            inputMode="numeric"
            value={reps}
            placeholder={repsPlaceholder(item) || '—'}
            aria-label={`Set ${n} ${unitLabel(set.unit)}`}
            onChange={(e) => {
              setReps(e.target.value);
              const v = numOrNull(e.target.value);
              updateSet(db, set.id!, { reps: v == null ? null : Math.round(v) });
            }}
          />
        </label>
        <button
          className={`set-check${done ? ' on' : ''}`}
          aria-label={done ? `Set ${n} logged; tap to undo` : `Log set ${n}`}
          aria-pressed={done}
          onClick={() => {
            setDone(!done);
            updateSet(db, set.id!, { done: !done });
          }}
        >
          ✓
        </button>
      </div>
      {calc && (
        <WeightCalcSheet
          exercise={set.exercise}
          initial={weight}
          unit={wUnit}
          barbell={set.load === 'barbell'}
          onUse={(lb) => {
            saveWeight(String(lb));
            setCalc(false);
          }}
          onClose={() => setCalc(false)}
        />
      )}
      {set.unit === 'reps' && (
        <div className="rir-chips" role="group" aria-label={`Set ${n} reps left`}>
          <span className="muted small-text">left</span>
          {[0, 1, 2, 3, 4].map((v) => (
            <button
              key={v}
              className={`rir${left === v ? ' on' : ''}`}
              onClick={() => {
                const next = left === v ? null : v;
                setLeft(next);
                updateSet(db, set.id!, { repsLeft: next });
              }}
            >
              {v === 4 ? '4+' : v}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AddExercise({ sessionId, onAdded }: { sessionId: number; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [load, setLoad] = useState<Load>('dumbbells');
  const [unit, setUnit] = useState<RepUnit>('reps');
  const [perSide, setPerSide] = useState(false);
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (open) loggedExerciseNames(db).then(setNames);
  }, [open]);
  if (!open)
    return (
      <button className="button secondary" onClick={() => setOpen(true)}>
        + Add an exercise
      </button>
    );
  return (
    <section className="card">
      <h3>Add an exercise</h3>
      <label className="field">
        <span className="label">Name</span>
        <input className="text" list="lift-names" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <datalist id="lift-names">
          {names.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </label>
      <div className="field-row">
        <label className="field">
          <span className="label">Load</span>
          <select className="text" value={load} onChange={(e) => setLoad(e.target.value as Load)}>
            {LOADS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Count</span>
          <select className="text" value={unit} onChange={(e) => setUnit(e.target.value as RepUnit)}>
            <option value="reps">reps</option>
            <option value="steps">steps</option>
            <option value="sec">seconds</option>
          </select>
        </label>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={perSide} onChange={(e) => setPerSide(e.target.checked)} /> Per side
      </label>
      <div className="button-row">
        <button
          className="button small primary"
          disabled={!name.trim()}
          onClick={async () => {
            await addExtra(db, sessionId, { name, load, unit, perSide, sets: 3 });
            setOpen(false);
            setName('');
            onAdded();
          }}
        >
          Add with 3 sets
        </button>
        <button className="button small secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/** A finished session's start and end (D70 picker). */
function SessionTimes({ session, onSaved }: { session: WorkoutSession; onSaved: () => void }) {
  const toast = useToast();
  const [start, setStart] = useState<When>({ date: session.date, time: hhmmOf(session.startedAt) });
  const [end, setEnd] = useState<When>(session.endedAt ? { date: dayOf(session.endedAt), time: hhmmOf(session.endedAt) } : { date: session.date, time: hhmmOf(session.startedAt) });
  const startIso = whenIso(start);
  const endIso = whenIso(end);
  const changed = startIso.slice(0, 16) !== session.startedAt.slice(0, 16) || endIso.slice(0, 16) !== (session.endedAt ?? '').slice(0, 16);
  const order = new Date(endIso) < new Date(startIso) ? 'The end is before the start.' : null;
  const ok = !whenProblem(start) && !whenProblem(end) && !order;
  return (
    <section className="card">
      <WhenField label="Started" value={start} onChange={setStart} />
      <WhenField label="Finished" value={end} onChange={setEnd} />
      {order && <p className="error small-text">{order}</p>}
      {changed && (
        <button
          className="button small primary"
          disabled={!ok}
          onClick={async () => {
            const before = { startedAt: session.startedAt, endedAt: session.endedAt };
            await moveSession(db, session.id!, startIso, endIso);
            onSaved();
            toast('Times saved', async () => {
              await moveSession(db, session.id!, before.startedAt, before.endedAt);
              onSaved();
            });
          }}
        >
          Save times
        </button>
      )}
    </section>
  );
}

function DeleteSession({ session }: { session: WorkoutSession }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  if (!confirm)
    return (
      <button className="button danger-text" onClick={() => setConfirm(true)}>
        Delete workout
      </button>
    );
  return (
    <div className="confirm-box">
      <p>Delete this workout and every set logged in it?</p>
      <div className="button-row">
        <button
          className="button small primary"
          onClick={async () => {
            const undo = await deleteSession(db, session.id!);
            goBack();
            toast('Workout deleted', undo ? () => restoreSession(db, undo) : undefined);
          }}
        >
          Delete
        </button>
        <button className="button small secondary" onClick={() => setConfirm(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---- past sessions and exercise history

export function SessionsScreen() {
  const data = useLifting(db);
  const [sets, setSets] = useState<WorkoutSet[]>([]);
  useEffect(() => {
    db.workoutSets.toArray().then(setSets);
  }, [data]);
  const bySession = useMemo(() => {
    const m = new Map<number, WorkoutSet[]>();
    for (const s of sets) m.set(s.sessionId, [...(m.get(s.sessionId) ?? []), s]);
    return m;
  }, [sets]);
  const today = isoDate(new Date());
  return (
    <main>
      <BackBar title="Lifting sessions" />
      {data?.sessions.length === 0 && <p className="muted">No sessions yet.</p>}
      {data?.sessions.map((s) => {
        const ss = bySession.get(s.id!) ?? [];
        const done = ss.filter((x) => x.done).length;
        const timed = timedText(s);
        return (
          <section className="card small" key={s.id}>
            <button className="list-row" onClick={() => navigate({ name: 'session', id: String(s.id) })}>
              <span className="row-text">
                <strong className="clamp-2">{s.dayName || 'Workout'}</strong>
                <span className="muted block small-text">
                  {shortDay(s.date, today)} · {clock12(s.startedAt)}
                  {s.status === 'active' ? ' · in progress' : s.endedAt ? ` · ${minutesBetween(s.startedAt, s.endedAt)} min` : ''} · {done} set{done === 1 ? '' : 's'}
                </span>
                {timed && <span className="muted block small-text">{timed}</span>}
              </span>
              <span className="row-nums">{lbText(sessionVolume(ss))} lb</span>
              <span className="chevron">
                <ChevronRight />
              </span>
            </button>
          </section>
        );
      })}
    </main>
  );
}

export function ExerciseScreen({ name }: { name: string }) {
  const [hist, setHist] = useState<HistoryEntry[] | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    exerciseHistory(db, name).then((h) => alive.current && setHist(h));
    return () => {
      alive.current = false;
    };
  }, [name]);
  const today = isoDate(new Date());
  const all = hist?.flatMap((h) => h.sets) ?? [];
  const best = bestSet(all);
  return (
    <main>
      <BackBar title={hist?.[0]?.sets[0]?.exercise ?? name} />
      {hist && hist.length === 0 && <p className="muted">Nothing logged for {name} yet.</p>}
      {best && (
        <section className="card">
          <p className="label">Best set</p>
          <p className="big-value">{setsText([best])}</p>
          <p className="small-text muted">{shortDay(best.date, today)}</p>
        </section>
      )}
      {hist?.map((h) => {
        const b = bestSet(h.sets);
        return (
          <section className="card small" key={h.session.id}>
            <button className="list-row" onClick={() => navigate({ name: 'session', id: String(h.session.id) })}>
              <span className="row-text">
                <strong>{shortDay(h.session.date, today)}</strong> <span className="muted small-text">· {h.session.dayName}</span>
                <span className="block small-text">{h.sets.map((s) => setsText([s])).join(', ')}</span>
                {b && <span className="block small-text muted">Best: {setsText([b])}</span>}
              </span>
              <span className="row-nums">{lbText(sessionVolume(h.sets))} lb</span>
            </button>
          </section>
        );
      })}
    </main>
  );
}
