// Shared pieces of the Water and Caffeine screens.
import { useState, type ReactNode } from 'react';
import { clock12, hhmmOf } from '../logging/day';
import { whenIso, whenProblem, type When } from '../logging/when';
import { parseAmount } from '../logging/store';
import { fmt } from '../logging/summary';
import { navigate } from '../router';
import { isoWithOffset } from '../util/time';
import { Bar } from './LogCards';
import { WhenField } from './WhenField';

export const nowHHMM = () => hhmmOf(isoWithOffset());

/** Parse a positive number from an input, or null. */
export const positive = parseAmount;

/** Small link to the Goals page. */
export function EditGoalLink() {
  return (
    <button className="text-link" onClick={() => navigate({ name: 'goals' })}>
      Edit goal
    </button>
  );
}

/** One logged entry: tap to edit amount and time, or delete. */
export function EntryRow(props: {
  time: string;
  date: string;
  amount: number;
  unit: string;
  name?: string;
  late?: boolean;
  /** A small muted marker after the name (e.g. "+ food" for a linked drink, D65). */
  marker?: string;
  onSave: (amount: number, time: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(String(props.amount));
  const [when, setWhen] = useState<When>({ date: props.date, time: hhmmOf(props.time) });
  const value = positive(amount);

  if (!editing)
    return (
      <li>
        <button
          className="entry"
          onClick={() => {
            setAmount(String(props.amount));
            setWhen({ date: props.date, time: hhmmOf(props.time) });
            setEditing(true);
          }}
        >
          <span className="entry-time">{clock12(props.time)}</span>
          <span className="entry-amount">
            {fmt(props.amount)} {props.unit}
          </span>
          <span className="entry-name">
            {props.name}
            {props.late && <span className="tag late">Late</span>}
            {props.marker && <span className="tag linked">{props.marker}</span>}
          </span>
        </button>
      </li>
    );

  return (
    <li className="entry-edit">
      <label className="field">
        <span className="label">Amount ({props.unit})</span>
        <input className="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <WhenField value={when} onChange={setWhen} />
      <div className="button-row">
        <button
          className="button primary small"
          disabled={value == null || whenProblem(when) != null}
          onClick={async () => {
            await props.onSave(value!, whenIso(when));
            setEditing(false);
          }}
        >
          Save
        </button>
        <button className="button secondary small" onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button className="button danger-text small" onClick={props.onDelete}>
          Delete
        </button>
      </div>
    </li>
  );
}

/** "Last 14 days" bar list: total vs that day's target. */
export function HistoryBars({ rows, unit }: { rows: { date: string; total: number; target: number; color?: string }[]; unit: string }) {
  return (
    <ul className="history">
      {rows.map((r) => (
        <li key={r.date}>
          <span className="history-date">{shortDay(r.date)}</span>
          <span className="history-bar">
            <Bar value={r.total} max={r.target} color={r.color ?? 'var(--c-accent)'} />
          </span>
          <span className="history-num">
            {fmt(r.total)}
            <span className="muted"> / {r.target}</span>
          </span>
        </li>
      ))}
      <li className="muted history-unit">{unit}</li>
    </ul>
  );
}

function shortDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
}

/** Labelled number input. */
export function NumberField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      <input className="text" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h2>{title}</h2>
      <section className="card">{children}</section>
    </>
  );
}
