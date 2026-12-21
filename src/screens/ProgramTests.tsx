// Program tests and goals (D80): the "Test first" card (day preview and workout), Training's
// "This week's tests" and Goals cards, and the Training goals page (tests with baseline → target →
// retest, consistency per program week, a link to the weight goal).
import { useMemo, useState } from 'react';
import { db, type Program, type TestResult, type WorkoutSession, type ManualWorkout } from '../db';
import { hhmmOf } from '../logging/day';
import { defaultWhen, whenIso, whenProblem, type When } from '../logging/when';
import { navigate } from '../router';
import { useToast } from '../ui/Toast';
import { ChevronRight } from '../ui/icons';
import { isoDate, isoWithOffset } from '../util/time';
import { useWorkouts } from '../training/useWorkouts';
import { useMaxHr, zone2Between } from '../training/zones';
import { gymDaySources, manualZone2 } from '../training/entries';
import { programWeek, weekNumber, type PlanRow, type TestMeasure, type TestSpec } from '../workouts/program';
import { useLifting } from '../workouts/store';
import {
  anyDayTests,
  consistencyProgress,
  goalsMet,
  gymDaysByWeek,
  MEASURE_HINT,
  nextTest,
  parseTestValue,
  programTests,
  resultFor,
  scheduleText,
  shortDate,
  STATUS_TEXT,
  testStatus,
  testTarget,
  testValueInput,
  testValueText,
  type ConsistencyGoal,
  type ProgramTest,
  type TestStatus,
} from '../workouts/tests';
import { consistencyOf, deleteTestResult, restoreTestResult, saveConsistency, saveTestResult, undoTestSave, useTestResults } from '../workouts/testStore';
import { BackBar } from './BackBar';
import { WhenField } from './WhenField';

const ROLE_WORD = { baseline: 'Baseline', retest: 'Retest' } as const;

/** The result box for a measure: Yes/No chips, or a text box (inches get a ± button: the decimal keypad has no minus). */
function ValueInput({ measure, value, onChange, autoFocus }: { measure: TestMeasure; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  if (measure === 'yesno')
    return (
      <div className="chips" role="radiogroup">
        {['Yes', 'No'].map((w) => (
          <button key={w} className={`chip${value === w ? ' on' : ''}`} role="radio" aria-checked={value === w} onClick={() => onChange(value === w ? '' : w)}>
            {w}
          </button>
        ))}
      </div>
    );
  return (
    <div className="test-input">
      {measure === 'in' && (
        <button className="button small secondary test-sign" aria-label="Plus or minus" onClick={() => onChange(value.startsWith('-') ? value.slice(1) : `-${value}`)}>
          ±
        </button>
      )}
      <input
        className="text"
        inputMode={measure === 'time' ? 'text' : 'decimal'}
        placeholder={MEASURE_HINT[measure]}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const statusClass = (s: TestStatus) => `tag test-status ${s === 'met' ? 'met' : s === 'set' ? 'set' : 'quiet'}`;

/** "Target 247.5–258.8 lb (+10–15%)", or why there is none yet. */
function targetLine(spec: TestSpec, baseline: TestResult | null): string {
  const t = testTarget(spec, baseline?.value ?? null);
  if (!t) return 'Target after the baseline';
  return `Target ${t.text}`;
}

/**
 * One test to do: name, when, note, the target (retests), and the result box. Saving replaces an
 * earlier result for the same test and role; Undo puts it back.
 */
export function TestCard({
  program,
  row,
  results,
  at,
  sessionId = null,
  readOnly = false,
  label = 'Test first',
}: {
  program: Program;
  row: PlanRow;
  results: TestResult[];
  /** When a new result is dated (ISO); default now. */
  at?: () => string;
  sessionId?: number | null;
  readOnly?: boolean;
  label?: string;
}) {
  const toast = useToast();
  const spec = row.test!;
  const mine = resultFor(results, spec.key, spec.role);
  const baseline = resultFor(results, spec.key, 'baseline');
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const open = !readOnly && (editing || !mine);
  const save = async () => {
    const v = parseTestValue(spec.measure, text);
    if ('error' in v) return setError(v.error);
    const { id, before } = await saveTestResult(db, {
      programId: program.id!,
      testKey: spec.key,
      role: spec.role,
      name: row.name,
      measure: spec.measure,
      value: v.value,
      at: mine ? mine.at : (at?.() ?? isoWithOffset()),
      sessionId,
    });
    setEditing(false);
    setError(null);
    toast(`${ROLE_WORD[spec.role]} saved · ${row.name}`, () => undoTestSave(db, id, before));
  };
  return (
    <section className="card test-card">
      <p className="label">
        {label} · {ROLE_WORD[spec.role].toLowerCase()}
      </p>
      <div className="lift-head">
        <strong className="lift-test-name">{row.name}</strong>
      </div>
      {row.notes && <p className="small-text muted">{row.notes}</p>}
      {spec.role === 'retest' && (
        <p className="small-text">
          {baseline ? `Baseline ${testValueText(spec.measure, baseline.value)} · ` : ''}
          {targetLine(spec, baseline)}
        </p>
      )}
      {mine && !open && (
        <p className="list-row">
          <span className="row-text good-text">
            ✓ {testValueText(spec.measure, mine.value)} <span className="muted">· {shortDate(mine.date)}</span>
          </span>
          {!readOnly && (
            <button className="text-link" onClick={() => (setText(testValueInput(spec.measure, mine.value)), setEditing(true))}>
              Edit
            </button>
          )}
        </p>
      )}
      {open && (
        <>
          <ValueInput measure={spec.measure} value={text} onChange={(v) => (setText(v), setError(null))} />
          {error && <p className="error small-text">{error}</p>}
          <div className="button-row">
            <button className="button small primary" disabled={!text.trim()} onClick={save}>
              Save result
            </button>
            {editing && (
              <button className="button small secondary" onClick={() => (setEditing(false), setError(null))}>
                Cancel
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** "Test first" cards for a day (the preview of the current week, or a workout). */
export function DayTests({ program, rows, at, sessionId, readOnly, note }: { program: Program; rows: PlanRow[]; at?: () => string; sessionId?: number | null; readOnly?: boolean; note?: string }) {
  const results = useTestResults(db, program.id);
  if (!rows.length || !results) return null;
  return (
    <>
      {rows.map((r) => (
        <TestCard key={r.line} program={program} row={r} results={results} at={at} sessionId={sessionId} readOnly={readOnly} />
      ))}
      {note && <p className="small-text muted">{note}</p>}
    </>
  );
}

/** Dating a result entered in a workout: now when the workout is today's, else the workout's start. */
export const sessionResultAt = (s: WorkoutSession) => () => (s.date === isoDate(new Date()) ? isoWithOffset() : s.startedAt);

/** Training tab: this program week's "any day" tests, each with Enter result. */
export function ThisWeeksTests() {
  const data = useLifting(db);
  const p = data?.program ?? null;
  const results = useTestResults(db, p?.id);
  if (!p || !results) return null;
  const today = isoDate(new Date());
  const rows = anyDayTests(p.rows, p.startDate, today);
  if (!rows.length) return null;
  return (
    <>
      <h2>This week's tests</h2>
      {rows.map((r) => (
        <TestCard key={r.line} program={p} row={r} results={results} label={`Week ${weekNumber(p.startDate, today)} · any day`} />
      ))}
    </>
  );
}

/** Training tab: "Goals: N of M met · next test: Heavy 5 squat, Mon Jan 11" → the goals page. */
export function GoalsCard() {
  const data = useLifting(db);
  const p = data?.program ?? null;
  const results = useTestResults(db, p?.id);
  if (!p || !results || !data) return null;
  const today = isoDate(new Date());
  const tests = programTests(p.rows);
  const { met, total } = goalsMet(tests, results);
  const next = nextTest(p.rows, p.startDate, today, results);
  const goal = consistencyOf(p);
  const pw = programWeek(p.rows, p.startDate, today);
  const thisWeek = pw.beforeStart ? null : gymDaysByWeek(gymDaySources(data.sessions, data.manual), p.startDate, pw.week, today)[pw.week - 1];
  return (
    <section className="card small">
      <button className="list-row" onClick={() => navigate({ name: 'trainingGoals' })}>
        <span className="row-text">
          <strong className="clamp-2">
            Goals{total > 0 ? `: ${met} of ${total} met` : ''}
            {next ? ` · next test: ${next.row.name}, ${next.text}` : ''}
          </strong>
          <span className="small-text muted block">
            {thisWeek ? `This week: ${thisWeek.gymDays} of ${goal.daysPerWeek} gym days` : `Program starts ${shortDate(p.startDate)}`}
          </span>
        </span>
        <span className="chevron">
          <ChevronRight />
        </span>
      </button>
    </section>
  );
}

// ---- the goals page

export function TrainingGoalsScreen() {
  const data = useLifting(db);
  const p = data?.program ?? null;
  const results = useTestResults(db, p?.id);
  if (!data || (p && !results)) return <main><BackBar title="Training goals" /></main>;
  if (!p)
    return (
      <main>
        <BackBar title="Training goals" />
        <p className="muted">No active program. Goals come from the program's tests.</p>
        <button className="button secondary" onClick={() => navigate({ name: 'programImport' })}>
          Import program
        </button>
      </main>
    );
  const tests = programTests(p.rows);
  return (
    <main>
      <BackBar title="Training goals" />
      <p className="small-text muted">
        {p.name} · week 1 starts {shortDate(p.startDate)}
      </p>
      <h2>Tests</h2>
      {tests.length === 0 && <p className="muted small-text">This program has no test rows (kind test in the import).</p>}
      {tests.map((t) => (
        <TestGoal key={t.key} program={p} test={t} results={results!} />
      ))}
      <Consistency program={p} sessions={data.sessions} manual={data.manual} />
      <h2>Weight</h2>
      <section className="card small">
        <button className="list-row" onClick={() => navigate({ name: 'weight' })}>
          <span className="row-text">Weight goal: trend, rate and progress</span>
          <span className="chevron">
            <ChevronRight />
          </span>
        </button>
      </section>
    </main>
  );
}

function TestGoal({ program, test, results }: { program: Program; test: ProgramTest; results: TestResult[] }) {
  const base = resultFor(results, test.key, 'baseline');
  const re = resultFor(results, test.key, 'retest');
  const status = testStatus(test.spec, base?.value ?? null, re?.value ?? null);
  const target = test.spec.goalType === 'yes' ? 'Target Yes at the retest' : targetLine(test.spec, base);
  return (
    <section className="card">
      <div className="list-row">
        <strong className="row-text">{test.name}</strong>
        <span className={statusClass(status)}>{STATUS_TEXT[status]}</span>
      </div>
      {test.notes && <p className="small-text muted">{test.notes}</p>}
      <ResultRow program={program} test={test} role="baseline" result={base} />
      <p className="small-text test-target">{target}</p>
      <ResultRow program={program} test={test} role="retest" result={re} />
    </section>
  );
}

/** "Baseline · 225 lb · Mon Jan 11 · Edit", or when it's scheduled and Enter. Edit opens the value and the When picker (D70). */
function ResultRow({ program, test, role, result }: { program: Program; test: ProgramTest; role: 'baseline' | 'retest'; result: TestResult | null }) {
  const toast = useToast();
  const row = role === 'baseline' ? test.baseline : test.retest;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [when, setWhen] = useState<When>(() => defaultWhen(null));
  const [error, setError] = useState<string | null>(null);
  const start = () => {
    setText(result ? testValueInput(test.spec.measure, result.value) : '');
    const d = defaultWhen(null);
    setWhen(result ? { date: result.date, time: hhmmOf(result.at) } : { date: d.date, time: d.time });
    setError(null);
    setOpen(true);
  };
  const problem = whenProblem(when);
  const save = async () => {
    const v = parseTestValue(test.spec.measure, text);
    if ('error' in v) return setError(v.error);
    if (problem) return setError(problem);
    const { id, before } = await saveTestResult(db, { programId: program.id!, testKey: test.key, role, name: test.name, measure: test.spec.measure, value: v.value, at: whenIso(when) });
    setOpen(false);
    toast(`${ROLE_WORD[role]} saved · ${test.name}`, () => undoTestSave(db, id, before));
  };
  return (
    <div className="test-result">
      <div className="list-row">
        <span className="row-text">
          <span className="label">{ROLE_WORD[role]}</span>{' '}
          {result ? (
            <>
              <strong className="num">{testValueText(test.spec.measure, result.value)}</strong> <span className="muted small-text">· {shortDate(result.date)}</span>
            </>
          ) : (
            <span className="muted small-text">{row ? scheduleText(row, program.startDate) : 'not in the plan'}</span>
          )}
        </span>
        {!open && (
          <button className="text-link" onClick={start}>
            {result ? 'Edit' : 'Enter'}
          </button>
        )}
      </div>
      {open && (
        <div className="test-edit">
          <ValueInput measure={test.spec.measure} value={text} onChange={(v) => (setText(v), setError(null))} autoFocus={test.spec.measure !== 'yesno'} />
          <WhenField value={when} onChange={(w) => (setWhen(w), setError(null))} />
          {error && <p className="error small-text">{error}</p>}
          <div className="button-row">
            <button className="button small primary" disabled={!text.trim()} onClick={save}>
              Save
            </button>
            <button className="button small secondary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            {result && (
              <button
                className="button small danger-text"
                onClick={async () => {
                  const gone = await deleteTestResult(db, result.id!);
                  setOpen(false);
                  toast(`${ROLE_WORD[role]} removed · ${test.name}`, gone ? () => restoreTestResult(db, gone) : undefined);
                }}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Consistency({ program, sessions, manual }: { program: Program; sessions: WorkoutSession[]; manual: ManualWorkout[] }) {
  const today = isoDate(new Date());
  const goal = consistencyOf(program);
  const pw = programWeek(program.rows, program.startDate, today);
  const weeks = useMemo(() => gymDaysByWeek(gymDaySources(sessions, manual), program.startDate, pw.lastWeek, today), [sessions, manual, program.startDate, pw.lastWeek, today]);
  const prog = consistencyProgress(weeks, goal, today);
  const workouts = useWorkouts(db, 0);
  const manualZ2 = useMemo(() => manualZone2(manual), [manual]);
  const maxHr = useMaxHr(db);
  const [editing, setEditing] = useState(false);
  const zone = (from: string, to: string) => (workouts && maxHr ? zone2Between(workouts, from, to, maxHr, manualZ2) : null);
  const handMin = maxHr && workouts ? weeks.filter((w) => !w.future).reduce((t, w) => t + (zone(w.from, w.to)?.manualMin ?? 0), 0) : 0;
  const z2met = maxHr && workouts ? weeks.filter((w) => !w.future && (zone(w.from, w.to)?.minutes ?? 0) >= goal.zone2Min).length : null;
  return (
    <>
      <h2>Consistency</h2>
      <section className="card">
        <p>
          <strong>Gym days:</strong> {goal.daysPerWeek}+ days in at least {goal.weeksNeeded} of {pw.lastWeek} weeks
        </p>
        <p className="small-text">
          {pw.beforeStart
            ? `Starts ${shortDate(program.startDate)}. Workouts before then stay in your history but don't count here.`
            : `${prog.met} of ${prog.sofar} week${prog.sofar === 1 ? '' : 's'} so far reached ${goal.daysPerWeek}+${prog.done ? (prog.met >= goal.weeksNeeded ? ' · goal met' : ' · not met') : prog.reachable ? '' : ` · ${goal.weeksNeeded} weeks can't be reached now`}`}
        </p>
        <p>
          <strong>Zone 2:</strong> {goal.zone2Min} min a week
        </p>
        {maxHr === null ? (
          <p className="small-text muted">
            Set your max heart rate in{' '}
            <button className="text-link" onClick={() => navigate({ name: 'settings' })}>
              Settings
            </button>{' '}
            to count Zone 2 minutes.
          </p>
        ) : (
          z2met != null &&
          !pw.beforeStart && (
            <p className="small-text">
              {z2met} of {prog.sofar} week{prog.sofar === 1 ? '' : 's'} so far reached {goal.zone2Min} min
              {handMin > 0 && <span className="muted"> · includes {handMin} min entered by hand</span>}
            </p>
          )
        )}
        {editing ? (
          <ConsistencyForm program={program} goal={goal} onDone={() => setEditing(false)} />
        ) : (
          <button className="text-link" onClick={() => setEditing(true)}>
            Edit goals
          </button>
        )}
      </section>
      <section className="card">
        <p className="label">Per week: gym days · Zone 2 minutes</p>
        {weeks.map((w) => {
          const z = w.future ? null : zone(w.from, w.to);
          const gymOk = w.gymDays >= goal.daysPerWeek;
          const zOk = z?.minutes != null && z.minutes >= goal.zone2Min;
          return (
            <div className={`list-row week-row${w.future ? ' faint' : ''}`} key={w.week}>
              <span className="row-text">
                Week {w.week}
                {w.current && ' · this week'} <span className="muted small-text">{shortDate(w.from)}</span>
              </span>
              <span className="row-nums num">
                {w.future ? '—' : <span className={gymOk ? 'met-text' : undefined}>{w.gymDays}</span>} ·{' '}
                {w.future || !maxHr ? '—' : <span className={zOk ? 'met-text' : undefined}>{z?.minutes == null ? '0' : z.minutes} min</span>}
              </span>
            </div>
          );
        })}
        <p className="small-text muted">
          Gym days = days with a finished Phred workout or a manual workout marked “Counts as a gym day” (each date once). Zone 2 counts COROS cardio workouts with their FIT heart rate
          loaded (strength left out) plus Zone 2 minutes entered on manual workouts, as on the Zone 2 card.
          Program weeks start on {shortDate(program.startDate).slice(0, 3)}.
        </p>
      </section>
    </>
  );
}

function ConsistencyForm({ program, goal, onDone }: { program: Program; goal: ConsistencyGoal; onDone: () => void }) {
  const toast = useToast();
  const [days, setDays] = useState(String(goal.daysPerWeek));
  const [weeksNeeded, setWeeksNeeded] = useState(String(goal.weeksNeeded));
  const [z2, setZ2] = useState(String(goal.zone2Min));
  const whole = (s: string, max: number) => (/^\d+$/.test(s.trim()) && Number(s) >= 1 && Number(s) <= max ? Number(s) : null);
  const next = { daysPerWeek: whole(days, 7), weeksNeeded: whole(weeksNeeded, 520), zone2Min: whole(z2, 10080) };
  const ok = next.daysPerWeek != null && next.weeksNeeded != null && next.zone2Min != null;
  return (
    <div className="test-edit">
      <div className="field-row">
        <label className="field">
          <span className="label">Gym days a week</span>
          <input className="text" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Weeks needed</span>
          <input className="text" inputMode="numeric" value={weeksNeeded} onChange={(e) => setWeeksNeeded(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span className="label">Zone 2 minutes a week</span>
        <input className="text" inputMode="numeric" value={z2} onChange={(e) => setZ2(e.target.value)} />
      </label>
      {!ok && <p className="error small-text">Use whole numbers (gym days 1–7).</p>}
      <div className="button-row">
        <button
          className="button small primary"
          disabled={!ok}
          onClick={async () => {
            const before = program.consistency;
            await saveConsistency(db, program.id!, next as ConsistencyGoal);
            onDone();
            toast('Goals saved', () => saveConsistency(db, program.id!, before ?? consistencyOf(null)));
          }}
        >
          Save
        </button>
        <button className="button small secondary" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

