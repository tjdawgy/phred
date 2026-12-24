// "Paste from Claude" (D88), from Add food and Quick estimate: clipboard (or a
// paste box) → preview with meal, date and time → Add. Nothing is saved until Add.
import { useEffect, useState } from 'react';
import { db, type FoodLog, type Meal, type Nutrients } from '../db';
import { CLAUDE_FOOD_VERSION, ITEM_COLUMNS, parseClaudeFood, type ClaudeFoodParse } from '../food/claudeImport';
import { amountText, MEAL_LABEL } from '../food/food';
import { itemsText } from '../food/meals';
import { fmtNutrient, FOOD_NUTRIENTS, sumNutrients, unitOf } from '../food/nutrients';
import { logClaudeItems, undoClaudeItems } from '../food/store';
import { onDay, whenIso, type When } from '../logging/when';
import { useToast } from '../ui/Toast';
import { MealWhenFields, newEntryStart, useMealWhen } from './FoodParts';

export function PasteFromClaudeButton({ onText, small }: { onText: (text: string) => void; small?: boolean }) {
  return (
    <button
      type="button"
      className={`button secondary${small ? ' small' : ''}`}
      onClick={async () => {
        // readText must be called directly in the tap (iOS).
        let text = '';
        try {
          text = await navigator.clipboard.readText();
        } catch {
          text = '';
        }
        onText(text);
      }}
    >
      Paste from Claude
    </button>
  );
}

const MAIN: [key: string, label: string][] = [
  ['protein', 'protein'],
  ['carbs', 'carbs'],
  ['fat', 'fat'],
  ['fiber', 'fiber'],
];
const amount = (n: Nutrients, key: string) => (n[key] == null ? '—' : `${fmtNutrient(n[key], unitOf(key)!)} ${unitOf(key)}`);
const macroLine = (n: Nutrients) => MAIN.map(([k, label]) => `${amount(n, k)} ${label}`).join(' · ');
/** Everything else the item has, so every number can be checked. */
const otherLine = (n: Nutrients) =>
  FOOD_NUTRIENTS.filter((x) => n[x.key] != null && x.key !== 'energy_kcal' && !MAIN.some(([k]) => k === x.key))
    .map((x) => `${x.name} ${amount(n, x.key)}`)
    .join(' · ');

export function ClaudePasteFlow(props: {
  /** The clipboard's text; blank = it couldn't be read (→ the paste box). */
  text: string;
  logs: FoodLog[];
  meal: Meal | null;
  day?: string;
  carried: When | null;
  backTo: string;
  onBack: () => void;
  onAdded: (title: string, meal: Meal, when: When) => void;
}) {
  const [parsed, setParsed] = useState<ClaudeFoodParse | null>(() => (props.text.trim() ? parseClaudeFood(props.text) : null));
  // Food text with a mistake can be fixed in the box; anything else that was on the clipboard is left out.
  const boxText = (t: string) => (/^\s*(```.*\s+)?phred-food/i.test(t) ? t : '');
  const [box, setBox] = useState(() => boxText(props.text));
  useEffect(() => window.scrollTo(0, 0), []); // the button can be far down Add food's list
  const read = (t: string) => {
    if (!t.trim()) return;
    setBox(boxText(t));
    setParsed(parseClaudeFood(t));
  };
  return (
    <main>
      <header className="back-bar">
        <button className="back-button" onClick={props.onBack}>
          ‹ {props.backTo}
        </button>
        <h1 className="one-line">Paste from Claude</h1>
      </header>
      {parsed && !parsed.error ? (
        <Preview {...props} parsed={parsed} />
      ) : (
        <>
          <section className="card">
            {parsed?.error ? <p className="error">{parsed.error}</p> : <p className="muted small-text">Couldn't read the clipboard. Long-press the box and choose Paste.</p>}
            <textarea className="text lab-paste" aria-label="Text from Claude" value={box} onChange={(e) => setBox(e.target.value)} placeholder={CLAUDE_FOOD_VERSION} />
            <button className="button primary" disabled={!box.trim()} onClick={() => setParsed(parseClaudeFood(box))}>
              Check
            </button>
            {parsed?.error && <PasteFromClaudeButton onText={read} />}
          </section>
          <FormatHelp />
        </>
      )}
    </main>
  );
}

function Preview(props: Parameters<typeof ClaudePasteFlow>[0] & { parsed: ClaudeFoodParse }) {
  const toast = useToast();
  const { items, bad, unknownColumns } = props.parsed;
  const [save, setSave] = useState<Set<number>>(new Set());
  const [start] = useState(() => newEntryStart(props));
  const mw = useMealWhen(start, start.mealTime);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const totals = sumNutrients(items.map((i) => i.nutrients));

  const add = async () => {
    if (busy || !mw.ok) return;
    setBusy(true);
    setError(null);
    try {
      const result = await logClaudeItems(
        db,
        items.map((item) => ({ item, save: save.has(item.line) })),
        { meal: mw.meal, at: whenIso(mw.when) },
      );
      const title = items.length === 1 ? items[0].name : itemsText(items.length);
      toast(`Added ${title} to ${MEAL_LABEL[mw.meal]}${onDay(mw.when.date)}`, () => undoClaudeItems(db, result));
      window.scrollTo(0, 0);
      props.onAdded(title, mw.meal, mw.when);
    } catch (err) {
      setError(`Nothing was added. ${err instanceof Error ? err.message : String(err)}`);
      setBusy(false);
    }
  };

  return (
    <>
      <p className="muted small-text">Check the numbers. Nothing is saved until you add {items.length === 1 ? 'it' : 'them'}.</p>
      {unknownColumns.length > 0 && (
        <p className="amber small-text">
          Phred doesn't know {unknownColumns.length === 1 ? 'this column' : 'these columns'}: {unknownColumns.join(', ')}. {unknownColumns.length === 1 ? "It isn't" : "They aren't"} counted.
        </p>
      )}
      {items.length > 0 && (
        <section className="card">
          <ul className="meal-items">
            {items.map((i) => {
              const other = otherLine(i.nutrients);
              return (
                <li key={i.line} className="meal-item">
                  <div className="list-row">
                    <span className="row-text">
                      <span className="clamp-2">{i.name}</span>
                      <span className="muted small-text block clamp-2">
                        {amountText(i.amount, i.unit)}
                        {i.grams != null && i.unit.toLowerCase() !== 'g' && ` (${fmtNutrient(i.grams, 'g')} g)`}
                      </span>
                    </span>
                    <span className="row-nums num">{amount(i.nutrients, 'energy_kcal')}</span>
                  </div>
                  <p className="small-text num claude-line">{macroLine(i.nutrients)}</p>
                  {other && <p className="muted small-text num claude-line">{other}</p>}
                  {i.notes.map((n) => (
                    <p key={n} className="amber small-text claude-line">
                      {n}
                    </p>
                  ))}
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={save.has(i.line)}
                      onChange={(e) => {
                        const next = new Set(save);
                        if (e.target.checked) next.add(i.line);
                        else next.delete(i.line);
                        setSave(next);
                      }}
                    />
                    <span>Save to my foods</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {items.length > 1 && (
            <p className="meal-total num">
              <strong>Total {amount(totals, 'energy_kcal')}</strong> <span className="muted">· {macroLine(totals)}</span>
            </p>
          )}
        </section>
      )}
      {bad.length > 0 && (
        <section className="card">
          <h3 className="lab-bad-title">Can't be added ({bad.length})</h3>
          <ul className="lab-bad">
            {bad.map((b) => (
              <li key={b.line}>
                <div className="small-text">
                  Line {b.line}
                  {b.name && `: ${b.name}`}
                </div>
                {b.reasons.map((r) => (
                  <div key={r} className="muted small-text claude-line">
                    {r}
                  </div>
                ))}
              </li>
            ))}
          </ul>
          <p className="muted small-text">Ask Claude to fix {bad.length === 1 ? 'this row' : 'these rows'}, then paste again.</p>
        </section>
      )}
      {items.length > 0 ? (
        <section className="card">
          <MealWhenFields s={mw} />
          {error && <p className="error">{error}</p>}
          <button className="button primary" disabled={busy || !mw.ok} onClick={add}>
            Add {itemsText(items.length)}
          </button>
        </section>
      ) : (
        <button className="button secondary" onClick={props.onBack}>
          Back
        </button>
      )}
    </>
  );
}

function FormatHelp() {
  return (
    <details className="card small lab-format">
      <summary className="muted small-text">The format</summary>
      <p className="small-text">
        First line: <span className="mono">{CLAUDE_FOOD_VERSION}</span>. Then a header row, then one row per item, separated by commas.
      </p>
      <p className="small-text">
        Columns: <span className="mono">{ITEM_COLUMNS.join(', ')}</span> (grams is optional), then any of these. Values are for the whole amount; blank = unknown.
      </p>
      <p className="mono small-text">{FOOD_NUTRIENTS.map((n) => `${n.key} (${n.unit})`).join(', ')}</p>
    </details>
  );
}
