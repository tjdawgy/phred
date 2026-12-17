// Settings → Goals → Food goals (D58): every nutrient goal, "+ Add goal", edit
// (a new version from a start date) and delete (ends the goal from a date;
// past days keep it). Undo after each save or delete.
import { useState } from 'react';
import { db, type GoalPeriod, type GoalType, type NutrientGoal } from '../db';
import { type Goals as GoalsData } from '../goals';
import { parseAmount } from '../logging/store';
import { endNutrientGoal, goalError, goalText, listedGoals, PERIOD_TEXT, saveNutrientGoal, TYPE_TEXT, undoGoalChange } from '../food/nutrientGoals';
import { FOOD_NUTRIENTS, foodNutrient, unitOf } from '../food/nutrients';
import { shortDate } from '../supplements/supplements';
import { useToast } from '../ui/Toast';
import { NumberField } from './logParts';

interface Draft {
  goalId: string | null;
  key: string;
  period: GoalPeriod;
  type: GoalType;
  min: string;
  max: string;
  startDate: string;
}

const zeroOrMore = (s: string) => (s.trim() === '0' ? 0 : parseAmount(s));
const numText = (v: number | null) => (v == null ? '' : String(v));

export function FoodGoals({ goals, today }: { goals: GoalsData; today: string }) {
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<{ goal: NutrientGoal; from: string } | null>(null);
  const listed = listedGoals(goals.nutrients, today);

  const edit = (g: NutrientGoal) =>
    setDraft({ goalId: g.goalId, key: g.key, period: g.period, type: g.type, min: numText(g.min), max: numText(g.max), startDate: today });

  return (
    <>
      <h2>Food goals</h2>
      <section className="card">
        <p className="muted small-text">
          Any nutrient, per meal or per day: at most (amber when over), at least (mint when reached) or between. A change starts on its date; past days keep
          the goal they had.
        </p>
        {listed.length === 0 && <p className="muted">No food goals.</p>}
        <ul className="goal-list">
          {listed.map(({ goalId, current, next }) => {
            const g = current ?? next!;
            return (
              <li key={goalId}>
                <button className="list-row" onClick={() => edit(g)}>
                  <span className="row-text">
                    <span className="clamp-2">{goalText(g)}</span>
                    <span className="muted small-text block">
                      {current ? `since ${shortDate(current.startDate, true)}` : `starts ${shortDate(g.startDate, true)}`}
                      {current && next ? ` · changes ${shortDate(next.startDate)}` : ''}
                    </span>
                  </span>
                  <span className="text-link">Edit</span>
                </button>
              </li>
            );
          })}
        </ul>
        {!draft && (
          <button className="button secondary" onClick={() => setDraft({ goalId: null, key: '', period: 'day', type: 'max', min: '', max: '', startDate: today })}>
            + Add goal
          </button>
        )}
        {draft && (
          <GoalEditor
            draft={draft}
            onChange={setDraft}
            onCancel={() => setDraft(null)}
            onSave={async (input) => {
              const change = await saveNutrientGoal(db, input);
              setDraft(null);
              toast(`Saved: ${goalText(input)}`, () => undoGoalChange(db, change));
            }}
            onDelete={
              draft.goalId
                ? () => {
                    const g = listed.find((x) => x.goalId === draft.goalId);
                    const goal = g?.current ?? g?.next;
                    if (goal) setDeleting({ goal, from: today });
                  }
                : undefined
            }
          />
        )}
        {deleting && (
          <div className="confirm-box">
            <p>
              Delete “{goalText(deleting.goal)}” from this date on? Days before keep it.
            </p>
            <label className="field">
              <span className="label">Delete from</span>
              <input className="text" type="date" value={deleting.from} onChange={(e) => setDeleting({ ...deleting, from: e.target.value })} />
            </label>
            <div className="button-row">
              <button
                className="button destructive small"
                disabled={!/^\d{4}-\d{2}-\d{2}$/.test(deleting.from)}
                onClick={async () => {
                  const change = await endNutrientGoal(db, deleting.goal.goalId, deleting.from);
                  setDeleting(null);
                  setDraft(null);
                  toast(`Deleted: ${goalText(deleting.goal)}`, () => undoGoalChange(db, change));
                }}
              >
                Delete goal
              </button>
              <button className="button secondary small" onClick={() => setDeleting(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

function GoalEditor(props: {
  draft: Draft;
  onChange: (d: Draft) => void;
  onCancel: () => void;
  onSave: (input: { goalId: string | null; key: string; period: GoalPeriod; type: GoalType; min: number | null; max: number | null; startDate: string }) => Promise<void>;
  onDelete?: () => void;
}) {
  const { draft: d, onChange } = props;
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState(d.key === '');
  const set = (patch: Partial<Draft>) => onChange({ ...d, ...patch });
  const unit = unitOf(d.key) ?? '';
  const input = {
    goalId: d.goalId,
    key: d.key,
    period: d.period,
    type: d.type,
    min: d.type === 'max' ? null : zeroOrMore(d.min),
    max: d.type === 'min' ? null : zeroOrMore(d.max),
    startDate: d.startDate,
  };
  const error = goalError(input);
  const q = query.trim().toLowerCase();
  const matches = FOOD_NUTRIENTS.filter((n) => !q || n.name.toLowerCase().includes(q) || n.key.includes(q.replace(/\s+/g, '_')));

  return (
    <div className="goal-editor">
      <h3 className="panel-section">{d.goalId ? 'Edit goal' : 'New goal'}</h3>
      {picking ? (
        <div className="nutrient-picker">
          <input className="text" type="search" placeholder="Search nutrients" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          <ul className="result-list picker-list">
            {matches.map((n) => (
              <li key={n.key}>
                <button
                  className="list-row"
                  onClick={() => {
                    set({ key: n.key });
                    setPicking(false);
                  }}
                >
                  <span className="row-text clamp-2">{n.name}</span>
                  <span className="muted small-text">{n.unit}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="list-row picked">
          <strong className="row-text clamp-2">{foodNutrient(d.key)?.name}</strong>
          <button className="text-link" onClick={() => setPicking(true)}>
            Change
          </button>
        </div>
      )}
      <div className="segmented" role="radiogroup" aria-label="Period">
        {(['meal', 'day'] as const).map((p) => (
          <button key={p} role="radio" aria-checked={d.period === p} className={d.period === p ? 'on' : ''} onClick={() => set({ period: p })}>
            {PERIOD_TEXT[p][0].toUpperCase() + PERIOD_TEXT[p].slice(1)}
          </button>
        ))}
      </div>
      <div className="segmented three" role="radiogroup" aria-label="Type">
        {(['max', 'min', 'range'] as const).map((t) => (
          <button key={t} role="radio" aria-checked={d.type === t} className={d.type === t ? 'on' : ''} onClick={() => set({ type: t })}>
            {TYPE_TEXT[t]}
          </button>
        ))}
      </div>
      <div className="field-row">
        {d.type !== 'max' && <NumberField label={`At least${unit ? ` (${unit})` : ''}`} value={d.min} onChange={(v) => set({ min: v })} />}
        {d.type !== 'min' && <NumberField label={`At most${unit ? ` (${unit})` : ''}`} value={d.max} onChange={(v) => set({ max: v })} />}
      </div>
      <label className="field">
        <span className="label">Starts</span>
        <input className="text" type="date" value={d.startDate} onChange={(e) => set({ startDate: e.target.value })} />
      </label>
      {error && d.key && <p className="muted small-text">{error}</p>}
      <div className="field-row">
        <button className="button secondary" onClick={props.onCancel}>
          Cancel
        </button>
        <button className="button primary" disabled={!!error} onClick={() => props.onSave(input)}>
          Save goal
        </button>
      </div>
      {props.onDelete && (
        <button className="button danger-text" onClick={props.onDelete}>
          Delete goal
        </button>
      )}
    </div>
  );
}
