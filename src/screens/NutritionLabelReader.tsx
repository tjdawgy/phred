// "Scan label" / "Paste from label" on Create food (D68): photo → crop →
// on-device OCR (the same Tesseract.js reader as supplements, D48), or pasted
// Live Text → the Nutrition Facts parser → a review of every row. Nothing is
// saved here: "Use these values" fills the Create food form, which saves on Save.
import { useEffect, useRef, useState } from 'react';
import { FOOD_NUTRIENTS, foodNutrient, type FoodUnit } from '../food/nutrients';
import { FULL_CROP, loadImage, prepareForOcr, type CropRect } from '../labels/image';
import { OCR_DOWNLOAD_MB, ocrDownloaded, tesseractEngine, type OcrEngine, type OcrProgress } from '../labels/ocr';
import { parseNutritionLabel, type NotConverted, type ParsedNutrition } from '../labels/parseNutrition';
import type { TextLine } from '../labels/parseLabel';
import { PhotoInput } from '../labels/PhotoInput';
import { parseAmount } from '../logging/store';
import { Sheet } from './AddSheets';
import { CropBox } from './LabelReader';

export const NUTRITION_PASTE_HOWTO = 'Camera or Photos → tap the text icon → Copy All on the Nutrition Facts panel.';

export type NutritionStart = { start: 'scan'; file: File } | { start: 'paste'; text: string | null };

/** What the review hands to the Create food form (per serving). */
export interface LabelValues {
  servingLabel: string | null;
  servingGrams: number | null;
  servingMl: number | null;
  nutrients: Record<string, number>;
}

interface Row {
  id: number;
  key: string;
  amount: string;
  include: boolean;
  note: string;
  low: boolean;
  source: string;
}

type Step =
  | { kind: 'crop'; img: HTMLImageElement; crop: CropRect }
  | { kind: 'reading'; progress: OcrProgress }
  | { kind: 'paste'; text: string }
  | { kind: 'review' }
  | { kind: 'error'; message: string };

const fmt = (n: number | null | undefined) => (n == null ? '' : String(Math.round(n * 1000) / 1000));
let rowId = 0;

export function NutritionLabelReader(props: { start: NutritionStart; onClose: () => void; onUse: (v: LabelValues) => void; engine?: OcrEngine }) {
  const engine = props.engine ?? tesseractEngine;
  const [step, setStep] = useState<Step>(
    props.start.start === 'paste' ? { kind: 'paste', text: props.start.text ?? '' } : { kind: 'reading', progress: { status: 'Opening photo…', progress: null } },
  );
  const [rows, setRows] = useState<Row[]>([]);
  const [household, setHousehold] = useState('');
  const [grams, setGrams] = useState('');
  const [ml, setMl] = useState<number | null>(null);
  const [servingLow, setServingLow] = useState(false);
  const [parsed, setParsed] = useState<Pick<ParsedNutrition, 'servingsPerContainer' | 'dualColumn'> | null>(null);
  const [notConverted, setNotConverted] = useState<NotConverted[]>([]);
  const [unrecognized, setUnrecognized] = useState<string[]>([]);

  const openPhoto = async (file: File) => {
    setStep({ kind: 'reading', progress: { status: 'Opening photo…', progress: null } });
    try {
      setStep({ kind: 'crop', img: await loadImage(file), crop: FULL_CROP });
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (props.start.start === 'scan') openPhoto(props.start.file);
    else if (props.start.text) read(props.start.text.split(/\r\n|\r|\n/).map((text) => ({ text })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Parses label text; a new photo or paste replaces what was read before. */
  function read(lines: TextLine[]) {
    const p = parseNutritionLabel(lines);
    setRows(p.rows.map((r) => ({ id: ++rowId, key: r.key, amount: fmt(r.amount), include: true, note: r.note, low: r.low, source: r.source })));
    setHousehold(p.serving?.household ?? '');
    setGrams(fmt(p.serving?.grams));
    setMl(p.serving?.ml ?? null);
    setServingLow(p.serving?.low ?? false);
    setParsed({ servingsPerContainer: p.servingsPerContainer, dualColumn: p.dualColumn });
    setNotConverted(p.notConverted);
    setUnrecognized(p.unrecognized);
    setStep({ kind: 'review' });
  }

  async function runOcr(img: HTMLImageElement, crop: CropRect) {
    setStep({ kind: 'reading', progress: { status: 'Reading label…', progress: null } });
    try {
      const out = await engine.recognize(prepareForOcr(img, crop), (p) => setStep({ kind: 'reading', progress: p }));
      read(out.lines);
    } catch (err) {
      setStep({ kind: 'error', message: `The label couldn't be read: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  const included = rows.filter((r) => r.include);
  const gramsValue = grams.trim() === '' ? null : parseAmount(grams);
  const amountOk = (s: string) => /^\s*0*[.,]?0*\s*$/.test(s) ? /0/.test(s) : parseAmount(s) != null;
  const ready = included.length > 0 && included.every((r) => amountOk(r.amount)) && (grams.trim() === '' || gramsValue != null);
  const dupKeys = new Set(included.map((r) => r.key).filter((k, i, a) => a.indexOf(k) !== i));

  const use = () => {
    const nutrients: Record<string, number> = {};
    for (const r of included) nutrients[r.key] = parseAmount(r.amount) ?? 0;
    const size = household.trim();
    props.onUse({ servingLabel: size ? (ml != null && !/ml/i.test(size) ? `${size} (${fmt(ml)} ml)` : size) : null, servingGrams: gramsValue, servingMl: ml, nutrients });
  };

  return (
    <Sheet title={step.kind === 'review' ? 'Check the label' : step.kind === 'paste' ? 'Paste from label' : 'Scan label'} onClose={props.onClose}>
      {step.kind === 'crop' && (
        <>
          <p className="muted small-text">Drag the corners around the Nutrition Facts panel.</p>
          <CropBox img={step.img} crop={step.crop} onChange={(crop) => setStep({ ...step, crop })} />
          {!ocrDownloaded() && (
            <p className="note small-text">
              The first scan downloads the text reader (about {OCR_DOWNLOAD_MB} MB, once, from this app's own site). After that, scanning works offline.
            </p>
          )}
          <button className="button primary" onClick={() => runOcr(step.img, step.crop)}>
            Read label
          </button>
        </>
      )}

      {step.kind === 'reading' && (
        <div className="reading">
          <p>{step.progress.status}</p>
          <div className="bar" aria-hidden>
            <div style={{ width: `${Math.round((step.progress.progress ?? 0.05) * 100)}%` }} />
          </div>
        </div>
      )}

      {step.kind === 'error' && (
        <>
          <p className="error">{step.message}</p>
          <div className="button-row">
            <PhotoInput className="button secondary small" onPhoto={openPhoto}>
              Try another photo
            </PhotoInput>
            <button className="button secondary small" onClick={() => setStep({ kind: 'paste', text: '' })}>
              Paste instead
            </button>
          </div>
        </>
      )}

      {step.kind === 'paste' && (
        <>
          <p className="muted small-text">{NUTRITION_PASTE_HOWTO}</p>
          <textarea
            className="text"
            rows={8}
            placeholder="Paste the label text here"
            aria-label="Label text"
            value={step.text}
            onChange={(e) => setStep({ kind: 'paste', text: e.target.value })}
          />
          <button className="button primary" disabled={!step.text.trim()} onClick={() => read(step.text.split(/\r\n|\r|\n/).map((text) => ({ text })))}>
            Read text
          </button>
        </>
      )}

      {step.kind === 'review' && (
        <>
          <p className="muted small-text">
            Per serving. Check each row against the label; amber rows the reader wasn't sure about.
            {parsed?.dualColumn ? ' This label has two columns: the first (per serving) was used.' : ''}
          </p>
          <div className={`label-serving${servingLow ? ' low' : ''}`}>
            <div className="field-row">
              <label className="field">
                <span className="label">Serving</span>
                <input className="text" value={household} placeholder="e.g. 2/3 cup" onChange={(e) => setHousehold(e.target.value)} />
              </label>
              <label className={`field${grams.trim() === '' || gramsValue != null ? '' : ' invalid'}`}>
                <span className="label">Grams</span>
                <input className="text" inputMode="decimal" value={grams} onChange={(e) => setGrams(e.target.value)} />
              </label>
            </div>
            {ml != null && <p className="muted small-text">{fmt(ml)} ml per serving</p>}
            {servingLow && <p className="muted small-text">Check the grams: the reader wasn't sure.</p>}
            {parsed?.servingsPerContainer != null && <p className="muted small-text">{fmt(parsed.servingsPerContainer)} servings per container</p>}
          </div>

          {rows.length === 0 && <p className="muted">No nutrients recognized. Try another photo, or paste the text.</p>}
          <ul className="review-rows">
            {rows.map((r, i) => {
              const unit: FoodUnit | undefined = foodNutrient(r.key)?.unit;
              const patch = (p: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...p } : x)));
              return (
                <li key={r.id} className={`${r.include ? '' : 'excluded'}${r.low ? ' low' : ''}`}>
                  <label className="toggle include">
                    <input type="checkbox" checked={r.include} onChange={(e) => patch({ include: e.target.checked })} />
                    <span>{r.include ? 'Include' : 'Skip'}</span>
                    {r.low && <span className="tag late">Check</span>}
                  </label>
                  <div className="ingredient-row fact-review">
                    <select className="text" aria-label="Nutrient" value={r.key} onChange={(e) => patch({ key: e.target.value })}>
                      {FOOD_NUTRIENTS.map((n) => (
                        <option key={n.key} value={n.key}>
                          {n.name}
                        </option>
                      ))}
                    </select>
                    <input
                      className={`text${amountOk(r.amount) ? '' : ' invalid'}`}
                      inputMode="decimal"
                      aria-label="Amount"
                      value={r.amount}
                      onChange={(e) => patch({ amount: e.target.value })}
                    />
                    <span className="muted unit">{unit}</span>
                  </div>
                  {r.note && <p className="muted small-text">{r.note}</p>}
                  {dupKeys.has(r.key) && r.include && <p className="muted small-text">Listed twice: the last one is used.</p>}
                </li>
              );
            })}
          </ul>

          {notConverted.length > 0 && (
            <>
              <h2>Not converted</h2>
              <p className="muted small-text">The label gives these only as %DV, or in a unit that can't be turned into an amount. They're left out; add an amount by hand if you know it.</p>
              <ul className="unrecognized">
                {notConverted.map((n) => (
                  <li key={`${n.key}-${n.source}`}>
                    <span>
                      {n.name}: {n.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {unrecognized.length > 0 && (
            <>
              <h2>Not recognized</h2>
              <ul className="unrecognized">
                {unrecognized.map((line, i) => (
                  <li key={`${i}-${line}`}>
                    <span className="one-line">{line}</span>
                    <span className="button-row">
                      <button className="button secondary small" onClick={() => setUnrecognized((u) => u.filter((_, j) => j !== i))}>
                        Ignore
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="button-row">
            <PhotoInput className="button secondary small" onPhoto={openPhoto}>
              Scan again
            </PhotoInput>
            <button className="button secondary small" onClick={() => setStep({ kind: 'paste', text: '' })}>
              Paste instead
            </button>
          </div>
          <button className="button primary" disabled={!ready} onClick={use}>
            Use these values{included.length ? ` (${included.length})` : ''}
          </button>
          {!ready && rows.length > 0 && <p className="muted small-text">Each included row needs an amount.</p>}
        </>
      )}
    </Sheet>
  );
}
