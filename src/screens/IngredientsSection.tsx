// Item editor's "Ingredients" section (D47): rows of nutrient · amount · unit
// per one unit, reorderable, plus the label reader entry points (D48).
import { useState } from 'react';
import type { IngredientUnit } from '../db';
import {
  BORON_KEY,
  BORON_WARNING,
  blankIngredientDraft,
  hasBoron,
  moveIngredient,
  NUTRIENTS,
  nutrientByKey,
  searchNutrients,
  UNITS,
  type IngredientDraft,
} from '../supplements/ingredients';
import { PhotoInput } from '../labels/PhotoInput';
import { LabelReader } from './LabelReader';

export function IngredientsSection({
  drafts,
  onChange,
  itemUnit,
  onScanBarcode,
}: {
  drafts: IngredientDraft[];
  onChange: (d: IngredientDraft[]) => void;
  itemUnit: string;
  /** Opens the barcode lookup (D67), next to Scan label. */
  onScanBarcode?: () => void;
}) {
  const [reader, setReader] = useState<null | { start: 'scan'; file: File } | { start: 'paste'; text: string | null }>(null);
  const update = (i: number, patch: Partial<IngredientDraft>) => onChange(drafts.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const per = itemUnit.trim() || 'unit';

  return (
    <>
      <h2>Ingredients</h2>
      <section className="card ingredients-card">
        <p className="muted small-text">Amounts per one {per}. Optional.</p>
        <LabelButtons
          onPhoto={(file) => setReader({ start: 'scan', file })}
          onPaste={(text) => setReader({ start: 'paste', text })}
          onScanBarcode={onScanBarcode}
        />
        {drafts.length > 0 && (
          <ol className="ingredient-rows">
            {drafts.map((d, i) => (
              <li key={d.id} className={d.key === BORON_KEY ? 'warn' : ''}>
                <IngredientRow
                  draft={d}
                  onChange={(patch) => update(i, patch)}
                  onRemove={() => onChange(drafts.filter((_, j) => j !== i))}
                  onMove={(dir) => onChange(moveIngredient(drafts, i, dir))}
                  first={i === 0}
                  last={i === drafts.length - 1}
                />
              </li>
            ))}
          </ol>
        )}
        {hasBoron(drafts) && <p className="boron-warning">{BORON_WARNING}</p>}
        <button className="button secondary small" onClick={() => onChange([...drafts, blankIngredientDraft()])}>
          + Add ingredient
        </button>
      </section>
      {reader && (
        <LabelReader
          start={reader}
          existing={drafts}
          unitWord={itemUnit.trim()}
          onClose={() => setReader(null)}
          onAdd={(next) => {
            onChange(next);
            setReader(null);
          }}
        />
      )}
    </>
  );
}

/** "Scan label" (camera) and "Paste from label" (clipboard, read in the tap itself). */
function LabelButtons({ onPhoto, onPaste, onScanBarcode }: { onPhoto: (f: File) => void; onPaste: (text: string | null) => void; onScanBarcode?: () => void }) {
  return (
    <div className="button-row label-buttons">
      {onScanBarcode && (
        <button className="button primary small" onClick={onScanBarcode}>
          Scan barcode
        </button>
      )}
      <PhotoButton onPhoto={onPhoto} />
      <button
        className="button secondary small"
        onClick={async () => {
          // readText must be called directly in the tap (iOS).
          let text: string | null = null;
          try {
            text = (await navigator.clipboard.readText()) || null;
          } catch {
            text = null;
          }
          onPaste(text);
        }}
      >
        Paste from label
      </button>
    </div>
  );
}

function PhotoButton({ onPhoto }: { onPhoto: (f: File) => void }) {
  return (
    <PhotoInput className="button primary small" onPhoto={onPhoto}>
      Scan label
    </PhotoInput>
  );
}

export function IngredientRow(props: {
  draft: IngredientDraft;
  onChange: (patch: Partial<IngredientDraft>) => void;
  onRemove?: () => void;
  onMove?: (dir: -1 | 1) => void;
  first?: boolean;
  last?: boolean;
  low?: boolean;
}) {
  const { draft: d, onChange } = props;
  return (
    <div className={`ingredient-row${props.low ? ' low' : ''}`}>
      <div className="ingredient-line">
        <NutrientPicker keyValue={d.key} name={d.name} onChange={(key, name) => onChange({ key, name })} />
        {props.onMove && (
          <span className="reorder">
            <button className="icon-button small-x" aria-label="Move up" disabled={props.first} onClick={() => props.onMove!(-1)}>
              ↑
            </button>
            <button className="icon-button small-x" aria-label="Move down" disabled={props.last} onClick={() => props.onMove!(1)}>
              ↓
            </button>
          </span>
        )}
        {props.onRemove && (
          <button className="icon-button small-x" aria-label={`Remove ${d.name || 'ingredient'}`} onClick={props.onRemove}>
            ✕
          </button>
        )}
      </div>
      <div className="ingredient-line">
        <input
          className="text amount"
          inputMode="decimal"
          placeholder="amount"
          aria-label="Amount"
          value={d.amount}
          onChange={(e) => onChange({ amount: e.target.value })}
        />
        <select className="text unit" aria-label="Unit" value={d.unit} onChange={(e) => onChange({ unit: e.target.value as IngredientUnit })}>
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
      {d.key === BORON_KEY && <p className="boron-warning small-text">{BORON_WARNING}</p>}
    </div>
  );
}

/** Pick from the fixed list (search by name or alias) or "Other" with a typed name. */
export function NutrientPicker({ keyValue, name, onChange }: { keyValue: string | null; name: string; onChange: (key: string | null, name: string) => void }) {
  const listed = nutrientByKey(keyValue);
  const [open, setOpen] = useState(!listed && name === '');
  const [query, setQuery] = useState('');
  const [other, setOther] = useState(!listed && name !== '');

  if (other && !open)
    return (
      <span className="nutrient-other">
        <input className="text" placeholder="Name (Other)" aria-label="Other ingredient name" value={name} onChange={(e) => onChange(null, e.target.value)} />
        <button className="text-link small-text" onClick={() => setOpen(true)}>
          List
        </button>
      </span>
    );
  if (!open)
    return (
      <button className="nutrient-button" onClick={() => setOpen(true)}>
        {listed?.name ?? 'Choose nutrient'}
      </button>
    );
  const matches = query ? searchNutrients(query) : NUTRIENTS;
  return (
    <div className="nutrient-search">
      <input className="text" autoFocus placeholder="Search nutrients" aria-label="Search nutrients" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="nutrient-options">
        {matches.map((n) => (
          <li key={n.key}>
            <button
              onClick={() => {
                onChange(n.key, n.name);
                setOther(false);
                setOpen(false);
                setQuery('');
              }}
            >
              {n.name}
            </button>
          </li>
        ))}
        <li>
          <button
            className="muted"
            onClick={() => {
              onChange(null, listed ? '' : query.trim() || name);
              setOther(true);
              setOpen(false);
              setQuery('');
            }}
          >
            Other{query.trim() ? `: “${query.trim()}”` : ' (type a name)'}
          </button>
        </li>
      </ul>
      {(listed || other) && (
        <button className="text-link small-text" onClick={() => setOpen(false)}>
          Cancel
        </button>
      )}
    </div>
  );
}
