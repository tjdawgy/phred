// "Scan barcode" on Caffeine "+ Add" (D85): the scanner (D66), then your drinks, your
// foods, USDA Branded and Open Food Facts. A saved drink goes back to the Add sheet,
// filled in; anything else opens the "New drink" review, which saves, links and logs it.
import { useState } from 'react';
import { db, type Drink, type Food } from '../db';
import { formatBarcode, type Barcode } from '../barcode/barcode';
import { BarcodeScanner } from '../barcode/BarcodeScanner';
import { foodFromDraft, type Candidate, type FoodDraft } from '../food/barcodeLookup';
import { entryValues, foodLabel, MEAL_LABEL, mealForTime } from '../food/food';
import { getUsdaKey } from '../food/store';
import { ML_PER_FL_OZ } from '../food/usda';
import { PhotoInput } from '../labels/PhotoInput';
import { withoutCaffeine } from '../logging/drinkLink';
import { caffeineForServing, drinkDraft, drinkPortion, drinkServing, lookupDrinkBarcode, nameProblem, saveScannedDrink, scaledMg, servingScale, shownOz, undoScannedDrink } from '../logging/scanDrink';
import { drinkKey, parseAmount } from '../logging/store';
import { fmt } from '../logging/summary';
import { onDay, whenIso } from '../logging/when';
import { useToast } from '../ui/Toast';
import { Sheet, type useWhen } from './AddSheets';
import { foodLine, NutrientPreview } from './FoodParts';
import { NutritionLabelReader, type NutritionStart } from './NutritionLabelReader';
import { WhenField } from './WhenField';

/** What the review starts from: a library food, or a draft (found online, or blank with just the barcode). */
type Start = { food: Food } | { draft: FoodDraft };

type Step =
  | { kind: 'scan' }
  | { kind: 'looking'; barcode: Barcode }
  | { kind: 'drinks'; barcode: Barcode; drinks: Drink[] }
  | { kind: 'foods'; barcode: Barcode; foods: Food[]; caffeineFrom?: FoodDraft }
  | { kind: 'pick'; barcode: Barcode; candidates: Candidate[]; notes: string[]; caffeineFrom?: FoodDraft }
  | { kind: 'error'; barcode: Barcode; message: string; notes: string[] }
  | { kind: 'review'; barcode: Barcode; start: Start; notes: string[]; caffeineFrom?: FoodDraft };

const OFFLINE_TEXT = "None of your drinks or foods has this barcode, and it couldn't be looked up: you're offline, or USDA and Open Food Facts didn't answer.";
const NOT_FOUND_TEXT = 'Not found in your drinks or foods, USDA or Open Food Facts. Type what the can says; Scan label adds its nutrition.';

const blankDraft = (code: string): FoodDraft => ({ name: '', brand: '', servingLabel: '', servingGrams: null, servingMl: null, nutrients: {}, barcode: code, origin: null, notes: [] });

export function DrinkBarcodeFlow(props: { drinks: Drink[]; w: ReturnType<typeof useWhen>; onClose: () => void; onDrink: (d: Drink) => void; onSaved: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'scan' });

  async function look(barcode: Barcode) {
    setStep({ kind: 'looking', barcode });
    try {
      const r = await lookupDrinkBarcode(db, barcode, { key: await getUsdaKey(db) });
      if (r.kind === 'drinks') {
        if (r.drinks.length === 1) props.onDrink(r.drinks[0]);
        else setStep({ kind: 'drinks', barcode, drinks: r.drinks });
      } else if (r.kind === 'library') {
        if (r.foods.length === 1) review(barcode, { food: r.foods[0] }, [], r.caffeineFrom);
        else setStep({ kind: 'foods', barcode, foods: r.foods, caffeineFrom: r.caffeineFrom });
      } else if (r.kind === 'known') review(barcode, { food: r.food }, [], r.caffeineFrom);
      else if (r.kind === 'found') {
        if (r.candidates.length === 1) review(barcode, { draft: r.candidates[0].draft }, r.notes, r.caffeineFrom);
        else setStep({ kind: 'pick', barcode, candidates: r.candidates, notes: r.notes, caffeineFrom: r.caffeineFrom });
      } else if (r.kind === 'notFound') review(barcode, { draft: blankDraft(barcode.code) }, [NOT_FOUND_TEXT, ...r.notes]);
      else setStep({ kind: 'error', barcode, message: r.offline ? OFFLINE_TEXT : r.message, notes: r.notes });
    } catch (err) {
      setStep({ kind: 'error', barcode, message: err instanceof Error ? err.message : String(err), notes: [] });
    }
  }
  const review = (barcode: Barcode, start: Start, notes: string[] = [], caffeineFrom?: FoodDraft) => setStep({ kind: 'review', barcode, start, notes, caffeineFrom });

  const codeLine = (b: Barcode) => <p className="muted small-text">Barcode {formatBarcode(b.code)}</p>;
  const noteLines = (notes: string[]) =>
    notes.map((n) => (
      <p key={n} className="muted small-text">
        {n}
      </p>
    ));

  switch (step.kind) {
    case 'scan':
      return <BarcodeScanner onCode={look} onClose={props.onClose} hint="Hold the drink's barcode inside the box. It reads by itself." />;
    case 'looking':
      return (
        <Sheet title="Looking up" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p>Checking your drinks and foods, then USDA, then Open Food Facts…</p>
        </Sheet>
      );
    case 'drinks':
      return (
        <Sheet title="Which drink?" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <ul className="pick-list">
            {step.drinks.map((d) => (
              <li key={d.id}>
                <button className="button secondary" onClick={() => props.onDrink(d)}>
                  <strong className="clamp-2">{d.name}</strong>
                  <span className="muted small-text">{[`${fmt(d.mg)} mg`, d.oz != null && `${fmt(d.oz)} fl oz`].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      );
    case 'foods':
      return (
        <Sheet title="Which food?" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p className="muted small-text">More than one of your foods has this barcode.</p>
          <ul className="pick-list">
            {step.foods.map((f) => (
              <li key={f.id}>
                <button className="button secondary" onClick={() => review(step.barcode, { food: f }, [], step.caffeineFrom)}>
                  <strong className="clamp-2">{foodLabel(f)}</strong>
                  <span className="muted small-text">{foodLine(f)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      );
    case 'pick':
      return (
        <Sheet title="Which product?" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p className="muted small-text">{step.candidates.length} matches. Pick the one that matches your can.</p>
          <ul className="pick-list">
            {step.candidates.map((c) => (
              <li key={c.id}>
                <button className="button secondary" onClick={() => review(step.barcode, { draft: c.draft }, step.notes, step.caffeineFrom)}>
                  <span className="clamp-2">
                    <strong>{c.name}</strong>
                    {c.brand ? ` · ${c.brand}` : ''}
                  </span>
                  <span className="muted small-text">
                    {c.source} · {c.detail}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      );
    case 'error':
      return (
        <Sheet title="Couldn't look it up" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p className="error">{step.message}</p>
          {noteLines(step.notes)}
          <div className="button-row">
            <button className="button primary small" onClick={() => look(step.barcode)}>
              Try again
            </button>
            <button className="button secondary small" onClick={() => review(step.barcode, { draft: blankDraft(step.barcode.code) })}>
              Enter it by hand
            </button>
            <button className="button secondary small" onClick={() => setStep({ kind: 'scan' })}>
              Scan again
            </button>
          </div>
        </Sheet>
      );
    case 'review':
      return <NewDrink key={step.barcode.code} {...props} barcode={step.barcode} start={step.start} notes={step.notes} caffeineFrom={step.caffeineFrom} />;
  }
}

const text = (n: number | null) => (n == null ? '' : String(n));

/** The "New drink" review. Nothing is saved until "Save and log". */
function NewDrink(props: { drinks: Drink[]; w: ReturnType<typeof useWhen>; onClose: () => void; onSaved: () => void; barcode: Barcode; start: Start; notes: string[]; caffeineFrom?: FoodDraft }) {
  const { w, barcode } = props;
  const toast = useToast();
  const stored = 'food' in props.start ? props.start.food : null;
  const [draft, setDraft] = useState<FoodDraft | null>(() => ('draft' in props.start ? drinkDraft(props.start.draft) : null));
  const [name, setName] = useState(stored ? foodLabel(stored) : draft!.name);
  const [brand, setBrand] = useState(stored ? (stored.brand ?? '') : draft!.brand);
  // null = not typed: follows the food's data.
  const [ozTyped, setOzTyped] = useState<string | null>(null);
  const [servingsTyped, setServingsTyped] = useState<string | null>(null);
  const [mgTyped, setMgTyped] = useState<string | null>(null);
  const [waterTyped, setWaterTyped] = useState<boolean | null>(null);
  const [reader, setReader] = useState<NutritionStart | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasNutrition = stored != null || Object.keys(draft!.nutrients).length > 0;
  const food = stored ?? foodFromDraft(draft!);
  const own = hasNutrition ? drinkServing(food) : null;
  // USDA has no caffeine for it: Open Food Facts' (D85), only for a USDA food.
  const offMg = own && own.mg == null && props.caffeineFrom && food.source === 'USDA' ? caffeineForServing(props.caffeineFrom, food, own) : null;
  const serving = own && offMg != null ? { ...own, mg: offMg } : own;

  const ozText = ozTyped ?? (serving?.sized && serving.oz != null ? text(shownOz(serving.oz)) : '');
  const oz = parseAmount(ozText);
  const servingsText = servingsTyped ?? (serving?.sized ? '1' : '');
  const scale = serving ? servingScale(serving, oz, parseAmount(servingsText)) : null;
  const mgText = mgTyped ?? (serving ? text(scaledMg(serving, scale)) : '');
  const mg = parseAmount(mgText);
  const byVolume = serving?.oz != null;

  const existing = props.drinks.find((d) => d.key === drinkKey(name));
  const clash = nameProblem(existing, barcode.code);
  const water = waterTyped ?? existing?.countsAsWater ?? false;
  const ok = name.trim() !== '' && !clash && mg != null && (ozText.trim() === '' || oz != null) && (!serving || scale != null) && w.ok;

  const save = async () => {
    if (!ok || saving) return;
    setSaving(true);
    setError(null);
    try {
      const r = await saveScannedDrink(db, {
        name,
        brand,
        mg: mg!,
        oz,
        countsAsWater: water && oz != null,
        time: whenIso(w.when),
        barcode: barcode.code,
        nutrition: serving ? { food: stored ?? { ...food, name: name.trim(), brand: brand.trim() || null }, ...drinkPortion(food, serving, scale!, oz) } : null,
      });
      const entry = await db.caffeineEntries.get(r.caffeineId);
      toast(`Added ${entry?.drinkName ?? name.trim()} (${fmt(mg!)} mg)${onDay(w.when.date)}${entry?.foodLogId != null ? ' + food entry' : ''}`, () => undoScannedDrink(db, r));
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };
  const paste = async () => {
    let t: string | null = null;
    try {
      t = (await navigator.clipboard.readText()) || null;
    } catch {
      t = null;
    }
    setReader({ start: 'paste', text: t });
  };

  const notes = [...props.notes, ...(draft?.notes ?? [])];
  const servingLabel = serving ? (serving.amount === 1 ? serving.portion.label : `${fmt(serving.amount)} ${serving.portion.label}`) : '';
  const values = serving && scale != null ? entryValues(food, serving.portion, serving.amount * scale) : null;
  const preview = values && withoutCaffeine(values.nutrients);

  return (
    <>
      <Sheet title="New drink" onClose={props.onClose}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <p className="muted small-text">
            Barcode {formatBarcode(barcode.code)}
            {stored ? ' · from your foods' : draft?.origin ? ` · from ${draft.origin.source}` : ''}. Check it against the can.
          </p>
          {notes.map((n) => (
            <p key={n} className="muted small-text">
              {n}
            </p>
          ))}
          <label className="field">
            <span className="label">Name</span>
            <input className="text" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cold brew" />
          </label>
          {clash && <p className="error small-text">{clash}</p>}
          {existing && !clash && (
            <p className="note small-text">
              You already have "{existing.name}". Saving adds this barcode to it{existing.foodLink ? ' and keeps its nutrition link' : ''}.
            </p>
          )}
          <label className="field">
            <span className="label">Brand (optional)</span>
            <input className="text" autoComplete="off" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </label>
          {serving && (
            <p className="small-text">
              <span className="label">Serving</span> {servingLabel}
              {draft?.packageMl && !serving.sized ? <span className="muted"> · package {fmt(draft.packageMl)} ml ({fmt(shownOz(draft.packageMl / ML_PER_FL_OZ))} fl oz)</span> : null}
            </p>
          )}
          <div className="field-row">
            <label className={`field${ozText.trim() === '' || oz != null ? '' : ' invalid'}`}>
              <span className="label">{byVolume ? 'fl oz you drink' : 'fl oz (optional)'}</span>
              <input className="text big-input" inputMode="decimal" value={ozText} onChange={(e) => setOzTyped(e.target.value)} />
            </label>
            {serving && !byVolume && (
              <label className="field">
                <span className="label">Servings</span>
                <input className="text big-input" inputMode="decimal" value={servingsText} onChange={(e) => setServingsTyped(e.target.value)} />
              </label>
            )}
            <label className="field">
              <span className="label">mg caffeine</span>
              <input className="text big-input" inputMode="decimal" enterKeyHint="done" placeholder="Check can" value={mgText} onChange={(e) => setMgTyped(e.target.value)} />
            </label>
          </div>
          {serving && scale == null && <p className="note small-text">Type how much you drink ({byVolume ? 'fl oz' : 'servings'}).</p>}
          {offMg != null && mgTyped == null && mg != null && <p className="note small-text">Caffeine from Open Food Facts, check the can.</p>}
          {mg == null && <p className="note small-text">Check the can: type the caffeine in the amount you drink.</p>}
          {byVolume && serving.sized && <p className="muted small-text">If the can is bigger than one serving, change the fl oz: {serving.mg != null && mgTyped == null ? 'caffeine and nutrition follow' : 'nutrition follows'}.</p>}
          <label className="toggle">
            <input type="checkbox" checked={water && oz != null} disabled={oz == null} onChange={(e) => setWaterTyped(e.target.checked)} />
            <span>Counts toward water{oz == null ? ' (enter fl oz)' : ''}</span>
          </label>
          {!stored && (
            <div className="button-row label-buttons">
              <PhotoInput className="button secondary small" onPhoto={(file) => setReader({ start: 'scan', file })}>
                Scan label
              </PhotoInput>
              <button type="button" className="button secondary small" onClick={paste}>
                Paste from label
              </button>
            </div>
          )}
          {!hasNutrition && <p className="muted small-text">No nutrition yet: only caffeine is logged. Scan label adds it.</p>}
          {preview && (
            <details>
              <summary className="muted small-text">Nutrition in this drink</summary>
              <NutrientPreview n={preview} />
            </details>
          )}
          <WhenField value={w.when} onChange={w.setWhen} lateNight={w.lateNight} />
          {(serving || existing?.foodLink) && <p className="muted small-text linked-note">Also logs its nutrition to Food ({MEAL_LABEL[mealForTime(w.when.time || '00:00')]}), without its caffeine.</p>}
          {error && <p className="error small-text">{error}</p>}
          <button type="submit" className="button primary" disabled={!ok || saving}>
            Save and log
          </button>
        </form>
      </Sheet>
      {reader && (
        <NutritionLabelReader
          start={reader}
          onClose={() => setReader(null)}
          onUse={(v) => {
            // The label replaces the nutrition and serving; typed fields stay.
            setDraft((d) => ({ ...d!, nutrients: v.nutrients, servingLabel: v.servingLabel ?? '1 serving', servingGrams: v.servingGrams, servingMl: v.servingMl, liquid: false, packageMl: null, notes: [] }));
            setReader(null);
          }}
        />
      )}
    </>
  );
}
