// "Scan barcode" for a supplement item (D66, D67): the scanner, then your own
// items (works offline), then NIH DSLD. A result opens the label reader's
// "Check the label" review; nothing is saved until the item editor's Save,
// which also stores the barcode on the item.
import { useState } from 'react';
import { db, type SupplementItem } from '../db';
import { BarcodeScanner } from '../barcode/BarcodeScanner';
import { formatBarcode, type Barcode } from '../barcode/barcode';
import { PhotoInput } from '../labels/PhotoInput';
import { navigate } from '../router';
import { lookupBarcode, NOT_FOUND_TEXT, type DsldProduct } from '../supplements/dsld';
import { ingredientsLine, type IngredientDraft } from '../supplements/ingredients';
import { Sheet } from './AddSheets';
import { LabelReader, type ReaderStart } from './LabelReader';

export interface ScannedProduct {
  name: string;
  brand: string;
  unitWord: string;
}

type Step =
  | { kind: 'scan' }
  | { kind: 'looking'; barcode: Barcode }
  | { kind: 'library'; barcode: Barcode; items: SupplementItem[] }
  | { kind: 'pick'; barcode: Barcode; products: DsldProduct[] }
  | { kind: 'notFound'; barcode: Barcode }
  | { kind: 'error'; barcode: Barcode; message: string }
  | { kind: 'review'; barcode: Barcode; start: ReaderStart; product: ScannedProduct | null };

export function BarcodeLookup(props: {
  existing: IngredientDraft[];
  unitWord: string;
  /** The item being edited (a library hit on itself says so). */
  itemId?: number;
  onClose: () => void;
  onAdd: (next: IngredientDraft[], found: { barcode: Barcode; product: ScannedProduct | null }) => void;
}) {
  const [step, setStep] = useState<Step>({ kind: 'scan' });

  async function look(barcode: Barcode, skipLibrary = false) {
    setStep({ kind: 'looking', barcode });
    const r = await lookupBarcode(db, barcode, { skipLibrary });
    if (r.kind === 'library') setStep({ kind: 'library', barcode, items: r.items });
    else if (r.kind === 'dsld') {
      if (r.products.length === 1) openProduct(barcode, r.products[0]);
      else setStep({ kind: 'pick', barcode, products: r.products });
    } else if (r.kind === 'notFound') setStep({ kind: 'notFound', barcode });
    else setStep({ kind: 'error', barcode, message: r.message });
  }

  function openProduct(barcode: Barcode, p: DsldProduct) {
    setStep({
      kind: 'review',
      barcode,
      start: { start: 'parsed', parsed: p.parsed, source: 'NIH DSLD', product: [p.brand, p.name].filter(Boolean).join(' · ') },
      product: { name: p.name, brand: p.brand, unitWord: p.unitWord },
    });
  }

  function openItem(barcode: Barcode, item: SupplementItem) {
    const listed = item.ingredients.filter((i) => i.key != null);
    setStep({
      kind: 'review',
      barcode,
      start: {
        start: 'parsed',
        parsed: {
          rows: listed.map((i) => ({ key: i.key!, name: i.name, amount: i.amount, unit: i.unit, note: '', source: i.name, lowConfidence: false })),
          serving: null,
          unrecognized: [],
        },
        others: item.ingredients.filter((i) => i.key == null).map((i) => ({ name: i.name, amount: i.amount, unit: i.unit })),
        source: 'your items',
        product: [item.brand, item.name].filter(Boolean).join(' · '),
      },
      product: { name: item.name, brand: item.brand, unitWord: item.unit },
    });
  }

  /** Label reader fallbacks keep the barcode, so the next scan finds this item. */
  const fallbacks = (barcode: Barcode) => (
    <div className="button-row">
      <PhotoInput className="button secondary small" onPhoto={(file) => setStep({ kind: 'review', barcode, start: { start: 'scan', file }, product: null })}>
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
          setStep({ kind: 'review', barcode, start: { start: 'paste', text }, product: null });
        }}
      >
        Paste from label
      </button>
      <button className="button secondary small" onClick={() => setStep({ kind: 'scan' })}>
        Scan again
      </button>
    </div>
  );

  const codeLine = (barcode: Barcode) => <p className="muted small-text">Barcode {formatBarcode(barcode.code)}</p>;

  switch (step.kind) {
    case 'scan':
      return <BarcodeScanner onCode={(b) => look(b)} onClose={props.onClose} />;
    case 'looking':
      return (
        <Sheet title="Looking up" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p>Checking your items, then NIH's supplement label database…</p>
        </Sheet>
      );
    case 'library':
      return (
        <Sheet title="Already in your items" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <ul className="pick-list">
            {step.items.map((it) => (
              <li key={it.id} className="card small">
                <p>
                  <strong>{it.name}</strong>
                  {it.brand ? ` · ${it.brand}` : ''}
                </p>
                {it.ingredients.length > 0 && <p className="muted small-text clamp-2">{ingredientsLine(it.ingredients)}</p>}
                {it.id === props.itemId ? (
                  <p className="muted small-text">This barcode is already on this item.</p>
                ) : (
                  <div className="button-row">
                    <button
                      className="button primary small"
                      onClick={() => {
                        props.onClose();
                        navigate({ name: 'item', id: String(it.id) }, 'supplements');
                      }}
                    >
                      Open it
                    </button>
                    <button className="button secondary small" onClick={() => openItem(step.barcode, it)}>
                      Use its ingredients
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <button className="button secondary small" onClick={() => look(step.barcode, true)}>
            Look up on NIH instead
          </button>
        </Sheet>
      );
    case 'pick':
      return (
        <Sheet title="Which product?" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p className="muted small-text">NIH has {step.products.length} labels with this barcode. Pick the one that matches your bottle.</p>
          <ul className="pick-list">
            {step.products.map((p) => (
              <li key={p.id}>
                <button className="button secondary" onClick={() => openProduct(step.barcode, p)}>
                  <span className="clamp-2">
                    <strong>{p.name}</strong>
                    {p.brand ? ` · ${p.brand}` : ''}
                  </span>
                  <span className="muted small-text">
                    {[p.netContents, p.servingWord && `${p.servingCount} ${p.servingWord} per serving`, p.entryDate && `entered ${p.entryDate}`, p.offMarket && 'off market']
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      );
    case 'notFound':
      return (
        <Sheet title="Not found" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p>{NOT_FOUND_TEXT}</p>
          <p className="muted small-text">The barcode is kept on the item when you save, so the next scan finds it.</p>
          {fallbacks(step.barcode)}
        </Sheet>
      );
    case 'error':
      return (
        <Sheet title="Couldn't look it up" onClose={props.onClose}>
          {codeLine(step.barcode)}
          <p className="error">{step.message}</p>
          <button className="button primary small" onClick={() => look(step.barcode)}>
            Try again
          </button>
          {fallbacks(step.barcode)}
        </Sheet>
      );
    case 'review':
      return (
        <LabelReader
          start={step.start}
          existing={props.existing}
          unitWord={props.unitWord || step.product?.unitWord || ''}
          onClose={props.onClose}
          onAdd={(next) => props.onAdd(next, { barcode: step.barcode, product: step.product })}
        />
      );
  }
}
