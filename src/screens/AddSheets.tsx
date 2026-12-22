// "+ Add" buttons and their bottom sheets: type the amount, adjust the time, Add.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { db, type Drink, type Food } from '../db';
import { amountText, foodLabel, MEAL_LABEL, mealForTime } from '../food/food';
import { linkedServings, linkProblem } from '../logging/drinkLink';
import {
  addCaffeine,
  addWater,
  caffeineFromForm,
  deleteCaffeine,
  deleteWater,
  displayName,
  drinkKey,
  prefillFor,
  recentAmounts,
  recentDrinks,
  suggestDrinks,
  waterFromForm,
  type CaffeineForm,
} from '../logging/store';
import { fmt } from '../logging/summary';
import type { LogsData } from '../logging/useLogs';
import { defaultWhen, onDay, whenProblem, type When } from '../logging/when';
import { useToast } from '../ui/Toast';
import { fitSheet, keyboardGone, scrollToShow, type Visible } from '../ui/sheetFit';
import { DrinkBarcodeFlow } from './DrinkBarcode';
import { keyboardField, SheetTopContext, WhenField } from './WhenField';

/** The date + time a sheet starts with (D70): the day shown, now; late at night yesterday 23:59. */
export function useWhen(day?: string) {
  const start = defaultWhen(day);
  const [when, setWhen] = useState<When>({ date: start.date, time: start.time });
  const [lateNight, setLateNight] = useState(start.lateNight);
  const reset = () => {
    const d = defaultWhen(day);
    setWhen({ date: d.date, time: d.time });
    setLateNight(d.lateNight);
  };
  return { when, setWhen, lateNight, reset, ok: whenProblem(when) == null };
}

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

/** The part of the screen the keyboard leaves free, in the page's fixed coordinates. */
function readVisible(backdrop: HTMLElement | null): Visible | null {
  const vv = window.visualViewport;
  if (!vv) return null;
  return {
    screenHeight: window.innerHeight,
    top: vv.offsetTop,
    height: vv.height,
    safeTop: backdrop ? parseFloat(getComputedStyle(backdrop).paddingTop) || 0 : 0, // = env(safe-area-inset-top)
  };
}

/** Longest wait for the iPhone keyboard to slide away (it takes about 0.3 s). */
const KEYBOARD_WAIT_MS = 700;

/**
 * Puts the iPhone keyboard away, then calls `open` once it's gone, so a `still` sheet doesn't
 * appear while the screen is still moving. No keyboard: right away.
 */
export function afterKeyboard(open: () => void) {
  const vv = window.visualViewport;
  const active = document.activeElement;
  const gone = () => !vv || keyboardGone({ screenHeight: window.innerHeight, top: vv.offsetTop, height: vv.height });
  const wait = keyboardField(active) && !gone();
  if (active instanceof HTMLElement) active.blur();
  if (!wait || !vv) return open();
  const finish = () => {
    vv.removeEventListener('resize', check);
    vv.removeEventListener('scroll', check);
    clearTimeout(timer);
    open();
  };
  const check = () => {
    if (gone()) finish();
  };
  const timer = setTimeout(finish, KEYBOARD_WAIT_MS);
  vv.addEventListener('resize', check);
  vv.addEventListener('scroll', check);
}

/**
 * Bottom sheet that always fits the area above the iPhone keyboard (sheetFit.ts): it scrolls
 * inside, and the field being typed in stays in view.
 * `still`: for a sheet with its own keypad and no text fields (D86). It ignores the keyboard and
 * visualViewport, is placed by CSS alone and can't be dragged; its content must have a fixed height.
 */
export function Sheet({ title, onClose, still = false, children }: { title: string; onClose: () => void; still?: boolean; children: ReactNode }) {
  const [visible, setVisible] = useState<Visible | null>(null);
  /** Distance from the top of the visible area, once the When row holds it. */
  const [heldTop, setHeldTop] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    if (!vv || still) return;
    const update = () => {
      const next = readVisible(backdrop.current)!;
      setVisible((v) => (v && v.screenHeight === next.screenHeight && v.top === next.top && v.height === next.height && v.safeTop === next.safeTop ? v : next));
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [still]);
  const holdTop = useCallback(() => {
    const el = ref.current;
    if (el && heldTop == null) setHeldTop(Math.round(el.getBoundingClientRect().top - (window.visualViewport?.offsetTop ?? 0)));
  }, [heldTop]);
  const el = useCallback(() => ref.current, []);
  /** Scrolls the sheet (never the page) so the field being typed in, with its label, is in view. */
  const showField = useCallback(() => {
    const sc = ref.current;
    const active = document.activeElement;
    if (!sc || !keyboardField(active) || !sc.contains(active)) return;
    const v = sc.getBoundingClientRect();
    const f = (active.closest('label') ?? active).getBoundingClientRect();
    const d = scrollToShow(v.top, v.bottom, f.top, f.bottom);
    if (d !== 0) sc.scrollTop += d;
  }, []);
  useEffect(showField, [visible, showField]);
  const style = visible ? fitSheet(visible, heldTop) : undefined;
  return (
    <div className={`sheet-backdrop${still ? ' still' : ''}`} ref={backdrop} onClick={onClose}>
      <div
        className={`sheet${still ? ' still' : ''}`}
        ref={ref}
        role="dialog"
        aria-label={title}
        style={style}
        onClick={(e) => e.stopPropagation()}
        onFocus={() => requestAnimationFrame(showField)}
        onInput={() => requestAnimationFrame(showField)}
      >
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="sheet-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <SheetTopContext.Provider value={{ holdTop, el }}>{children}</SheetTopContext.Provider>
      </div>
    </div>
  );
}

export function AddWaterButton({ data, className = 'button primary add-button' }: { data: LogsData; className?: string }) {
  const sheet = useSheet();
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const w = useWhen(data.day);
  const chips = recentAmounts(data.recentWater);
  const parsed = waterFromForm({ amount, time: w.when.time }, w.when.date);
  const value = w.ok ? parsed : null;

  const open = () => {
    setAmount('');
    w.reset();
    sheet.show();
  };
  const submit = async () => {
    if (!value) return;
    sheet.close();
    const id = await addWater(db, value.oz, value.time);
    toast(`Added ${fmt(value.oz)} oz water${onDay(w.when.date)}`, () => deleteWater(db, id));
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
            <WhenField value={w.when} onChange={w.setWhen} lateNight={w.lateNight} />
            <button type="submit" className="button primary" disabled={!value}>
              Add
            </button>
          </form>
        </Sheet>
      )}
    </>
  );
}

const emptyCaffeine = (): CaffeineForm => ({ name: '', mg: '', oz: '', countsAsWater: false, time: '00:00' });

export function AddCaffeineButton({ data, className = 'button primary add-button' }: { data: LogsData; className?: string }) {
  const sheet = useSheet();
  const toast = useToast();
  const [f, setF] = useState<CaffeineForm>(emptyCaffeine);
  const [nameFocused, setNameFocused] = useState(false);
  const [scanning, setScanning] = useState(false);
  /** Back from a scan with a saved drink filled in: don't jump into its name. */
  const [scanned, setScanned] = useState(false);
  const mgRef = useRef<HTMLInputElement>(null);
  const w = useWhen(data.day);
  const parsed = caffeineFromForm({ ...f, time: w.when.time }, w.when.date);
  const value = w.ok ? parsed : null;
  const chips = recentDrinks(data.drinks);
  const suggestions = nameFocused ? suggestDrinks(f.name, data.drinks) : [];

  const open = () => {
    setF(emptyCaffeine());
    setScanning(false);
    setScanned(false);
    w.reset();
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
    const linked = value.drinkName ? data.drinks.find((d) => d.key === drinkKey(value.drinkName))?.foodLink : null;
    const id = await addCaffeine(db, value);
    const entry = await db.caffeineEntries.get(id);
    const withFood = entry?.foodLogId != null;
    const name = entry ? displayName(entry) : displayName(value);
    toast(`Added ${name} (${fmt(value.mg)} mg)${onDay(w.when.date)}${withFood ? ' + food entry' : linked ? '. No food entry: check its Nutrition link' : ''}`, async () => {
      await deleteCaffeine(db, id);
    });
  };
  const linkedDrink = f.name.trim() ? data.drinks.find((d) => d.key === drinkKey(f.name) && d.foodLink) : undefined;

  return (
    <>
      <button className={className} onClick={open}>
        + Add
      </button>
      {sheet.open && scanning && (
        <DrinkBarcodeFlow
          drinks={data.drinks}
          w={w}
          onClose={() => setScanning(false)}
          onDrink={(d) => {
            // Same as tapping that drink: its usual values, all editable.
            setF((prev) => ({ ...prev, name: d.name, mg: String(d.mg), oz: d.oz == null ? '' : String(d.oz), countsAsWater: d.countsAsWater }));
            setScanned(true);
            setScanning(false);
          }}
          onSaved={() => {
            setScanning(false);
            sheet.close();
          }}
        />
      )}
      {sheet.open && !scanning && (
        <Sheet title="Add caffeine" onClose={sheet.close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <button type="button" className="button secondary small" onClick={() => setScanning(true)}>
              Scan barcode
            </button>
            <label className="field">
              <span className="label">Drink (optional)</span>
              <input
                ref={sheet.focusRef}
                className="text"
                autoFocus={!scanned}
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
            <WhenField value={w.when} onChange={w.setWhen} lateNight={w.lateNight} />
            {linkedDrink && <LinkedFoodNote drink={linkedDrink} mg={parsed?.mg ?? null} time={w.when.time} />}
            <button type="submit" className="button primary" disabled={!value}>
              Add
            </button>
          </form>
        </Sheet>
      )}
    </>
  );
}

/** "Also logs 1 can of Celsius to Food (Lunch)" for a drink linked to a food (D65). */
function LinkedFoodNote({ drink, mg, time }: { drink: Drink; mg: number | null; time: string }) {
  const [food, setFood] = useState<Food | null | undefined>(undefined);
  const link = drink.foodLink!;
  useEffect(() => {
    db.foods.get(link.foodId).then((x) => setFood(x ?? null));
  }, [link.foodId]);
  if (food === undefined) return null;
  const problem = linkProblem(link, food);
  if (problem || !food) return <p className="warn small-text">{problem}</p>;
  const amount = link.amount * linkedServings(mg ?? link.mg, link);
  const meal = /^\d{2}:\d{2}$/.test(time) ? MEAL_LABEL[mealForTime(time)] : null;
  return (
    <p className="muted small-text linked-note">
      Also logs {amountText(amount, link.portionLabel)} of {foodLabel(food)} to Food{meal ? ` (${meal})` : ''}, without its caffeine.
    </p>
  );
}
