// "+ Add" buttons and their bottom sheets: type the amount, adjust the time, Add.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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
import { SheetTopContext, WhenField } from './WhenField';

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

/** Bottom sheet that stays above the iPhone keyboard. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const [lift, setLift] = useState(0);
  const [heldTop, setHeldTop] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setLift(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  const holdTop = useCallback(() => {
    const el = ref.current;
    if (el && heldTop == null) setHeldTop(Math.round(el.getBoundingClientRect().top));
  }, [heldTop]);
  const el = useCallback(() => ref.current, []);
  // A held top never moves: the keyboard closing or the content growing only changes the bottom part.
  const style = heldTop == null ? { bottom: lift } : { bottom: lift, top: heldTop, maxHeight: 'none' };
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" ref={ref} role="dialog" aria-label={title} style={style} onClick={(e) => e.stopPropagation()}>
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
  const mgRef = useRef<HTMLInputElement>(null);
  const w = useWhen(data.day);
  const parsed = caffeineFromForm({ ...f, time: w.when.time }, w.when.date);
  const value = w.ok ? parsed : null;
  const chips = recentDrinks(data.drinks);
  const suggestions = nameFocused ? suggestDrinks(f.name, data.drinks) : [];

  const open = () => {
    setF(emptyCaffeine());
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
