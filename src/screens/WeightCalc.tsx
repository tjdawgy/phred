// Weight calculator (D86): the sheet opened from a weight box in the lifting log (keypad, result,
// plates per side for barbells), and the "Weight plates" section in Settings.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { db } from '../db';
import {
  BARS,
  DEFAULT_PLATES,
  evaluate,
  MAX_BAR_LB,
  MAX_PLATE_LB,
  MAX_PLATE_SIZE_LB,
  parseLb,
  plateBreakdown,
  platesText,
  pressBarKey,
  pressKey,
  type CalcState,
  type Loadable,
} from '../workouts/calc';
import { getBar, getPlates, saveBar, savePlates } from '../workouts/plateStore';
import { Sheet } from './AddSheets';

const KEYS: { key: string; label?: string; aria?: string; kind?: 'op' | 'edit' }[] = [
  { key: '7' },
  { key: '8' },
  { key: '9' },
  { key: '÷', aria: 'divided by', kind: 'op' },
  { key: '4' },
  { key: '5' },
  { key: '6' },
  { key: '×', aria: 'times', kind: 'op' },
  { key: '1' },
  { key: '2' },
  { key: '3' },
  { key: '−', aria: 'minus', kind: 'op' },
  { key: '.', aria: 'decimal point' },
  { key: '0' },
  { key: 'back', label: '⌫', aria: 'Delete last', kind: 'edit' },
  { key: '+', aria: 'plus', kind: 'op' },
];

/**
 * `initial` = the box's text; `unit` = its label ("lb", "lb each", "+lb").
 * Nothing here may move while it's open (D86): every area has a fixed height in styles.css, only
 * `.plate-info` scrolls, and there is no text field, so the iPhone keyboard never opens (a custom
 * bar is typed on the same keypad). `npm run check:calc` measures it.
 */
export function WeightCalcSheet({ exercise, initial, unit, barbell, onUse, onClose }: { exercise: string; initial: string; unit: string; barbell: boolean; onUse: (lb: number) => void; onClose: () => void }) {
  // In <body>, so the log's own row styles don't reach it.
  return createPortal(
    <Sheet title={exercise} onClose={onClose} still>
      <WeightCalc exercise={exercise} initial={initial} unit={unit} barbell={barbell} onUse={onUse} />
    </Sheet>,
    document.body,
  );
}

export function WeightCalc({ exercise, initial, unit, barbell, onUse }: { exercise: string; initial: string; unit: string; barbell: boolean; onUse: (lb: number) => void }) {
  const [calc, setCalc] = useState<CalcState>(() => {
    const r = evaluate(initial);
    return 'value' in r ? { text: String(r.value), fresh: true } : { text: '', fresh: false };
  });
  const [plates, setPlates] = useState<number[] | null>(null);
  const [bar, setBar] = useState<number | null>(null);
  /** The custom bar being typed on the keypad; null = the keypad types the weight. */
  const [barText, setBarText] = useState<string | null>(null);
  useEffect(() => {
    if (!barbell) return;
    let live = true;
    Promise.all([getPlates(db), getBar(db, exercise)]).then(([p, b]) => {
      if (!live) return;
      setPlates(p);
      setBar(b);
    });
    return () => {
      live = false;
    };
  }, [barbell, exercise]);

  const result = evaluate(calc.text);
  const value = 'value' in result ? result.value : null;
  const each = unit === 'lb each' ? ' each' : '';
  const typingBar = barText != null;
  const barValue = typingBar ? parseLb(barText, MAX_BAR_LB, true) : null;
  const press = (key: string) => (typingBar ? setBarText((t) => pressBarKey(t ?? '', key)) : setCalc((s) => pressKey(s, key)));
  const pickBar = (lb: number) => {
    setBarText(null);
    setBar(lb);
    saveBar(db, exercise, lb);
  };
  const custom = bar != null && !BARS.some((b) => b.lb === bar);
  return (
    <>
      <div className="calc-display" aria-live="polite">
        <div className="calc-expr">
          <span>{typingBar ? `Bar: ${barText || '0'} lb` : calc.text.replace(/([+−×÷])/g, ' $1 ') || '0'}</span>
        </div>
        <div className="calc-result">
          {typingBar ? (
            <span className="muted small-text">{barText && barValue == null ? `A bar is 0 to ${MAX_BAR_LB} lb.` : 'Type the bar’s weight.'}</span>
          ) : value != null ? (
            `= ${value} lb${each}`
          ) : (
            <span className="muted small-text">{'error' in result ? result.error : ''}</span>
          )}
        </div>
      </div>
      <div className="calc-keys">
        {KEYS.map((k) => (
          <button key={k.key} type="button" className={`calc-key${k.kind ? ` ${k.kind}` : ''}`} aria-label={k.aria} disabled={typingBar && k.kind === 'op'} onClick={() => press(k.key)}>
            {k.label ?? k.key}
          </button>
        ))}
      </div>
      <div className="calc-actions">
        <button type="button" className="button secondary" onClick={() => press('clear')}>
          Clear
        </button>
        {typingBar ? (
          <button type="button" className="button primary" disabled={barValue == null} onClick={() => barValue != null && pickBar(barValue)}>
            {barValue == null ? 'Set bar' : `Set bar ${barValue} lb`}
          </button>
        ) : (
          <button type="button" className="button primary" disabled={value == null} onClick={() => value != null && onUse(value)}>
            {value == null ? 'Use' : `Use ${value} lb${each}`}
          </button>
        )}
      </div>
      {barbell && (
        <div className="plates">
          <p className="label">Bar (lb)</p>
          <div className="chips">
            {BARS.map((b) => (
              <button key={b.lb} type="button" className={`chip${!typingBar && bar === b.lb ? ' on' : ''}`} onClick={() => pickBar(b.lb)}>
                {b.label}
              </button>
            ))}
            <button type="button" className={`chip${typingBar || custom ? ' on' : ''}`} aria-label="Custom bar" onClick={() => setBarText(typingBar ? null : '')}>
              {custom ? `${bar} lb` : 'Custom'}
            </button>
          </div>
          <PlateInfo total={value} bar={bar} plates={plates} onUse={onUse} />
        </div>
      )}
    </>
  );
}

/** Plates per side for the result, or the nearest loadable weights. Always there, empty or not. */
function PlateInfo({ total, bar, plates, onUse }: { total: number | null; bar: number | null; plates: number[] | null; onUse: (lb: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const r = useMemo(() => (plates && bar != null && total != null && total <= MAX_PLATE_LB ? plateBreakdown(total, bar, plates) : null), [plates, bar, total]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = 0;
    // Draggable only when there's more to see; otherwise iOS would drag the page instead.
    el.style.touchAction = el.scrollHeight > el.clientHeight ? 'pan-y' : 'none';
  }, [r, total]);
  const near = (l: Loadable, word: string) => (
    <button type="button" className="list-row plate-near" onClick={() => onUse(l.total)}>
      <span className="row-text">
        <span className="muted small-text">{word}</span>
        <span className="block">{platesText(l.perSide)}</span>
      </span>
      <span className="row-nums accent-text">Use {l.total} lb</span>
    </button>
  );
  return (
    <div className="plate-info" ref={ref}>
      {total != null && total > MAX_PLATE_LB && <p className="small-text muted">Plates are worked out up to {MAX_PLATE_LB.toLocaleString('en-US')} lb.</p>}
      {r?.exact && (
        <p>
          <strong>{platesText(r.exact.perSide)}</strong> <span className="muted small-text">on a {bar} lb bar</span>
        </p>
      )}
      {r && !r.exact && (
        <>
          <p className="small-text plate-note">
            {total! < bar! ? `${total} lb is lighter than the ${bar} lb bar.` : `${total} lb can’t be loaded exactly with your plates on a ${bar} lb bar.`}
          </p>
          {r.below && near(r.below, 'Nearest below')}
          {r.above && near(r.above, 'Nearest above')}
        </>
      )}
    </div>
  );
}

/** Settings → "Weight plates": the sizes the calculator may use. */
export function PlatesSection() {
  const [plates, setPlates] = useState<number[] | null>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    getPlates(db).then(setPlates);
  }, []);
  if (!plates) return null;
  const save = async (next: number[]) => {
    await savePlates(db, next);
    setPlates(await getPlates(db));
  };
  const v = parseLb(text, MAX_PLATE_SIZE_LB);
  const isDefault = plates.join() === DEFAULT_PLATES.join();
  return (
    <>
      <h2>Weight plates</h2>
      <section className="card">
        <p className="muted small-text">The plate sizes (lb) at your gym, for the weight calculator in the lifting log. Tap one to remove it.</p>
        <div className="chips">
          {plates.map((p) => (
            <button key={p} className="chip" aria-label={`Remove the ${p} lb plate`} onClick={() => save(plates.filter((x) => x !== p))}>
              {p} ✕
            </button>
          ))}
          {plates.length === 0 && <span className="muted small-text">No plates.</span>}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (v == null) return;
            setText('');
            save([...plates, v]);
          }}
        >
          <div className="key-row">
            <input className="text" inputMode="decimal" placeholder="Add a plate" value={text} onChange={(e) => setText(e.target.value)} aria-label="Plate weight in lb" />
            <span className="muted">lb</span>
            <button type="submit" className="button primary small" disabled={v == null}>
              Add
            </button>
          </div>
        </form>
        {text.trim() !== '' && v == null && <p className="error small-text">Type a plate weight up to {MAX_PLATE_SIZE_LB} lb.</p>}
        {!isDefault && (
          <button className="text-link" onClick={() => save(DEFAULT_PLATES)}>
            Back to {DEFAULT_PLATES.join(', ')}
          </button>
        )}
      </section>
    </>
  );
}
