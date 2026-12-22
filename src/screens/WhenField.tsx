// The "Date · Time" row on every add/edit sheet (D70): compact until tapped,
// then "Today" / "Yesterday" chips, a date picker (no future days) and the time.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { addDays } from '../weight/weight';
import { dayText, revealBy, whenProblem, whenText, type When } from '../logging/when';
import { isoDate } from '../util/time';

/**
 * Lets the When row keep its bottom sheet's top edge where it is: from then on the sheet
 * changes height at the bottom only (keyboard closing, controls opening) and scrolls inside.
 */
export const SheetTopContext = createContext<{ holdTop: () => void; el: () => HTMLElement | null } | null>(null);

/** Inputs that bring up the iPhone keyboard (date/time pickers don't). */
export function keyboardField(el: Element | null): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && !['date', 'time', 'checkbox', 'radio', 'button', 'submit', 'range'].includes(el.type);
}

const nowHHMM = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function WhenField({ value, onChange, lateNight = false, label = 'When' }: { value: When; onChange: (w: When) => void; lateNight?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const sheet = useContext(SheetTopContext);
  const box = useRef<HTMLDivElement>(null);
  const keyboardWasUp = useRef(false);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  /**
   * Opening never moves what's above: the sheet's top is held, the keyboard is put away first
   * (it would close anyway when a date/time picker opens, dropping the sheet), and the sheet
   * only scrolls inside, and only if the controls don't fit.
   */
  const expand = () => {
    const active = document.activeElement;
    keyboardWasUp.current = keyboardField(active);
    sheet?.holdTop();
    if (keyboardField(active)) active.blur();
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(
      () => {
        const sc = sheetRef.current?.el();
        const el = box.current;
        if (!sc || !el || keyboardField(document.activeElement)) return; // already typing in another field
        const v = sc.getBoundingClientRect();
        const b = el.getBoundingClientRect();
        const d = revealBy(v.top, v.bottom, b.top, b.bottom);
        if (d > 0) sc.scrollBy({ top: d, behavior: 'smooth' });
      },
      keyboardWasUp.current ? 400 : 30, // after the keyboard has gone down
    );
    return () => clearTimeout(t);
  }, [open]); // once per opening: not again when the sheet re-renders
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
        <button type="button" className="when-row" onClick={expand} aria-label={`${label}: ${whenText(value, today)}. Change`}>
          <span className="label">{label}</span>
          <span className="when-value">{whenText(value, today)}</span>
          <span className="text-link">Change</span>
        </button>
        {lateNight && value.date === addDays(today, -1) && (
          <p className="muted small-text when-note">
            Logging for yesterday ·{' '}
            <button type="button" className="text-link inline" onClick={expand}>
              change
            </button>
          </p>
        )}
        {problem && <p className="error small-text">{problem}</p>}
      </div>
    );

  return (
    <div className="when-field open" ref={box}>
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
