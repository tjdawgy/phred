// Saved meals (D72): "Save as meal" on a Food tab section, the list and review
// step in Add food, and the Saved meals screens (list, one meal).
import { useState } from 'react';
import { db, type Food, type FoodLog, type Meal, type Portion, type SavedMeal } from '../db';
import { amountText, MEAL_LABEL, portionText } from '../food/food';
import { defaultMealName, DRINKS_NOTE, itemsFromLogs, itemsText, itemValues, mealTotals, resolveItems, searchMeals, type ResolvedItem } from '../food/meals';
import { addMealItem, createMeal, deleteMeal, logMeal, removeMealItem, renameMeal, restoreMeal, undoLogMeal, updateMealItem } from '../food/mealStore';
import { fmtNutrient, sumNutrients } from '../food/nutrients';
import { useFood } from '../food/store';
import { parseAmount } from '../logging/store';
import { onDay, whenIso, type When } from '../logging/when';
import { goBack, navigate } from '../router';
import { useToast } from '../ui/Toast';
import { Sheet } from './AddSheets';
import { BackBar } from './BackBar';
import { MealWhenFields, newEntryStart, useMealWhen } from './FoodParts';

const kcalText = (v: number | undefined) => `${fmtNutrient(v ?? 0, 'kcal')} kcal`;
const carbsText = (v: number | undefined) => `${fmtNutrient(v ?? 0, 'g')} g carbs`;

// ---------------------------------------------------------------- Food tab: Save as meal
export function SaveMealSheet({ meal, logs, foods, onClose }: { meal: Meal; logs: FoodLog[]; foods: Food[]; onClose: () => void }) {
  const toast = useToast();
  const [{ items, drinks }] = useState(() => itemsFromLogs(logs, foods));
  const [name, setName] = useState(() => defaultMealName(meal, items));
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title="Save as meal" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim() || !items.length || busy) return;
          setBusy(true);
          const id = await createMeal(db, name, items);
          toast(`Saved meal ${name.trim()}`, async () => {
            await deleteMeal(db, id);
          });
          onClose();
        }}
      >
        {items.length > 0 && (
          <>
            <label className="field">
              <span className="label">Name</span>
              <input className="text" value={name} enterKeyHint="done" onChange={(e) => setName(e.target.value)} />
            </label>
            <ul className="parts save-meal-items">
              {items.map((i) => (
                <li key={i.id} className="list-row">
                  <span className="row-text clamp-2">{i.name}</span>
                  <span className="muted small-text save-meal-amount clamp-2">{amountText(i.amount, i.portion.label)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {drinks > 0 && (
          <p className="muted small-text">
            {DRINKS_NOTE}
            {items.length ? `, so ${drinks === 1 ? '1 drink is' : `${drinks} drinks are`} left out.` : '. There is nothing else here to save.'}
          </p>
        )}
        <button type="submit" className="button primary" disabled={!name.trim() || !items.length || busy}>
          Save meal
        </button>
      </form>
    </Sheet>
  );
}

// ---------------------------------------------------------------- lists
/** "3 items · 640 kcal · 1 missing food". */
function mealLine(m: SavedMeal, foods: Food[]): string {
  const list = resolveItems(m, foods);
  const missing = list.filter((r) => !r.food).length;
  return [
    itemsText(list.length),
    list.length > missing ? kcalText(mealTotals(list).energy_kcal) : null,
    missing ? `${missing} missing ${missing === 1 ? 'food' : 'foods'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function MealRows({ meals, foods, onPick }: { meals: SavedMeal[]; foods: Food[]; onPick: (m: SavedMeal) => void }) {
  return (
    <section className="card small">
      <ul className="result-list">
        {meals.map((m) => (
          <li key={m.id}>
            <button className="result" onClick={() => onPick(m)}>
              <span className="clamp-2">{m.name}</span>
              <span className="muted small-text block clamp-2">{mealLine(m, foods)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How many saved meals Add food lists before "Show all", so Recent stays in reach. */
const SHOWN = 5;

/** Add food's "Saved meals": filtered by the search text, most used first. */
export function MealSearchList({ meals, foods, query, onPick }: { meals: SavedMeal[]; foods: Food[]; query: string; onPick: (m: SavedMeal) => void }) {
  const [all, setAll] = useState(false);
  const found = searchMeals(meals, foods, query);
  if (!found.length) return null;
  return (
    <>
      <h2>Saved meals</h2>
      <MealRows meals={all ? found : found.slice(0, SHOWN)} foods={foods} onPick={onPick} />
      {!all && found.length > SHOWN && (
        <button className="text-link" onClick={() => setAll(true)}>
          Show all saved meals ({found.length})
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- one item's row (review and edit)
function ItemRow(props: {
  r: ResolvedItem;
  amount: string;
  portion: Portion;
  onAmount: (text: string) => void;
  onPortion: (p: Portion) => void;
  /** Review: whether it will be logged. */
  checked?: boolean;
  onCheck?: (on: boolean) => void;
  onRemove?: () => void;
}) {
  const { r } = props;
  const n = parseAmount(props.amount);
  const v = n != null ? itemValues(r, n, props.portion) : null;
  const remove = props.onRemove && (
    <button type="button" className="text-link remove-item" aria-label={`Remove ${r.name}`} onClick={props.onRemove}>
      Remove
    </button>
  );
  if (!r.food)
    return (
      <li className="meal-item">
        <div className="list-row">
          <span className="row-text">
            <span className="amber">Missing food</span>
            <span className="muted small-text block clamp-2">{r.name} was deleted from your library, so it's skipped when logging.</span>
          </span>
          {remove}
        </div>
      </li>
    );
  const off = props.checked === false;
  return (
    <li className={`meal-item${off ? ' off' : ''}`}>
      <div className="list-row">
        {props.onCheck ? (
          <label className="toggle row-text">
            <input type="checkbox" checked={props.checked} onChange={(e) => props.onCheck!(e.target.checked)} />
            <span className="clamp-2">{r.name}</span>
          </label>
        ) : (
          <span className="row-text clamp-2">{r.name}</span>
        )}
        <span className="row-nums num">
          <span>{v ? kcalText(v.nutrients.energy_kcal) : '—'}</span>
          <span className="muted small-text block">{v ? carbsText(v.nutrients.carbs) : ''}</span>
        </span>
      </div>
      {!off && (
        <div className="meal-item-amount">
          <input className="text" inputMode="decimal" enterKeyHint="done" aria-label={`Amount of ${r.name}`} value={props.amount} onChange={(e) => props.onAmount(e.target.value)} />
          <select
            className="text"
            aria-label={`Portion of ${r.name}`}
            value={props.portion.label}
            onChange={(e) => props.onPortion(r.portions.find((p) => p.label === e.target.value) ?? props.portion)}
          >
            {r.portions.map((p) => (
              <option key={p.label} value={p.label}>
                {portionText(p)}
              </option>
            ))}
          </select>
          {remove}
        </div>
      )}
      {!off && !v && <p className="error small-text">Type an amount above zero.</p>}
    </li>
  );
}

// ---------------------------------------------------------------- Add food: review a saved meal, then "Add all"
export function MealReview(props: {
  saved: SavedMeal;
  foods: Food[];
  logs: FoodLog[];
  meal: Meal | null;
  day?: string;
  carried: When | null;
  onBack: () => void;
  onAdded: (title: string, meal: Meal, when: When) => void;
}) {
  const toast = useToast();
  const { saved } = props;
  const list = resolveItems(saved, props.foods);
  const [edits, setEdits] = useState<Record<string, { amount?: string; portion?: Portion; off?: boolean }>>({});
  const [start] = useState(() => newEntryStart(props));
  const mw = useMealWhen(start, start.mealTime);
  const [busy, setBusy] = useState(false);

  const rows = list.map((r) => {
    const e = edits[r.item.id] ?? {};
    const amount = e.amount ?? String(Math.round(r.item.amount * 1000) / 1000);
    const portion = e.portion ?? r.portion;
    const n = e.amount == null ? r.item.amount : parseAmount(amount);
    return { r, amount, portion, n, on: r.food != null && !e.off, v: n != null ? itemValues(r, n, portion) : null };
  });
  const edit = (id: string, patch: (typeof edits)[string]) => setEdits((x) => ({ ...x, [id]: { ...x[id], ...patch } }));
  const picked = rows.filter((x) => x.on);
  const totals = sumNutrients(picked.map((x) => x.v?.nutrients ?? {}));
  const ok = picked.length > 0 && picked.every((x) => x.v) && mw.ok;
  const everything = picked.length === rows.length;

  return (
    <main>
      <header className="back-bar">
        <button className="back-button" onClick={props.onBack}>
          ‹ Search
        </button>
        <h1 className="one-line">{saved.name}</h1>
      </header>
      <p className="muted small-text">Uncheck or change anything. It's for this time only: the saved meal stays as it is.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok || busy) return;
          setBusy(true);
          try {
            const result = await logMeal(
              db,
              saved.id!,
              picked.map((x) => ({ itemId: x.r.item.id, amount: x.n!, portion: x.portion })),
              { meal: mw.meal, at: whenIso(mw.when) },
            );
            if (!result) return;
            const title = `${saved.name} (${itemsText(result.logIds.length)})`;
            toast(`Added ${title} to ${MEAL_LABEL[mw.meal]}${onDay(mw.when.date)}`, () => undoLogMeal(db, result));
            props.onAdded(title, mw.meal, mw.when);
          } finally {
            setBusy(false);
          }
        }}
      >
        <section className="card">
          {rows.length === 0 && <p className="muted">This meal has no items. Add some under Food → Saved meals.</p>}
          <ul className="meal-items">
            {rows.map((x) => (
              <ItemRow
                key={x.r.item.id}
                r={x.r}
                amount={x.amount}
                portion={x.portion}
                checked={x.on}
                onCheck={(on) => edit(x.r.item.id, { off: !on })}
                onAmount={(amount) => edit(x.r.item.id, { amount })}
                onPortion={(portion) => edit(x.r.item.id, { portion })}
              />
            ))}
          </ul>
          <p className="meal-total num">
            <strong>{kcalText(totals.energy_kcal)}</strong> <span className="muted">· {carbsText(totals.carbs)} · {fmtNutrient(totals.protein ?? 0, 'g')} g protein</span>
          </p>
        </section>
        <section className="card">
          <MealWhenFields s={mw} />
          <button type="submit" className="button primary" disabled={!ok || busy}>
            {everything || !picked.length ? 'Add all' : `Add ${itemsText(picked.length)}`}
          </button>
        </section>
      </form>
    </main>
  );
}

// ---------------------------------------------------------------- Food → Saved meals
export function SavedMealsScreen() {
  const data = useFood(db);
  const [query, setQuery] = useState('');
  if (!data) return <main />;
  const found = searchMeals(data.savedMeals, data.foods, query);
  return (
    <main>
      <BackBar title="Saved meals" />
      {data.savedMeals.length === 0 ? (
        <p className="muted empty">Nothing yet. On the Food tab, tap "Save as meal" under a meal you've logged.</p>
      ) : (
        <>
          <input className="text search-input" type="search" placeholder="Search saved meals" value={query} onChange={(e) => setQuery(e.target.value)} />
          <p className="muted small-text">To log one, tap "+ Add" on the Food tab. Tap a meal here to change it.</p>
          {found.length ? <MealRows meals={found} foods={data.foods} onPick={(m) => navigate({ name: 'savedMeal', id: String(m.id) })} /> : <p className="muted empty">No matches.</p>}
        </>
      )}
    </main>
  );
}

/** Rename, change amounts, add or remove items, delete. Every change is saved at once. */
export function SavedMealScreen({ id }: { id: string }) {
  const data = useFood(db);
  const toast = useToast();
  if (!data) return <main />;
  const saved = data.savedMeals.find((m) => m.id === Number(id));
  if (!saved)
    return (
      <main>
        <BackBar title="Saved meal" />
        <p className="muted">This meal no longer exists.</p>
      </main>
    );
  const list = resolveItems(saved, data.foods);
  const totals = mealTotals(list);
  return (
    <main>
      <BackBar title="Saved meal" />
      <section className="card">
        <NameField key={saved.id} saved={saved} />
        <p className="muted small-text">
          Changes save by themselves. Used {saved.useCount} {saved.useCount === 1 ? 'time' : 'times'}. Meals already logged keep their numbers.
        </p>
      </section>
      <section className="card">
        {list.length === 0 && <p className="muted">No items yet.</p>}
        <ul className="meal-items">
          {list.map((r, index) => (
            <EditRow
              key={r.item.id}
              r={r}
              mealId={saved.id!}
              onRemove={async () => {
                await removeMealItem(db, saved.id!, r.item.id);
                toast(`Removed ${r.name}`, () => addMealItem(db, saved.id!, r.item, index));
              }}
            />
          ))}
        </ul>
        {list.length > 0 && (
          <p className="meal-total num">
            <strong>{kcalText(totals.energy_kcal)}</strong> <span className="muted">· {carbsText(totals.carbs)}</span>
          </p>
        )}
        <button className="button secondary" onClick={() => navigate({ name: 'savedMealAdd', id })}>
          + Add item
        </button>
      </section>
      <button
        className="button danger-text"
        onClick={async () => {
          const row = await deleteMeal(db, saved.id!);
          if (row) toast(`Deleted ${row.name}`, () => restoreMeal(db, row));
          goBack();
        }}
      >
        Delete meal
      </button>
    </main>
  );
}

function NameField({ saved }: { saved: SavedMeal }) {
  const [name, setName] = useState(saved.name);
  return (
    <label className="field">
      <span className="label">Name</span>
      <input
        className="text"
        value={name}
        enterKeyHint="done"
        onChange={(e) => {
          setName(e.target.value);
          if (e.target.value.trim()) void renameMeal(db, saved.id!, e.target.value);
        }}
      />
      {!name.trim() && <span className="error small-text">A meal needs a name. Still saved as {saved.name}.</span>}
    </label>
  );
}

function EditRow({ r, mealId, onRemove }: { r: ResolvedItem; mealId: number; onRemove: () => void }) {
  const [amount, setAmount] = useState(String(Math.round(r.item.amount * 1000) / 1000));
  return (
    <ItemRow
      r={r}
      amount={amount}
      portion={r.portion}
      onAmount={(text) => {
        setAmount(text);
        const n = parseAmount(text);
        if (n != null && n > 0) void updateMealItem(db, mealId, r.item.id, { amount: n });
      }}
      onPortion={(portion) => void updateMealItem(db, mealId, r.item.id, { portion })}
      onRemove={onRemove}
    />
  );
}
