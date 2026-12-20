// The "Date · Time" row on every add/edit sheet (D70): compact until tapped,
// then "Today" / "Yesterday" chips, a date picker (no future days) and the time.
import { useState } from 'react';
import { addDays } from '../weight/weight';
import { dayText, whenProblem, whenText, type When } from '../logging/when';
import { isoDate } from '../util/time';

const nowHHMM = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function WhenField({ value, onChange, lateNight = false }: { value: When; onChange: (w: When) => void; lateNight?: boolean }) {
  const [open, setOpen] = useState(false);
  const today = isoDate(new Date());
  const problem = whenProblem(value);
  /** Picking today with a time later than now: the time becomes now. */
  const pickDate = (date: string) => {
    if (!date) return;
    const d = date > today ? today : date;
    onChange({ date: d, time: d === today && value.time > nowHHMM() ? nowHHMM() : value.time });
  };

  if (!open)
    return (
      <div className="when-field">
        <button type="button" className="when-row" onClick={() => setOpen(true)} aria-label={`When: ${whenText(value, today)}. Change`}>
          <span className="label">When</span>
          <span className="when-value">{whenText(value, today)}</span>
          <span className="text-link">Change</span>
        </button>
        {lateNight && value.date === addDays(today, -1) && (
          <p className="muted small-text when-note">
            Logging for yesterday ·{' '}
            <button type="button" className="text-link inline" onClick={() => setOpen(true)}>
              change
            </button>
          </p>
        )}
        {problem && <p className="error small-text">{problem}</p>}
      </div>
    );

  return (
    <div className="when-field open">
      <div className="chips when-chips" role="radiogroup" aria-label="Day">
        {[today, addDays(today, -1)].map((d) => (
          <button type="button" key={d} role="radio" aria-checked={value.date === d} className={`chip${value.date === d ? ' on' : ''}`} onClick={() => pickDate(d)}>
            {dayText(d, today)}
          </button>
        ))}
      </div>
      <div className="field-row">
        <label className="field">
          <span className="label">Date</span>
          <input className="text" type="date" value={value.date} max={today} onChange={(e) => pickDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Time</span>
          <input className="text" type="time" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
        </label>
      </div>
      {problem && <p className="error small-text">{problem}</p>}
    </div>
  );
}
