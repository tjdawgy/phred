// Label reading (D48): photo → crop → on-device OCR, or pasted Live Text →
// one parser → a review screen. Nothing is saved here: "Add to ingredients"
// puts the reviewed rows into the item editor, which saves on Save.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { IngredientUnit } from '../db';
import { dragCrop, FULL_CROP, loadImage, prepareForOcr, type CropRect, type Handle } from '../labels/image';
import { OCR_DOWNLOAD_MB, ocrDownloaded, tesseractEngine, type OcrEngine, type OcrProgress } from '../labels/ocr';
import { otherRowFrom, parseLabel, perUnit, singular, type ParsedLabel, type TextLine } from '../labels/parseLabel';
import { PhotoInput } from '../labels/PhotoInput';
import {
  BORON_KEY,
  BORON_WARNING,
  duplicatesOf,
  ingredientsFromDrafts,
  mergeIngredients,
  newIngredientId,
  nutrientByKey,
  type IngredientDraft,
} from '../supplements/ingredients';
import { Sheet } from './AddSheets';
import { IngredientRow } from './IngredientsSection';

export const PASTE_HOWTO = 'Camera or Photos → tap the text icon → Copy All on the Supplement Facts panel.';

interface ReviewRow extends IngredientDraft {
  include: boolean;
  labelAmount: number | null; // per label serving, as read
  edited: boolean; // amount typed by hand: serving changes leave it alone
  note: string;
  low: boolean;
}

type Step =
  | { kind: 'crop'; img: HTMLImageElement; crop: CropRect }
  | { kind: 'reading'; progress: OcrProgress }
  | { kind: 'paste'; text: string }
  | { kind: 'review' }
  | { kind: 'error'; message: string };

const fmtAmount = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * How the reader opens: a photo, pasted text, or rows already read elsewhere
 * (a DSLD label, or a saved item's ingredients: D67), shown with their source.
 */
export type ReaderStart =
  | { start: 'scan'; file: File }
  | { start: 'paste'; text: string | null }
  | { start: 'parsed'; parsed: ParsedLabel; source: string; product: string; others?: { name: string; amount: number; unit: IngredientUnit }[] };

export function LabelReader(props: {
  start: ReaderStart;
  existing: IngredientDraft[];
  unitWord: string;
  onClose: () => void;
  onAdd: (next: IngredientDraft[]) => void;
  engine?: OcrEngine;
}) {
  const engine = props.engine ?? tesseractEngine;
  const [step, setStep] = useState<Step>(
    props.start.start === 'paste'
      ? { kind: 'paste', text: props.start.text ?? '' }
      : props.start.start === 'parsed'
        ? { kind: 'review' }
        : { kind: 'reading', progress: { status: 'Opening photo…', progress: null } },
  );
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [unrecognized, setUnrecognized] = useState<string[]>([]);
  const [servingWord, setServingWord] = useState<string | null>(null);
  const [servingN, setServingN] = useState('1');
  const [scans, setScans] = useState(0);
  const [askDup, setAskDup] = useState<IngredientDraft[] | null>(null);

  const openPhoto = async (file: File) => {
    setStep({ kind: 'reading', progress: { status: 'Opening photo…', progress: null } });
    try {
      const img = await loadImage(file);
      setStep({ kind: 'crop', img, crop: FULL_CROP });
    } catch (err) {
      setStep({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  // The first photo arrives with the sheet.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (props.start.start === 'scan') openPhoto(props.start.file);
    else if (props.start.start === 'parsed') {
      addParsed(props.start.parsed);
      const others = props.start.others ?? [];
      if (others.length)
        setRows((rs) => [
          ...rs,
          ...others.map((o) => ({ id: newIngredientId(), key: null, name: o.name, amount: fmtAmount(o.amount), unit: o.unit, include: true, labelAmount: null, edited: true, note: '', low: false })),
        ]);
    } else if (props.start.text) addText(props.start.text.split(/\r\n|\r|\n/).map((text) => ({ text })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Parses new text and appends its rows (edits to earlier rows are kept). */
  function addText(lines: TextLine[]) {
    addParsed(parseLabel(lines));
  }

  /** Appends proposed rows (from the parser or a DSLD label). */
  function addParsed(parsed: ParsedLabel) {
    const n = parsed.serving?.count ?? (Number(servingN) > 0 ? Number(servingN) : 1);
    if (parsed.serving && servingWord == null) {
      setServingWord(parsed.serving.word);
      setServingN(String(parsed.serving.count));
    }
    setRows((rs) => [
      ...rs,
      ...parsed.rows.map((r) => ({
        id: newIngredientId(),
        key: r.key,
        name: r.name,
        amount: fmtAmount(perUnit(r.amount, n)),
        unit: r.unit,
        include: true,
        labelAmount: r.amount,
        edited: false,
        note: r.note,
        low: r.lowConfidence,
      })),
    ]);
    setUnrecognized((u) => [...u, ...parsed.unrecognized]);
    setScans((s) => s + 1);
    setStep({ kind: 'review' });
  }

  async function runOcr(img: HTMLImageElement, crop: CropRect) {
    setStep({ kind: 'reading', progress: { status: 'Reading label…', progress: null } });
    try {
      const canvas = prepareForOcr(img, crop);
      const out = await engine.recognize(canvas, (p) => setStep({ kind: 'reading', progress: p }));
      addText(out.lines);
    } catch (err) {
      setStep({ kind: 'error', message: `The label couldn't be read: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  const setN = (s: string) => {
    setServingN(s);
    const n = Number(s);
    if (!(n > 0)) return;
    setRows((rs) => rs.map((r) => (r.edited || r.labelAmount == null ? r : { ...r, amount: fmtAmount(perUnit(r.labelAmount, n)) })));
  };

  const included = rows.filter((r) => r.include);
  const ready = ingredientsFromDrafts(included);
  const per = props.unitWord || (servingWord ? singular(servingWord) : 'unit');

  function finish(mode: 'replace' | 'both' | null) {
    if (!ready) return;
    const existing = ingredientsFromDrafts(props.existing.filter((d) => d.key != null || d.name.trim() !== ''));
    if (mode == null && existing && duplicatesOf(existing, ready).length) {
      setAskDup(included);
      return;
    }
    if (existing) {
      const merged = mergeIngredients(existing, ready, mode ?? 'both');
      // Keep incomplete rows the user was still typing.
      const pendingDrafts = props.existing.filter((d) => !existing.some((e) => e.id === d.id));
      props.onAdd([...merged.map((i) => ({ ...i, amount: String(i.amount) })), ...pendingDrafts]);
    } else props.onAdd([...props.existing, ...included.map(({ id, key, name, amount, unit }) => ({ id, key, name, amount, unit }))]);
  }

  return (
    <Sheet title={step.kind === 'review' ? 'Check the label' : step.kind === 'paste' ? 'Paste from label' : 'Scan label'} onClose={props.onClose}>
      {step.kind === 'crop' && (
        <>
          <p className="muted small-text">Drag the corners around the Supplement Facts panel.</p>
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
          <p className="muted small-text">{PASTE_HOWTO}</p>
          <textarea
            className="text"
            rows={8}
            placeholder="Paste the label text here"
            aria-label="Label text"
            value={step.text}
            onChange={(e) => setStep({ kind: 'paste', text: e.target.value })}
          />
          <button className="button primary" disabled={!step.text.trim()} onClick={() => addText(step.text.split(/\r\n|\r|\n/).map((text) => ({ text })))}>
            Read text
          </button>
        </>
      )}

      {step.kind === 'review' && (
        <>
          {props.start.start === 'parsed' && (
            <>
              <p className="source-line small-text">
                From {props.start.source}: <strong>{props.start.product}</strong>
              </p>
              <p className="muted small-text">Make sure this is your product. If not, close this and use Scan label or Paste from label.</p>
            </>
          )}
          <div className="serving-row">
            <span className="small-text">
              {servingWord ? (
                <>
                  Label serving: <strong>{servingN}</strong> {servingWord} → per {singular(servingWord)}
                </>
              ) : (
                <>No serving size found: amounts are as printed. Serving:</>
              )}
            </span>
            <input className="text serving-n" inputMode="decimal" aria-label="Units per serving" value={servingN} onChange={(e) => setN(e.target.value)} />
          </div>
          <p className="muted small-text">Amounts are per one {per}. Check each row; amber rows the reader wasn't sure about.</p>

          {included.some((r) => r.key === BORON_KEY) && <p className="boron-warning">{BORON_WARNING}</p>}

          {rows.length === 0 && <p className="muted">No ingredients recognized{scans > 1 ? ' yet' : ''}.</p>}
          <ul className="review-rows">
            {rows.map((r, i) => (
              <li key={r.id} className={`${r.include ? '' : 'excluded'}${r.low ? ' low' : ''}`}>
                <label className="toggle include">
                  <input type="checkbox" checked={r.include} onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))} />
                  <span>{r.include ? 'Include' : 'Skip'}</span>
                  {r.low && <span className="tag late">Check</span>}
                </label>
                <IngredientRow
                  draft={r}
                  low={r.low}
                  onChange={(patch) =>
                    setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...patch, edited: x.edited || patch.amount !== undefined } : x)))
                  }
                />
                {r.note && <p className="muted small-text">{r.note}</p>}
              </li>
            ))}
          </ul>

          {unrecognized.length > 0 && (
            <>
              <h2>Not recognized</h2>
              <ul className="unrecognized">
                {unrecognized.map((line, i) => (
                  <li key={`${i}-${line}`}>
                    <span className="one-line">{line}</span>
                    <span className="button-row">
                      <button
                        className="button secondary small"
                        onClick={() => {
                          const o = otherRowFrom(line);
                          const n = Number(servingN) > 0 ? Number(servingN) : 1;
                          setRows((rs) => [
                            ...rs,
                            {
                              id: newIngredientId(),
                              key: null,
                              name: o.name,
                              amount: o.amount == null ? '' : fmtAmount(perUnit(o.amount, n)),
                              unit: o.unit as IngredientUnit,
                              include: true,
                              labelAmount: o.amount,
                              edited: false,
                              note: '',
                              low: false,
                            },
                          ]);
                          setUnrecognized((u) => u.filter((_, j) => j !== i));
                        }}
                      >
                        Add as Other
                      </button>
                      <button className="button secondary small" onClick={() => setUnrecognized((u) => u.filter((_, j) => j !== i))}>
                        Ignore
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <PhotoInput className="button secondary small" onPhoto={openPhoto}>
            Scan another photo
          </PhotoInput>
          <p className="muted small-text">For labels that wrap around the bottle: its rows are added below.</p>

          {askDup ? (
            <div className="confirm-box">
              <p>
                Already listed:{' '}
                {duplicatesOf(ingredientsFromDrafts(props.existing.filter((d) => d.key != null || d.name.trim() !== '')) ?? [], ready ?? [])
                  .map((d) => nutrientByKey(d.key)?.name ?? d.name)
                  .join(', ')}
                . Replace, or keep both?
              </p>
              <div className="button-row">
                <button className="button primary small" onClick={() => finish('replace')}>
                  Replace
                </button>
                <button className="button secondary small" onClick={() => finish('both')}>
                  Keep both
                </button>
                <button className="button secondary small" onClick={() => setAskDup(null)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button className="button primary" disabled={!ready || included.length === 0} onClick={() => finish(null)}>
              Add to ingredients{included.length ? ` (${included.length})` : ''}
            </button>
          )}
          {!ready && <p className="muted small-text">Each included row needs a nutrient and an amount.</p>}
        </>
      )}
    </Sheet>
  );
}

/** The photo with a draggable crop box (default: the whole image). */
export function CropBox({ img, crop, onChange }: { img: HTMLImageElement; crop: CropRect; onChange: (c: CropRect) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ handle: Handle; x: number; y: number; start: CropRect } | null>(null);
  const down = (handle: Handle) => (e: RPointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { handle, x: e.clientX, y: e.clientY, start: crop };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!d || !r) return;
    onChange(dragCrop(d.start, d.handle, (e.clientX - d.x) / r.width, (e.clientY - d.y) / r.height));
  };
  const up = () => {
    drag.current = null;
  };
  const pct = (n: number) => `${n * 100}%`;
  return (
    <div className="crop-wrap" ref={box} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <img src={img.src} alt="Label photo" draggable={false} />
      <div className="crop-box" style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }} onPointerDown={down('move')}>
        {(['nw', 'ne', 'sw', 'se'] as const).map((h) => (
          <span key={h} className={`crop-handle ${h}`} onPointerDown={down(h)} onPointerMove={move} onPointerUp={up} />
        ))}
      </div>
    </div>
  );
}
