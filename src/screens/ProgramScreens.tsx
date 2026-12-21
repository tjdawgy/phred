// Training program (D73): the Program page (name, start date, this week's days, retire,
// retired programs) and Import program (paste → preview with row-by-row problems → import).
import { useState } from 'react';
import { db, type Program } from '../db';
import { goBack, navigate, replacePage } from '../router';
import { isoDate } from '../util/time';
import {
  daysOfWeek,
  dayTitle,
  nextMonday,
  phaseOf,
  weekSettings,
  parseProgramCsv,
  programSummary,
  programWeek,
  PROGRAM_CSV_FULL_HEADER,
  startText,
  WEEKDAY_SHORT,
  type ParsedProgram,
} from '../workouts/program';
import { activateProgram, importProgram, retireProgram, updateProgram, useLifting } from '../workouts/store';
import { useToast } from '../ui/Toast';
import { BackBar } from './BackBar';
import { ChevronLeft, ChevronRight } from '../ui/icons';

export function ProgramScreen() {
  const data = useLifting(db);
  const toast = useToast();
  const [confirmRetire, setConfirmRetire] = useState(false);
  if (!data) return <main><BackBar title="Program" /></main>;
  const p = data.program;
  const today = isoDate(new Date());
  return (
    <main>
      <BackBar title="Program" />
      {!p && (
        <section className="card">
          <p>No active program.</p>
          <button className="button primary" onClick={() => navigate({ name: 'programImport' })}>
            Import program
          </button>
        </section>
      )}
      {p && (
        <>
          <ProgramDetails key={`${p.id}-${p.updatedAt}`} p={p} today={today} />
          <button className="button secondary" onClick={() => navigate({ name: 'programImport' })}>
            Import a new plan
          </button>
          {!confirmRetire ? (
            <button className="button danger-text" onClick={() => setConfirmRetire(true)}>
              Retire program
            </button>
          ) : (
            <div className="confirm-box">
              <p>Retire “{p.name}”? Its plan stops showing on Training. Your logged workouts stay.</p>
              <div className="button-row">
                <button
                  className="button small primary"
                  onClick={async () => {
                    await retireProgram(db, p.id!);
                    setConfirmRetire(false);
                    toast(`Retired ${p.name}`, () => activateProgram(db, p.id!));
                  }}
                >
                  Retire
                </button>
                <button className="button small secondary" onClick={() => setConfirmRetire(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {data.retired.length > 0 && (
        <>
          <h2>Retired ({data.retired.length})</h2>
          {data.retired.map((r) => (
            <section className="card small" key={r.id}>
              <div className="list-row">
                <span className="row-text">
                  <strong className="clamp-2">{r.name}</strong>
                  <span className="muted block small-text">Started {startText(r.startDate)}</span>
                </span>
                <button className="text-link" onClick={() => activateProgram(db, r.id!)}>
                  Make active
                </button>
              </div>
            </section>
          ))}
        </>
      )}
    </main>
  );
}

function ProgramDetails({ p, today }: { p: Program; today: string }) {
  const [name, setName] = useState(p.name);
  const [start, setStart] = useState(p.startDate);
  const pw = programWeek(p.rows, p.startDate, today);
  const sum = programSummary(p.rows);
  const changed = name.trim() !== p.name || start !== p.startDate;
  return (
    <section className="card">
      <label className="field">
        <span className="label">Name</span>
        <input className="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">Start date (week 1)</span>
        <input className="text" type="date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} />
      </label>
      {changed && (
        <button className="button small primary" disabled={!name.trim()} onClick={() => updateProgram(db, p.id!, { name: name.trim(), startDate: start })}>
          Save
        </button>
      )}
      <p className="small-text muted">
        {pw.beforeStart ? `Starts ${startText(p.startDate)}` : `Week ${pw.week} of ${pw.lastWeek}`}
        {!pw.beforeStart && pw.week > pw.lastWeek && ` · repeating week ${pw.lastWeek}`} · {sum.weeks} weeks · {sum.phases.length} phase
        {sum.phases.length === 1 ? '' : 's'} · {sum.exercises} exercises
      </p>
      <WeekDays p={p} current={pw.week} lastWeek={pw.lastWeek} />
    </section>
  );
}

/** ‹ Week N › and that week's days, each → its read-only preview. Starts on the current week (week 1 before the start date). */
function WeekDays({ p, current, lastWeek }: { p: Program; current: number; lastWeek: number }) {
  const [week, setWeek] = useState(Math.min(current, lastWeek));
  const days = daysOfWeek(p.rows, week);
  const phase = phaseOf(p.rows, week);
  return (
    <>
      <div className="date-control week-control">
        <button className="icon-button" aria-label="Previous week" disabled={week <= 1} onClick={() => setWeek(week - 1)}>
          <ChevronLeft />
        </button>
        <span className="date-label">
          Week {week}
          <span className="muted small-text block">
            {[phase ? dayTitle('', week, phase).replace(/^Week \d+ · /, '') : '', week === Math.min(current, lastWeek) ? (current > lastWeek ? `this week (week ${current})` : 'this week') : '', weekSettings(p.rows, week, -1).easy ? 'easy week' : '']
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <button className="icon-button" aria-label="Next week" disabled={week >= lastWeek} onClick={() => setWeek(week + 1)}>
          <ChevronRight />
        </button>
      </div>
      {days.length === 0 && <p className="muted small-text">Nothing planned this week.</p>}
      {days.map((d) => {
        const easy = weekSettings(p.rows, week, d.weekday).easy;
        return (
          <button key={d.weekday} className="list-row week-day-row" onClick={() => navigate({ name: 'dayPreview', weekday: d.weekday, week })}>
            <span className="row-text">
              <span className="muted">{WEEKDAY_SHORT[d.weekday]}</span> {d.dayName}
              {easy && <span className="tag">easy</span>}
            </span>
            <ChevronRight />
          </button>
        );
      })}
    </>
  );
}

type State = { step: 'start'; pasteBox: boolean; text: string } | { step: 'preview'; parsed: ParsedProgram; text: string } | { step: 'error'; message: string };

export function ProgramImportScreen() {
  const toast = useToast();
  const data = useLifting(db);
  const [s, setS] = useState<State>({ step: 'start', pasteBox: false, text: '' });
  const read = (text: string) => {
    const parsed = parseProgramCsv(text);
    if (parsed.error) return setS({ step: 'error', message: parsed.error });
    setS({ step: 'preview', parsed, text });
  };
  return (
    <main>
      <BackBar title="Import program" />
      {s.step === 'start' && (
        <>
          <section className="card">
            <p className="small-text">Copy the program text (CSV), then tap Paste. You'll see a preview, and any problems row by row, before anything is saved.</p>
            <button
              className="button primary"
              onClick={async () => {
                let text = '';
                try {
                  text = await navigator.clipboard.readText(); // directly in the tap (iOS)
                } catch {
                  text = '';
                }
                if (text.trim()) read(text);
                else setS({ step: 'start', pasteBox: true, text: '' });
              }}
            >
              Paste from clipboard
            </button>
            {!s.pasteBox && (
              <button className="text-link" onClick={() => setS({ ...s, pasteBox: true })}>
                Paste into a box instead
              </button>
            )}
          </section>
          {s.pasteBox && (
            <section className="card">
              <p className="muted small-text">Long-press the box and choose Paste.</p>
              <textarea className="text lab-paste" value={s.text} onChange={(e) => setS({ ...s, text: e.target.value })} placeholder={PROGRAM_CSV_FULL_HEADER.join(',')} />
              <button className="button primary" disabled={!s.text.trim()} onClick={() => read(s.text)}>
                Check
              </button>
            </section>
          )}
          <ProgramFormatHelp />
        </>
      )}
      {s.step === 'error' && (
        <section className="card">
          <p className="error">{s.message}</p>
          <button className="button secondary" onClick={() => setS({ step: 'start', pasteBox: false, text: '' })}>
            Try again
          </button>
          <ProgramFormatHelp />
        </section>
      )}
      {s.step === 'preview' && data && (
        <ProgramPreview
          parsed={s.parsed}
          current={data.program}
          onCancel={() => setS({ step: 'start', pasteBox: false, text: '' })}
          onImport={async (name, startDate, replace) => {
            await importProgram(db, { rows: s.parsed.rows, csv: s.text, name, startDate, replaceId: replace ? data.program?.id : null });
            toast(replace ? `Plan replaced · ${name}` : `Imported ${name}`);
            if (history.state?.phred) goBack();
            else replacePage({ name: 'program' });
          }}
        />
      )}
    </main>
  );
}

function ProgramPreview({
  parsed,
  current,
  onImport,
  onCancel,
}: {
  parsed: ParsedProgram;
  current: Program | null;
  onImport: (name: string, startDate: string, replace: boolean) => void;
  onCancel: () => void;
}) {
  const today = isoDate(new Date());
  const [replace, setReplace] = useState(current != null);
  const [name, setName] = useState(current?.name ?? 'My program');
  const [start, setStart] = useState(current?.startDate ?? nextMonday(today));
  const [busy, setBusy] = useState(false);
  const sum = programSummary(parsed.rows);
  const ok = parsed.bad.length === 0 && parsed.rows.length > 0;
  return (
    <>
      <section className="card restore-preview">
        <h3>
          {parsed.rows.length} row{parsed.rows.length === 1 ? '' : 's'} read · {sum.weeks} week{sum.weeks === 1 ? '' : 's'} · {sum.days} day{sum.days === 1 ? '' : 's'} ·{' '}
          {sum.exercises} exercise{sum.exercises === 1 ? '' : 's'}
          {sum.tests > 0 && ` · ${sum.tests} test${sum.tests === 1 ? '' : 's'}`}
        </h3>
        {sum.phases.length > 0 && <p className="small-text muted">Phases: {sum.phases.join(', ')}</p>}
        {parsed.bad.length > 0 && (
          <>
            <h3 className="lab-bad-title">
              {parsed.bad.length} row{parsed.bad.length === 1 ? ' has' : 's have'} problems · fix {parsed.bad.length === 1 ? 'it' : 'them'} and paste again
            </h3>
            <ul className="lab-bad">
              {parsed.bad.map((b) => (
                <li key={b.line}>
                  <div className="small-text">
                    Line {b.line}: {b.reasons.join('; ')}
                  </div>
                  {b.text && <div className="mono muted one-line">{b.text}</div>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {ok && (
        <section className="card">
          {current && (
            <div className="chips" role="radiogroup">
              <button className={`chip${replace ? ' on' : ''}`} role="radio" aria-checked={replace} onClick={() => (setReplace(true), setName(current.name), setStart(current.startDate))}>
                Replace “{current.name}” plan
              </button>
              <button className={`chip${!replace ? ' on' : ''}`} role="radio" aria-checked={!replace} onClick={() => (setReplace(false), setName('My program'), setStart(nextMonday(today)))}>
                New program
              </button>
            </div>
          )}
          <p className="small-text muted">
            {replace ? 'The plan is replaced. Logged workouts stay, linked by exercise name.' : current ? `“${current.name}” is retired. Logged workouts stay.` : 'This becomes your active program.'}
          </p>
          <label className="field">
            <span className="label">Name</span>
            <input className="text" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span className="label">Start date (week 1)</span>
            <input className="text" type="date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} />
          </label>
        </section>
      )}
      <button
        className="button primary"
        disabled={!ok || busy || !name.trim()}
        onClick={async () => {
          setBusy(true);
          try {
            await onImport(name.trim(), start, replace && current != null);
          } finally {
            setBusy(false);
          }
        }}
      >
        {ok ? (replace && current ? 'Replace plan' : 'Import program') : 'Fix the rows above first'}
      </button>
      <button className="button secondary" onClick={onCancel}>
        Cancel
      </button>
    </>
  );
}

function ProgramFormatHelp() {
  return (
    <details className="card small lab-format">
      <summary className="muted small-text">Import format</summary>
      <p className="small-text">CSV with this header line:</p>
      <p className="mono small-text">{PROGRAM_CSV_FULL_HEADER.join(',')}</p>
      <p className="muted small-text">
        kind: week, exercise, cardio or stretch. weeks: 1-4 or 8. weekday: Mon … Sun (week rows may list several, in quotes). unit: reps, steps or sec. load:
        barbell, dumbbell, dumbbells, cable, machine, kettlebell, bodyweight or band. pair: a letter (same letter = done together). step_lb: added when the
        hint fires. reps_left: like 2-3 (week rows set the default). easy (week rows): yes = half the sets. swap: “Name (reason)”.
      </p>
      <p className="muted small-text">
        Tests (kind test; the last 7 columns are optional for files without tests): phase, weeks, weekday (blank = any day that week), name, notes.
        test_key links a baseline to its retest; test_role baseline or retest; measure lb, reps, m, time (mm:ss), in or yesno; better higher or lower;
        goal_type pct or abs (improve by goal_low–goal_high percent or units), beat (any improvement) or yes (the retest is Yes).
      </p>
    </details>
  );
}
