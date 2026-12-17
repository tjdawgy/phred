// Shared labs pieces: dates, the status chip, the range band, and the result editor sheet.
import { useState } from 'react';
import { db, type LabMarker, type LabResult } from '../db';
import { findMarker } from '../labs/import';
import { byMarkerOrder, fmtNum, markerKey, optimalRange, parseNumber, parseValue, referenceRange, resultStatus, STATUS_TEXT, type Range, type ResultStatus } from '../labs/labs';
import { deleteResult, restoreResult, saveResult, undoSaveResult } from '../labs/store';
import { useToast } from '../ui/Toast';
import { Sheet } from './AddSheets';

const parts = (date: string) => date.split('-').map(Number);

/** "Nov 25, 2026". */
export function longDay(date: string): string {
  const [y, m, d] = parts(date);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "May 25" (with the year when it isn't this year). */
export function shortDay(date: string, thisYear = new Date().getFullYear()): string {
  const [y, m, d] = parts(date);
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (y !== thisYear) opts.year = 'numeric';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', opts);
}

/** "Tue, Dec 29". */
export function weekdayDay(date: string): string {
  const [y, m, d] = parts(date);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "today", "tomorrow", "in 12 days", "3 days ago". */
export function daysAwayText(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

const CHIP_CLASS = { outside: 'lab-chip outside', outsideOptimal: 'lab-chip optimal', in: 'lab-chip in', none: 'lab-chip none' };

export function StatusChip({ s }: { s: ResultStatus }) {
  return (
    <span className={CHIP_CLASS[s.status]}>
      {s.approximate && s.status !== 'none' ? '≈ ' : ''}
      {STATUS_TEXT[s.status]}
    </span>
  );
}

const W = 300;
const H = 34;

/** Reference band (green) with the optimal band (mint) inside it and the value marked. Hand-drawn SVG. */
export function RangeBand({ r }: { r: LabResult }) {
  const ref = referenceRange(r);
  const opt = optimalRange(r);
  const nums = [ref.low?.v, ref.high?.v, opt.low?.v, opt.high?.v, r.value].filter((v): v is number => v != null);
  if (r.value == null || nums.length < 2) return null;
  let min = Math.min(...nums);
  let max = Math.max(...nums);
  const span = max - min || Math.abs(max) || 1;
  min -= span * 0.2;
  max += span * 0.2;
  const pad = 8;
  const x = (v: number) => pad + ((v - min) / (max - min)) * (W - 2 * pad);
  const band = (rg: Range) => {
    if (!rg.low && !rg.high) return null;
    const a = rg.low ? x(rg.low.v) : pad;
    const b = rg.high ? x(rg.high.v) : W - pad;
    return { x: a, w: Math.max(2, b - a) };
  };
  const refBand = band(ref);
  const optBand = band(opt);
  const status = resultStatus(r).status;
  const color = status === 'outside' ? 'var(--c-moderate)' : 'var(--c-text)';
  const vx = x(r.value);
  return (
    <svg className="range-band" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Value on the reference and optimal ranges">
      <rect x={pad} y={14} width={W - 2 * pad} height={6} rx={3} fill="var(--c-track)" />
      {refBand && <rect x={refBand.x} y={12} width={refBand.w} height={10} rx={3} fill="var(--c-good)" opacity={0.35} />}
      {optBand && <rect x={optBand.x} y={14} width={optBand.w} height={6} rx={3} fill="var(--c-accent)" opacity={0.8} />}
      <line x1={vx} x2={vx} y1={5} y2={29} stroke={color} strokeWidth={2} strokeLinecap="round" />
      <circle cx={vx} cy={17} r={5} fill={color} stroke="var(--c-card)" strokeWidth={2} />
    </svg>
  );
}

const numOrNull = (s: string) => (s.trim() === '' ? null : parseNumber(s));
const numText = (n: number | null) => (n == null ? '' : String(n));

/**
 * Add or edit one result of a panel. The marker comes from the list or is a
 * new name (the list builds itself, D32). Saving onto a marker the panel
 * already has asks to replace it first.
 */
export function ResultSheet(props: {
  panelId: number;
  result?: LabResult;
  markers: LabMarker[];
  results: LabResult[];
  onClose: () => void;
}) {
  const { panelId, result, markers, results } = props;
  const toast = useToast();
  const sorted = [...markers].sort((a, b) => a.name.localeCompare(b.name));
  const [markerId, setMarkerId] = useState<string>(result ? String(result.markerId) : sorted.length ? '' : 'new');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [value, setValue] = useState(result?.valueText ?? '');
  const [unit, setUnit] = useState(result?.unit ?? '');
  const [refLow, setRefLow] = useState(numText(result?.refLow ?? null));
  const [refHigh, setRefHigh] = useState(numText(result?.refHigh ?? null));
  const [refText, setRefText] = useState(result?.refText ?? '');
  const [optLow, setOptLow] = useState(numText(result?.optimalLow ?? null));
  const [optHigh, setOptHigh] = useState(numText(result?.optimalHigh ?? null));
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isNew = markerId === 'new';
  const existingForNew = isNew ? findMarker(markers, newName) : undefined;
  const chosenId = isNew ? (existingForNew?.id ?? null) : markerId ? Number(markerId) : null;
  const clash = chosenId != null ? results.find((r) => r.panelId === panelId && r.markerId === chosenId && r.id !== result?.id) : undefined;
  const nums = [refLow, refHigh, optLow, optHigh].map(numOrNull);
  const badNum = [refLow, refHigh, optLow, optHigh].some((s, i) => s.trim() !== '' && nums[i] == null);
  const canSave = value.trim() !== '' && !badNum && (isNew ? markerKey(newName) !== '' : chosenId != null);
  const categories = [...new Set(markers.map((m) => m.category.trim()).filter(Boolean))].sort();

  const preview: LabResult | null = value.trim()
    ? ({ ...(result ?? {}), ...parseValue(value), refLow: nums[0], refHigh: nums[1], refText, optimalLow: nums[2], optimalHigh: nums[3] } as LabResult)
    : null;

  const pickMarker = (id: string) => {
    setMarkerId(id);
    setAsking(false);
    const m = markers.find((x) => String(x.id) === id);
    if (m && !unit) setUnit(m.unit);
    // Reuse the last ranges for this marker, so a new draw only needs the value.
    if (m && !result && !refLow && !refHigh && !refText && !optLow && !optHigh) {
      const last = results.filter((r) => r.markerId === m.id).at(-1);
      if (last) {
        setRefLow(numText(last.refLow));
        setRefHigh(numText(last.refHigh));
        setRefText(last.refText);
        setOptLow(numText(last.optimalLow));
        setOptHigh(numText(last.optimalHigh));
        if (!unit) setUnit(last.unit);
      }
    }
  };

  const save = async () => {
    setError(null);
    try {
      const saved = await saveResult(db, panelId, result?.id ?? null, {
        markerId: chosenId,
        newMarker: isNew && !existingForNew ? { name: newName, category: newCategory } : undefined,
        valueText: value,
        unit,
        refLow: nums[0],
        refHigh: nums[1],
        refText,
        optimalLow: nums[2],
        optimalHigh: nums[3],
      });
      props.onClose();
      toast(result ? 'Result saved' : 'Result added', () => undoSaveResult(db, saved));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const submit = () => {
    if (!canSave) return;
    if (clash && !asking) setAsking(true);
    else save();
  };

  return (
    <Sheet title={result ? 'Edit result' : 'Add result'} onClose={props.onClose}>
      <form
        className="lab-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field">
          <span className="label">Marker</span>
          <select className="text" value={markerId} onChange={(e) => pickMarker(e.target.value)}>
            {!result && sorted.length > 0 && <option value="">Choose…</option>}
            {[...sorted].sort(byMarkerOrder).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            <option value="new">New marker…</option>
          </select>
        </label>
        {isNew && (
          <div className="field-row">
            <label className="field">
              <span className="label">Name</span>
              <input className="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Ferritin" />
            </label>
            <label className="field">
              <span className="label">Category</span>
              <input className="text" list="lab-categories" value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="e.g. Iron" />
              <datalist id="lab-categories">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
          </div>
        )}
        {isNew && existingForNew && <p className="muted small-text">Uses your existing marker {existingForNew.name}.</p>}
        <div className="field-row">
          <label className="field">
            <span className="label">Value</span>
            <input className="text" value={value} onChange={(e) => setValue(e.target.value)} placeholder="5.2, <0.5, Negative" />
          </label>
          <label className="field">
            <span className="label">Unit</span>
            <input className="text" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="mg/dL" />
          </label>
        </div>
        <div className="field-row">
          <NumField label="Ref low" value={refLow} onChange={setRefLow} />
          <NumField label="Ref high" value={refHigh} onChange={setRefHigh} />
        </div>
        <label className="field">
          <span className="label">Reference as printed (optional)</span>
          <input className="text" value={refText} onChange={(e) => setRefText(e.target.value)} placeholder="<100, 3.5-5.0" />
        </label>
        <div className="field-row">
          <NumField label="Optimal low" value={optLow} onChange={setOptLow} />
          <NumField label="Optimal high" value={optHigh} onChange={setOptHigh} />
        </div>
        {badNum && <p className="error small-text">Ranges must be numbers (or blank).</p>}
        {preview && (
          <div className="lab-preview">
            <StatusChip s={resultStatus(preview)} />
          </div>
        )}
        {error && <p className="error small-text">{error}</p>}
        {asking && clash && (
          <div className="confirm-box">
            <p>This panel already has {markers.find((m) => m.id === clash.markerId)?.name}: {clash.valueText || fmtNum(clash.value ?? 0)}. Replace it?</p>
            <div className="button-row">
              <button type="button" className="button primary small" onClick={save}>
                Replace
              </button>
              <button type="button" className="button secondary small" onClick={() => setAsking(false)}>
                Change
              </button>
            </div>
          </div>
        )}
        {!asking && (
          <button type="submit" className="button primary" disabled={!canSave}>
            {result ? 'Save' : 'Add'}
          </button>
        )}
        {result && (
          <button
            type="button"
            className="button danger-text"
            onClick={async () => {
              props.onClose();
              const row = await deleteResult(db, result.id!);
              if (row) toast('Result deleted', () => restoreResult(db, row));
            }}
          >
            Delete result
          </button>
        )}
      </form>
    </Sheet>
  );
}

function NumField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      <input className="text" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
