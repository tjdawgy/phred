// "+ Add" buttons and their bottom sheets: type the amount, adjust the time, Add.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { db } from '../db';
import {
  addCaffeine,
  addWater,
  caffeineFromForm,
  deleteCaffeine,
  deleteWater,
  displayName,
  prefillFor,
  recentAmounts,
  recentDrinks,
  suggestDrinks,
  waterFromForm,
  type CaffeineForm,
} from '../logging/store';
import { fmt } from '../logging/summary';
import type { LogsData } from '../logging/useLogs';
import { useToast } from '../ui/Toast';
import { nowHHMM } from './logParts';

/**
 * Opens a sheet and focuses its first field in the same tap, so iOS shows the
 * keyboard right away.
 */
export function useSheet() {
  const [open, setOpen] = useState(false);
  const focusRef = useRef<HTMLInputElement>(null);
  const show = () => {
    flushSync(() => setOpen(true));
    focusRef.current?.focus();
  };
  return { open, show, close: () => setOpen(false), focusRef };
}

/** Bottom sheet that stays above the iPhone keyboard. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const [lift, setLift] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setLift(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} style={{ bottom: lift }} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="sheet-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function AddWaterButton({ data, className = 'button primary add-button' }: { data: LogsData; className?: string }) {
  const sheet = useSheet();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [time, setTime] = useState(nowHHMM());
  const chips = recentAmounts(data.recentWater);
  const value = waterFromForm({ amount, time }, data.today);

  const open = () => {
    setAmount('');
    setTime(nowHHMM());
    sheet.show();
  };
  const submit = async () => {
    if (!value) return;
    sheet.close();
    const id = await addWater(db, value.oz, value.time);
    toast(`Added ${fmt(value.oz)} oz water`, () => deleteWater(db, id));
  };

  return (
    <>
      <button className={className} onClick={open}>
        + Add
      </button>
      {sheet.open && (
        <Sheet title="Add water" onClose={sheet.close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label className="amount-field">
              <input
                ref={sheet.focusRef}
                className="amount-input"
                inputMode="decimal"
                enterKeyHint="done"
                autoFocus
                placeholder="0"
                style={{ width: `${Math.max(1, amount.length) + 0.3}ch` }} // "oz" sits right after the number
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-label="Amount in ounces"
              />
              <span className="amount-unit">oz</span>
            </label>
            {chips.length > 0 && (
              <div className="chips" aria-label="Recent amounts">
                <span className="label">Recent</span>
                {chips.map((oz) => (
                  <button
                    type="button"
                    key={oz}
                    className="chip"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setAmount(String(oz));
                      sheet.focusRef.current?.focus(); // keep the keypad up; Return adds
                    }}
                  >
                    {fmt(oz)} oz
                  </button>
                ))}
              </div>
            )}
            <label className="field inline-field">
              <span className="label">Time</span>
              <input className="text" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            <button type="submit" className="button primary" disabled={!value}>
              Add
            </button>
          </form>
        </Sheet>
      )}
    </>
  );
}

const emptyCaffeine = (): CaffeineForm => ({ name: '', mg: '', oz: '', countsAsWater: false, time: nowHHMM() });

export function AddCaffeineButton({ data, className = 'button primary add-button' }: { data: LogsData; className?: string }) {
  const sheet = useSheet();
  const toast = useToast();
  const [f, setF] = useState<CaffeineForm>(emptyCaffeine);
  const [nameFocused, setNameFocused] = useState(false);
  const mgRef = useRef<HTMLInputElement>(null);
  const value = caffeineFromForm(f, data.today);
  const chips = recentDrinks(data.drinks);
  const suggestions = nameFocused ? suggestDrinks(f.name, data.drinks) : [];

  const open = () => {
    setF(emptyCaffeine());
    sheet.show();
  };
  /** Typing or picking a known drink name prefills its last values. */
  const setName = (name: string) => {
    const known = prefillFor(name, data.drinks);
    setF((prev) => (known ? { ...prev, name, mg: known.mg, oz: known.oz, countsAsWater: known.countsAsWater } : { ...prev, name }));
  };
  const pick = (name: string) => {
    const known = prefillFor(name, data.drinks);
    if (known) setF((prev) => ({ ...prev, ...known }));
    setNameFocused(false);
    mgRef.current?.focus(); // mg is prefilled but still editable
  };
  const submit = async () => {
    if (!value) return;
    sheet.close();
    const id = await addCaffeine(db, value);
    toast(`Added ${displayName(value)} (${fmt(value.mg)} mg)`, () => deleteCaffeine(db, id));
  };

  return (
    <>
      <button className={className} onClick={open}>
        + Add
      </button>
      {sheet.open && (
        <Sheet title="Add caffeine" onClose={sheet.close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label className="field">
              <span className="label">Drink (optional)</span>
              <input
                ref={sheet.focusRef}
                className="text"
                autoFocus
                autoComplete="off"
                autoCorrect="off"
                enterKeyHint="next"
                placeholder="e.g. Cold brew"
                value={f.name}
                onFocus={() => setNameFocused(true)}
                onBlur={() => setTimeout(() => setNameFocused(false), 150)}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {suggestions.length > 0 && (
              <ul className="suggestions">
                {suggestions.map((d) => (
                  <li key={d.id}>
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(d.name)}>
                      {d.name} <span className="muted">· {fmt(d.mg)} mg</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {chips.length > 0 && (
              <div className="chips" aria-label="Recent drinks">
                <span className="label">Recent</span>
                {chips.map((d) => (
                  <button type="button" key={d.id} className="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(d.name)}>
                    {d.name}
                  </button>
                ))}
              </div>
            )}
            <div className="field-row">
              <label className="field">
                <span className="label">mg caffeine</span>
                <input
                  ref={mgRef}
                  className="text big-input"
                  inputMode="decimal"
                  enterKeyHint="done"
                  placeholder="0"
                  value={f.mg}
                  onChange={(e) => setF({ ...f, mg: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="label">fl oz (optional)</span>
                <input className="text big-input" inputMode="decimal" value={f.oz} onChange={(e) => setF({ ...f, oz: e.target.value })} />
              </label>
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                checked={f.countsAsWater && f.oz.trim() !== ''}
                disabled={f.oz.trim() === ''}
                onChange={(e) => setF({ ...f, countsAsWater: e.target.checked })}
              />
              <span>Also counts as water{f.oz.trim() === '' ? ' (enter fl oz)' : ''}</span>
            </label>
            <label className="field inline-field">
              <span className="label">Time</span>
              <input className="text" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
            </label>
            <button type="submit" className="button primary" disabled={!value}>
              Add
            </button>
          </form>
        </Sheet>
      )}
    </>
  );
}
