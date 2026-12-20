// "Scan barcode" on Add food (D66–D68): the scanner, then your foods (works
// offline), then USDA Branded, then Open Food Facts. A saved food goes straight
// to the amount step; a USDA / Open Food Facts result opens the review (Create
// food, prefilled); nothing found opens Create food with the barcode (and Scan label).
import { useState } from 'react';
import { db, type Food } from '../db';
import { BarcodeScanner } from '../barcode/BarcodeScanner';
import { formatBarcode, type Barcode } from '../barcode/barcode';
import { FOOD_NOT_FOUND_TEXT, lookupFoodBarcode, type Candidate, type FoodDraft } from '../food/barcodeLookup';
import { foodLabel } from '../food/food';
import { PhotoInput } from '../labels/PhotoInput';
import { Sheet } from './AddSheets';
import { foodLine } from './FoodParts';

type Step =
  | { kind: 'scan' }
  | { kind: 'looking'; barcode: Barcode }
  | { kind: 'library'; barcode: Barcode; foods: Food[] }
  | { kind: 'pick'; barcode: Barcode; candidates: Candidate[]; notes: string[] }
  | { kind: 'notFound'; barcode: Barcode; notes: string[] }
  | { kind: 'error'; barcode: Barcode; message: string; notes: string[] };

/** How the Create food screen opens from a scan: a draft to review, maybe with a label photo or paste. */
export interface DraftStart {
  draft: FoodDraft;
  label?: { start: 'scan'; file: File } | { start: 'paste'; text: string | null };
}

export function FoodBarcodeFlow(props: { usdaKey: string; onClose: () => void; onFood: (f: Food) => void; onDraft: (d: DraftStart) => void }) {
  const [step, setStep] = useState<Step>({ kind: 'scan' });

  async function look(barcode: Barcode) {
    setStep({ kind: 'looking', barcode });
    try {
      const r = await lookupFoodBarcode(db, barcode, { key: props.usdaKey });
      if (r.kind === 'library') {
        if (r.foods.length === 1) props.onFood(r.foods[0]);
        else setStep({ kind: 'library', barcode, foods: r.foods });
      } else if (r.kind === 'known') props.onFood(r.food);
      else if (r.kind === 'found') {
        if (r.candidates.length === 1) props.onDraft({ draft: r.candidates[0].draft });
        else setStep({ kind: 'pick', barcode, candidates: r.candidates, notes: r.notes });
      } else if (r.kind === 'notFound') setStep({ kind: 'notFound', barcode, notes: r.notes });
      else setStep({ kind: 'error', barcode, message: r.message, notes: r.notes });
    } catch (err) {
      setStep({ kind: 'error', barcode, message: err instanceof Error ? err.message : String(err), notes: [] });
    }
  }

  const blank = (barcode: Barcode): FoodDraft => ({
    name: '',
    brand: '',
    servingLabel: '1 serving',
    servingGrams: null,
    servingMl: null,
    nutrients: {},
    barcode: barcode.code,
    origin: null,
    notes: [],
  });

  const codeLine = (barcode: Barcode) => <p className="muted small-text">Barcode {formatBarcode(barcode.code)}</p>;
  const noteLines = (notes: string[]) => notes.map((n) => <p key={n} className="muted small-text">{n}</p>);

  /** Not found / error: create it by hand or from its label; the barcode goes with it. */
  const create = (barcode: Barcode) => (
    <div className="button-row">
      <PhotoInput className="button primary small" onPhoto={(file) => props.onDraft({ draft: blank(barcode), label: { start: 'scan', file } })}>
        Scan label
      </PhotoInput>
      <button
        className="button secondary small"
        onClick={async () => {
          let text: string | null = null;
          try {
            text = (await navigator.clipboard.readText()) || null;
          } catch {
            text = null;
          }
          props.onDraft({ draft: blank(barcode), label: { start: 'paste', text } });
        }}
      >
        Paste from label
      </button>
      <button className="button secondary small" onClick={() => props.onDraft({ draft: blank(barcode) })}>
        Create food
      </button>
      <button className="button secondary small" onClick={() => setStep({ kind: 'scan' })}>
        Scan again
      </button>
    </div>
  );

  switch (step.kind) {
    case 'scan':
      return <BarcodeScanner onCode={look} onClose={props.onClose} hint="Hold the food's barcode inside the box. It reads by itself." />;
    case 'looking':
      return (
        <Sheet title="Looking up" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p>Checking your foods, then USDA, then Open Food Facts…</p>
        </Sheet>
      );
    case 'library':
      return (
        <Sheet title="Which food?" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p className="muted small-text">More than one of your foods has this barcode.</p>
          <ul className="pick-list">
            {step.foods.map((f) => (
              <li key={f.id}>
                <button className="button secondary" onClick={() => props.onFood(f)}>
                  <span className="clamp-2">
                    <strong>{foodLabel(f)}</strong>
                  </span>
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
          <p className="muted small-text">{step.candidates.length} matches. Pick the one that matches your package.</p>
          <ul className="pick-list">
            {step.candidates.map((c) => (
              <li key={c.id}>
                <button className="button secondary" onClick={() => props.onDraft({ draft: c.draft })}>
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
          {noteLines(step.notes)}
        </Sheet>
      );
    case 'notFound':
      return (
        <Sheet title="Not found" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p>{FOOD_NOT_FOUND_TEXT}</p>
          {noteLines(step.notes)}
          <p className="muted small-text">The barcode is saved with the food, so the next scan finds it (even offline).</p>
          {create(step.barcode)}
        </Sheet>
      );
    case 'error':
      return (
        <Sheet title="Couldn't look it up" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p className="error">{step.message}</p>
          {noteLines(step.notes)}
          <button className="button primary small" onClick={() => look(step.barcode)}>
            Try again
          </button>
          {create(step.barcode)}
        </Sheet>
      );
  }
}
