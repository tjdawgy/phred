// Item editor (#/supplements/item/new or /item/ID): every item field, doses,
// on hand + "+ Refill", Stop, and the taper editor. Saving a schedule change
// creates a new version effective today (changeable), so past adherence keeps
// the old schedule (D42).
import { useEffect, useState, type ReactNode } from 'react';
import { db, type Dose, type SupplementItem, type SupplementKind, type SupplementSchedule } from '../db';
import { backLabel, goBack, navigate, titleOf } from '../router';
import {
  deleteImpact,
  deleteItem,
  refillItem,
  restoreDeletedItem,
  sameSchedule,
  saveItem,
  stopItem,
  SUPPLEMENTS_EVENT,
  type ItemInput,
} from '../supplements/store';
import {
  DEFAULT_REFILL_ALERT_DAYS,
  isActiveOn,
  KIND_LABEL,
  latestSchedule,
  newDoseId,
  shortDate,
  WEEKDAY_LETTER,
  WEEKDAY_SHORT,
} from '../supplements/supplements';
import { BORON_WARNING, hasBoron, ingredientsFromDrafts, ingredientsLine, toIngredientDraft, type IngredientDraft } from '../supplements/ingredients';
import { useToast } from '../ui/Toast';
import { isoDate } from '../util/time';
import { formatBarcode } from '../barcode/barcode';
import { BackBar } from './BackBar';
import { BarcodeLookup } from './BarcodeLookup';
import { IngredientsSection } from './IngredientsSection';
import { positive } from './logParts';
import { TaperStatusCard } from './Supplements';

export const TAPER_WARNING =
  'Stop and call your provider if you have black or bloody stool, vomiting, trouble swallowing, or unintended weight loss.';

interface DoseDraft {
  id: string;
  label: string;
  time: string;
  amount: string;
  weekdays: Dose['weekdays'];
  asNeeded: boolean;
}

interface TaperDraft {
  startDate: string;
  weeks: number[][];
  replacesItemId: number | null;
}

const KINDS: SupplementKind[] = ['supplement', 'med', 'rx'];
const blankDose = (): DoseDraft => ({ id: newDoseId(), label: '', time: '08:00', amount: '1', weekdays: 'daily', asNeeded: false });
const toDraft = (d: Dose): DoseDraft => ({ ...d, amount: String(d.amount) });
const maxDate = (a: string, b: string) => (a > b ? a : b);

export function SupplementEditor({ id }: { id: string }) {
  const isNew = id === 'new';
  const today = isoDate(new Date());
  const toast = useToast();
  const [loaded, setLoaded] = useState(false);
  const [item, setItem] = useState<SupplementItem | null>(null);
  const [others, setOthers] = useState<SupplementItem[]>([]);
  const [schedules, setSchedules] = useState<SupplementSchedule[]>([]);

  // Fields
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [kind, setKind] = useState<SupplementKind>('supplement');
  const [strength, setStrength] = useState('');
  const [unit, setUnit] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [onHand, setOnHand] = useState('');
  const [alertDays, setAlertDays] = useState(String(DEFAULT_REFILL_ALERT_DAYS));
  const [notes, setNotes] = useState('');
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([]);
  const [barcode, setBarcode] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [doses, setDoses] = useState<DoseDraft[]>([blankDose()]);
  const [taper, setTaper] = useState<TaperDraft | null>(null);
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [saved, setSaved] = useState<SupplementSchedule | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [items, all] = await Promise.all([db.supplementItems.toArray(), db.supplementSchedules.toArray()]);
      setOthers(items.filter((i) => String(i.id) !== id));
      setSchedules(all);
      if (!isNew) {
        const it = items.find((i) => String(i.id) === id) ?? null;
        setItem(it);
        if (it) {
          setName(it.name);
          setBrand(it.brand);
          setKind(it.kind);
          setStrength(it.strength);
          setUnit(it.unit);
          setStartDate(it.startDate);
          setOnHand(it.onHand == null ? '' : String(it.onHand));
          setAlertDays(String(it.refillAlertDays));
          setNotes(it.notes);
          setIngredients((it.ingredients ?? []).map(toIngredientDraft));
          setBarcode(it.barcode ?? null);
          const s = latestSchedule(all, it.id!);
          setSaved(s);
          setDoses(s ? s.doses.map(toDraft) : []);
          setTaper(s?.taper ? { ...s.taper, weeks: s.taper.weeks.map((w) => [...w]) } : null);
          setEffectiveFrom(maxDate(today, s?.effectiveFrom ?? today));
        }
      }
      setLoaded(true);
    })();
  }, [id, isNew, today]);

  // Keep the stop date and on-hand count current (Undo, refills, taps elsewhere).
  useEffect(() => {
    if (isNew) return;
    const reload = async () => {
      const it = await db.supplementItems.get(Number(id));
      if (it) setItem(it);
    };
    window.addEventListener(SUPPLEMENTS_EVENT, reload);
    return () => window.removeEventListener(SUPPLEMENTS_EVENT, reload);
  }, [id, isNew]);

  if (!loaded) return <main />;
  if (!isNew && !item)
    return (
      <main>
        <BackBar title="Item" />
        <p className="muted">This item doesn't exist.</p>
      </main>
    );

  // ---- build what would be saved
  const parsedDoses = doses.map((d) => ({ ...d, amount: positive(d.amount) }));
  const dosesOk = parsedDoses.every((d) => d.amount != null && (d.asNeeded || d.weekdays === 'daily' || d.weekdays.length > 0));
  const scheduleDraft = {
    doses: parsedDoses.map((d) => ({ id: d.id, label: d.label.trim(), time: d.time, amount: d.amount ?? 0, weekdays: d.weekdays, asNeeded: d.asNeeded })),
    taper: taper ? { ...taper } : null,
  };
  const scheduleChanged = isNew || !sameSchedule(saved, scheduleDraft);
  const onHandNum = onHand.trim() === '' ? null : Number(onHand.replace(',', '.'));
  const alertNum = Number(alertDays);
  const ingredientList = ingredientsFromDrafts(ingredients);
  const valid =
    name.trim() !== '' &&
    ingredientList != null &&
    /^\d{4}-\d{2}-\d{2}$/.test(startDate) &&
    dosesOk &&
    (onHandNum == null || (Number.isFinite(onHandNum) && onHandNum >= 0)) &&
    Number.isInteger(alertNum) &&
    alertNum >= 0 &&
    (!taper || /^\d{4}-\d{2}-\d{2}$/.test(taper.startDate)) &&
    /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom);

  async function onSave() {
    if (!valid) return;
    setError(null);
    const input: ItemInput = {
      name: name.trim(),
      brand: brand.trim(),
      kind,
      strength: strength.trim(),
      unit: unit.trim(),
      startDate,
      stopDate: item?.stopDate ?? null,
      onHand: onHandNum,
      refillAlertDays: alertNum,
      notes: notes.trim(),
      ingredients: ingredientList!,
      taperAsked: item?.taperAsked ?? null,
      barcode,
    };
    const from = isNew ? maxDate(startDate, today) : effectiveFrom;
    try {
      await saveItem(db, input, scheduleChanged ? { effectiveFrom: from, ...scheduleDraft } : null, item?.id);
      toast(`${input.name} saved`);
      goBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const updateDose = (i: number, patch: Partial<DoseDraft>) => setDoses((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <main className="supp-editor">
      <BackBar title={isNew ? 'Add item' : item!.name} />

      {hasBoron(ingredientList ?? ingredients) && <p className="card small boron-warning">{BORON_WARNING}</p>}

      {isNew && (
        <section className="card small">
          <p className="muted small-text">Scan the bottle's barcode to fill in the name and ingredients from NIH's label database.</p>
          <button className="button primary" onClick={() => setScanning(true)}>
            Scan barcode
          </button>
        </section>
      )}

      {item && item.stopDate != null && (
        <section className="card small">
          <p>
            Stopped {shortDate(item.stopDate)}.{' '}
            <button
              className="text-link"
              onClick={async () => {
                await stopItem(db, item.id!, null);
              }}
            >
              Resume
            </button>
          </p>
        </section>
      )}

      <section className="card">
        <Field label="Name">
          <input className="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Magnesium glycinate" />
        </Field>
        <Field label="Brand">
          <input className="text" value={brand} onChange={(e) => setBrand(e.target.value)} />
        </Field>
        <div className="segmented three">
          {KINDS.map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <div className="field-row">
          <Field label="Strength (optional)">
            <input
              className="text"
              value={strength}
              onChange={(e) => setStrength(e.target.value)}
              placeholder={ingredientList?.length ? ingredientsLine(ingredientList) : 'e.g. 200 mg'}
            />
          </Field>
          <Field label="Unit">
            <input className="text" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="cap, tab…" />
          </Field>
        </div>
        <Field label="Start date">
          <input className="text" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        {barcode && (
          <p className="barcode-line small-text">
            <span className="muted">Barcode {formatBarcode(barcode)}</span>
            <button className="text-link" onClick={() => setBarcode(null)}>
              Remove
            </button>
          </p>
        )}
        <Field label="Notes">
          <textarea className="text" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </section>

      <IngredientsSection drafts={ingredients} onChange={setIngredients} itemUnit={unit} onScanBarcode={() => setScanning(true)} />
      {scanning && (
        <BarcodeLookup
          existing={ingredients}
          unitWord={unit.trim()}
          itemId={item?.id}
          onClose={() => setScanning(false)}
          onAdd={(next, found) => {
            setIngredients(next);
            setBarcode(found.barcode.code);
            // The product fills only fields still blank.
            if (found.product) {
              if (!name.trim()) setName(found.product.name);
              if (!brand.trim()) setBrand(found.product.brand);
              if (!unit.trim()) setUnit(found.product.unitWord);
            }
            setScanning(false);
          }}
        />
      )}

      <h2>Doses</h2>
      {doses.map((d, i) => (
        <section className="card dose-edit" key={d.id}>
          <div className="field-row">
            <Field label="Label">
              <input className="text" value={d.label} onChange={(e) => updateDose(i, { label: e.target.value })} placeholder="With breakfast" />
            </Field>
            <Field label="Time">
              <input className="text" type="time" value={d.time} onChange={(e) => updateDose(i, { time: e.target.value })} />
            </Field>
          </div>
          <Field label={`Amount${unit.trim() ? ` (${unit.trim()})` : ''}`}>
            <input className="text" inputMode="decimal" value={d.amount} onChange={(e) => updateDose(i, { amount: e.target.value })} />
          </Field>
          <label className="toggle">
            <input type="checkbox" checked={d.asNeeded} onChange={(e) => updateDose(i, { asNeeded: e.target.checked })} />
            <span>As needed (never counted as missed)</span>
          </label>
          <WeekdayPicker value={d.weekdays} onChange={(w) => updateDose(i, { weekdays: w })} />
          <button className="button danger-text small" onClick={() => setDoses((ds) => ds.filter((_, j) => j !== i))}>
            Remove dose
          </button>
        </section>
      ))}
      <button className="button secondary" onClick={() => setDoses((ds) => [...ds, blankDose()])}>
        + Add dose
      </button>

      <h2>Taper</h2>
      <TaperEditor
        taper={taper}
        onChange={setTaper}
        others={others.filter((o) => isActiveOn(o, today) || o.startDate > today || o.id === taper?.replacesItemId)}
        today={today}
      />
      {item && taper && saved?.taper && <TaperStatusCard ctx={{ items: [...others, item], schedules }} item={item} today={today} />}

      {!isNew && scheduleChanged && (
        <section className="card">
          <Field label="Schedule change takes effect">
            <input className="text" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
          <p className="muted small-text">Days before this keep the old schedule.</p>
        </section>
      )}

      <h2>On hand</h2>
      <section className="card">
        <div className="field-row">
          <Field label={`Count${unit.trim() ? ` (${unit.trim()})` : ''}`}>
            <input className="text" inputMode="decimal" value={onHand} onChange={(e) => setOnHand(e.target.value)} placeholder="not counted" />
          </Field>
          <Field label="Alert at days left">
            <input className="text" inputMode="numeric" value={alertDays} onChange={(e) => setAlertDays(e.target.value)} />
          </Field>
        </div>
        <p className="muted small-text">Taken doses count down. Leave blank to not count.</p>
        {item && <RefillControl item={item} onDone={(n) => setOnHand(String(Math.max(0, onHandNum ?? 0) + n))} />}
      </section>

      {error && <p className="error">{error}</p>}
      <button className="button primary" disabled={!valid} onClick={onSave}>
        Save
      </button>
      {!valid && <p className="muted small-text">Needs a name, an amount (and at least one day) for each dose, and a nutrient and amount for each ingredient.</p>}

      {item && item.stopDate == null && <StopControl item={item} today={today} />}
      {item && <DeleteControl item={item} />}
    </main>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

/** Every day, or chosen days (0 = Sun … 6 = Sat). */
function WeekdayPicker({ value, onChange }: { value: Dose['weekdays']; onChange: (w: Dose['weekdays']) => void }) {
  const days = value === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : value;
  const toggle = (d: number) => {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort((a, b) => a - b);
    onChange(next.length === 7 ? 'daily' : next);
  };
  return (
    <div className="weekday-picker">
      <button className={`chip${value === 'daily' ? ' on' : ''}`} onClick={() => onChange('daily')}>
        Every day
      </button>
      <DayToggles days={days} onToggle={toggle} />
    </div>
  );
}

function DayToggles({ days, onToggle }: { days: number[]; onToggle: (d: number) => void }) {
  return (
    <div className="day-toggles">
      {WEEKDAY_LETTER.map((l, d) => (
        <button key={d} className={`day${days.includes(d) ? ' on' : ''}`} aria-pressed={days.includes(d)} aria-label={WEEKDAY_SHORT[d]} onClick={() => onToggle(d)}>
          {l}
        </button>
      ))}
    </div>
  );
}

function TaperEditor(props: { taper: TaperDraft | null; onChange: (t: TaperDraft | null) => void; others: SupplementItem[]; today: string }) {
  const { taper, onChange, others, today } = props;
  if (!taper)
    return (
      <section className="card">
        <p className="muted small-text">A taper is a list of weeks, each with its own days. After the last week, its days continue.</p>
        <button className="button secondary" onClick={() => onChange({ startDate: today, weeks: [[1]], replacesItemId: null })}>
          Set up a taper
        </button>
      </section>
    );
  const setWeek = (i: number, days: number[]) => onChange({ ...taper, weeks: taper.weeks.map((w, j) => (j === i ? days : w)) });
  return (
    <section className="card taper-edit">
      <p className="taper-warning">{TAPER_WARNING}</p>
      <Field label="Taper starts (week 1)">
        <input className="text" type="date" value={taper.startDate} onChange={(e) => onChange({ ...taper, startDate: e.target.value })} />
      </Field>
      <p className="muted small-text">The doses above apply only on each week's days.</p>
      <ol className="taper-weeks">
        {taper.weeks.map((w, i) => (
          <li key={i}>
            <span className="label">Wk {i + 1}</span>
            <DayToggles days={w} onToggle={(d) => setWeek(i, w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort((a, b) => a - b))} />
            <button
              className="icon-button small-x"
              aria-label={`Remove week ${i + 1}`}
              disabled={taper.weeks.length === 1}
              onClick={() => onChange({ ...taper, weeks: taper.weeks.filter((_, j) => j !== i) })}
            >
              ✕
            </button>
          </li>
        ))}
      </ol>
      <button className="button secondary small" onClick={() => onChange({ ...taper, weeks: [...taper.weeks, [...taper.weeks[taper.weeks.length - 1]]] })}>
        + Add week
      </button>
      <Field label="Replaces">
        <select
          className="text"
          value={taper.replacesItemId ?? ''}
          onChange={(e) => onChange({ ...taper, replacesItemId: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">Nothing</option>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </Field>
      <p className="muted small-text">On taper days, the replaced item isn't due.</p>
      <button className="button danger-text small" onClick={() => onChange(null)}>
        Remove taper
      </button>
    </section>
  );
}

function RefillControl({ item, onDone }: { item: SupplementItem; onDone: (n: number) => void }) {
  const [amount, setAmount] = useState('');
  const toast = useToast();
  const n = positive(amount);
  return (
    <div className="refill-row">
      <input className="text" inputMode="decimal" placeholder="amount" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Refill amount" />
      <button
        className="button secondary small"
        disabled={n == null}
        onClick={async () => {
          await refillItem(db, item.id!, n!);
          onDone(n!);
          setAmount('');
          toast(`+${n} added to ${item.name}`);
        }}
      >
        + Refill
      </button>
    </div>
  );
}

function StopControl({ item, today }: { item: SupplementItem; today: string }) {
  const [asking, setAsking] = useState(false);
  const [date, setDate] = useState(today);
  const toast = useToast();
  if (!asking)
    return (
      <button className="button danger-text" onClick={() => setAsking(true)}>
        Stop {item.name}
      </button>
    );
  return (
    <div className="confirm-box">
      <p>Stop {item.name}? It stays in your history; nothing is deleted.</p>
      <label className="field inline-field">
        <span className="label">From</span>
        <input className="text" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="button-row">
        <button
          className="button primary small"
          disabled={!/^\d{4}-\d{2}-\d{2}$/.test(date)}
          onClick={async () => {
            await stopItem(db, item.id!, date);
            setAsking(false);
            toast(`${item.name} stopped`, () => stopItem(db, item.id!, null));
          }}
        >
          Stop
        </button>
        <button className="button secondary small" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** "Delete item": a quiet destructive action, confirmed first; Undo restores everything. */
function DeleteControl({ item }: { item: SupplementItem }) {
  const [impact, setImpact] = useState<Awaited<ReturnType<typeof deleteImpact>> | null>(null);
  const toast = useToast();
  if (!impact)
    return (
      <button className="button danger-text" onClick={async () => setImpact(await deleteImpact(db, item.id!))}>
        Delete item
      </button>
    );
  const n = impact.logs;
  return (
    <div className="confirm-box">
      <p>Delete {item.name}?</p>
      {n > 0 && (
        <p>
          This also deletes {n} logged dose{n === 1 ? '' : 's'}. To keep the history, use Stop instead.
        </p>
      )}
      {impact.taperItems.map((t) => (
        <p key={t.id}>
          The {t.name} taper replaces {item.name}; that link will be removed.
        </p>
      ))}
      <div className="button-row">
        <button
          className="button destructive small"
          onClick={async () => {
            const deleted = await deleteItem(db, item.id!);
            if (!deleted) return;
            // Back to the Items list: back if we came from it, else open it.
            if (backLabel() === titleOf({ tab: 'supplements', page: { name: 'items' } })) goBack();
            else navigate({ name: 'items' }, 'supplements');
            toast(`${item.name} deleted`, () => restoreDeletedItem(db, deleted));
          }}
        >
          Delete
        </button>
        <button className="button secondary small" onClick={() => setImpact(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
