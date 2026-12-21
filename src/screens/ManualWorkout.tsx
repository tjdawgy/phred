// A workout entered by hand, without the watch (D74): type, when (D70), minutes, optional miles,
// effort 1–10, notes, Zone 2 minutes (estimate) and "Counts as a gym day". Edit, delete with Undo.
import { useEffect, useState } from 'react';
import { db, type ManualWorkout } from '../db';
import { dayOf, hhmmOf } from '../logging/day';
import { defaultWhen, onDay, whenIso, whenProblem, type When } from '../logging/when';
import { goBack } from '../router';
import { useToast } from '../ui/Toast';
import { MANUAL_TYPES, checkManual, customTypes, defaultGymDay, tidyType } from '../workouts/manual';
import { addManual, deleteManual, restoreManual, updateManual } from '../workouts/manualStore';
import { BackBar } from './BackBar';
import { WhenField } from './WhenField';

export function ManualWorkoutScreen({ id }: { id: string }) {
  const [row, setRow] = useState<ManualWorkout | null | undefined>(id === 'new' ? null : undefined);
  const [types, setTypes] = useState<string[]>([]);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    db.manualWorkouts.toArray().then((all) => setTypes(customTypes(all)));
    if (id !== 'new')
      db.manualWorkouts.get(Number(id)).then((r) => {
        if (r) setRow(r);
        else setMissing(true);
      });
  }, [id]);
  if (missing)
    return (
      <main>
        <BackBar title="Workout" />
        <p className="muted">This workout isn't here any more.</p>
      </main>
    );
  if (row === undefined) return <main><BackBar title="Workout" /></main>;
  return <ManualForm row={row} custom={types} />;
}

function ManualForm({ row, custom }: { row: ManualWorkout | null; custom: string[] }) {
  const toast = useToast();
  const first = defaultWhen(undefined);
  const [type, setType] = useState(row?.type ?? '');
  const [other, setOther] = useState(row && !(MANUAL_TYPES as readonly string[]).includes(row.type) ? row.type : '');
  const [otherOpen, setOtherOpen] = useState(false);
  const [when, setWhen] = useState<When>(row ? { date: dayOf(row.start), time: hhmmOf(row.start) } : { date: first.date, time: first.time });
  const [minutes, setMinutes] = useState(row ? String(row.durationMin) : '');
  const [miles, setMiles] = useState(row?.distanceMi != null ? String(row.distanceMi) : '');
  const [effort, setEffort] = useState<number | null>(row?.effort ?? null);
  const [zone2, setZone2] = useState(row?.zone2Min != null ? String(row.zone2Min) : '');
  const [notes, setNotes] = useState(row?.notes ?? '');
  const [gymDay, setGymDay] = useState(row?.gymDay ?? false);
  const [gymTouched, setGymTouched] = useState(row != null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tried, setTried] = useState(false);

  const typed = otherOpen ? tidyType(other) : type;
  const pick = (t: string) => {
    setType(t);
    setOtherOpen(false);
    if (!gymTouched) setGymDay(defaultGymDay(t));
  };
  const checked = checkManual({ type: typed, minutes, miles, effort, zone2 });
  const whenErr = whenProblem(when);
  const error = 'error' in checked ? checked.error : whenErr;
  const chips = [...MANUAL_TYPES, ...custom.filter((c) => !(MANUAL_TYPES as readonly string[]).includes(c))];
  if (row && !chips.includes(row.type)) chips.push(row.type);

  const save = async () => {
    setTried(true);
    if (!('values' in checked) || whenErr) return;
    const input = { ...checked.values, start: whenIso(when), notes, gymDay };
    if (row) {
      const before = await updateManual(db, row.id!, input);
      goBack();
      toast(`Saved ${input.type}${onDay(when.date)}`, before ? () => restoreManual(db, before) : undefined);
    } else {
      const id = await addManual(db, input);
      goBack();
      toast(`Added ${input.type}${onDay(when.date)}`, () => deleteManual(db, id).then(() => undefined));
    }
  };

  return (
    <main>
      <BackBar title={row ? row.type : 'Add workout'} />
      <section className="card">
        <p className="label">Type</p>
        <div className="chips">
          {chips.map((t) => (
            <button key={t} className={`chip${!otherOpen && type === t ? ' on' : ''}`} onClick={() => pick(t)}>
              {t}
            </button>
          ))}
          <button
            className={`chip${otherOpen ? ' on' : ''}`}
            onClick={() => {
              setOtherOpen(true);
              if (!gymTouched) setGymDay(defaultGymDay(other));
            }}
          >
            Other
          </button>
        </div>
        {otherOpen && (
          <label className="field">
            <span className="label">What kind of workout?</span>
            <input
              className="text"
              value={other}
              autoFocus
              placeholder="e.g. Pickleball"
              onChange={(e) => {
                setOther(e.target.value);
                if (!gymTouched) setGymDay(defaultGymDay(e.target.value));
              }}
            />
          </label>
        )}
        <WhenField label="Started" value={when} onChange={setWhen} lateNight={!row && first.lateNight} />
        <div className="field-row">
          <label className="field">
            <span className="label">Minutes</span>
            <input className="text big-input" inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </label>
          <label className="field">
            <span className="label">Miles (optional)</span>
            <input className="text big-input" inputMode="decimal" value={miles} onChange={(e) => setMiles(e.target.value)} />
          </label>
        </div>
        <p className="label">Effort (optional, 1 easy – 10 all out)</p>
        <div className="chips">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button key={n} className={`chip${effort === n ? ' on' : ''}`} onClick={() => setEffort(effort === n ? null : n)}>
              {n}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="label">Zone 2 minutes (estimate, optional)</span>
          <input className="text" inputMode="decimal" value={zone2} onChange={(e) => setZone2(e.target.value)} />
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={gymDay}
            onChange={(e) => {
              setGymDay(e.target.checked);
              setGymTouched(true);
            }}
          />
          <span>Counts as a gym day</span>
        </label>
        <label className="field">
          <span className="label">Notes (optional)</span>
          <textarea className="text" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <p className="small-text muted">Entered by hand: no heart rate, so zones and training load stay blank. Zone 2 minutes you type count toward the Zone 2 card and goals.</p>
        {tried && error && <p className="error small-text">{error}</p>}
        <button className="button primary" onClick={save}>
          {row ? 'Save' : 'Add workout'}
        </button>
      </section>
      {row &&
        (confirmDelete ? (
          <div className="confirm-box">
            <p>Delete this workout?</p>
            <div className="button-row">
              <button
                className="button small primary"
                onClick={async () => {
                  const gone = await deleteManual(db, row.id!);
                  goBack();
                  toast('Workout deleted', gone ? () => restoreManual(db, gone) : undefined);
                }}
              >
                Delete
              </button>
              <button className="button small secondary" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button className="button danger-text" onClick={() => setConfirmDelete(true)}>
            Delete workout
          </button>
        ))}
    </main>
  );
}
