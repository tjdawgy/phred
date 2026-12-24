// Food sub-pages (all in the Food tab): Add food (search → amount), edit an
// entry, create/edit your own food, Quick estimate, and the Food library.
import { useEffect, useRef, useState } from 'react';
import { db, type CaffeineEntry, type Drink, type Food, type FoodLog, type Meal, type Nutrients, type Portion } from '../db';
import { portionFlOz } from '../logging/drinkLink';
import { canDeleteFood, defaultPortion, entryValues, foodLabel, isEditableFood, latestMealTime, logLabel, MEAL_LABEL, mealForTime, recentAndFrequent, searchLibrary, snapshotFood } from '../food/food';
import { MICROS } from '../food/nutrients';
import { failedText, FOOD_FILTERS, inFilter, NOTE_TEXT, searchFoods, type FoodFilter, type FoodSearch } from '../food/search';
import { estimateItem, foodItem, searchMeals } from '../food/meals';
import { addMealItem, removeMealItem } from '../food/mealStore';
import {
  deleteFood,
  deleteLog,
  ensureFood,
  FoodInUseError,
  logEstimate,
  logFood,
  renameEntry,
  setFoodDisplayName,
  restoreFood,
  restoreLog,
  saveCustomFood,
  setFoodHidden,
  undoLogFood,
  updateLog,
  usedFoodIds,
  useFood,
  FOOD_EVENT,
  type FoodInput,
} from '../food/store';
import { DISH_TYPE, fetchUsdaFood, ML_PER_FL_OZ, type FoodData, type UsdaHit } from '../food/usda';
import { servingPortions, type FoodDraft } from '../food/barcodeLookup';
import { formatBarcode } from '../barcode/barcode';
import { PhotoInput } from '../labels/PhotoInput';
import { hhmmOf } from '../logging/day';
import { dayText, defaultWhen, onDay, whenIso, whenProblem, whenText, type When } from '../logging/when';
import { displayName as caffeineName, parseAmount, setDrinkLink } from '../logging/store';
import { goBack, navigate } from '../router';
import { useToast } from '../ui/Toast';
import { BackBar } from './BackBar';
import { AmountForm, foodLine, MealPicker, newEntryStart, NutrientPreview, type AmountValues } from './FoodParts';
import { ClaudePasteFlow, PasteFromClaudeButton } from './ClaudePaste';
import { MealReview, MealSearchList } from './SavedMeals';
import { WhenField } from './WhenField';
import { amountLabel } from './Food';
import { FoodBarcodeFlow, type DraftStart } from './FoodBarcode';
import { NutritionLabelReader, type LabelValues, type NutritionStart } from './NutritionLabelReader';

// ---------------------------------------------------------------- Add food
/** A food just created from the Link drink screen (D65): that screen picks it when it shows again. */
let pendingLinkPick: { drinkId: number; foodId: number } | null = null;
/** A food just created (or reviewed from a barcode) from Add food: Add food opens its amount step when it shows again. */
let pendingPick: { foodId: number } | null = null;
/** Create food opened from Add food: maybe with a barcode draft to review (D68). Read once by Create food. */
let pendingCreate: { draft: DraftStart | null } | null = null;
/** "Add another" (D71): the meal, date and time the next entry starts with (Add food and Quick estimate). */
let carry: { meal: Meal; when: When } | null = null;

type Picked = { food: FoodInput; title: string; subtitle: string };

/**
 * `day`: the Food tab's day (D70): new entries default to it. `linkDrinkId`: picking a food for a
 * drink (D65). `savedMealId`: picking a food to add to a saved meal (D72).
 */
export function FoodAdd({ meal, linkDrinkId, savedMealId, day }: { meal?: Meal; linkDrinkId?: number; savedMealId?: number; day?: string }) {
  const data = useFood(db, 0, day);
  const [drink, setDrink] = useState<Drink | null | undefined>(linkDrinkId == null ? null : undefined);
  useEffect(() => {
    if (linkDrinkId != null) db.drinks.get(linkDrinkId).then((d) => setDrink(d ?? null));
  }, [linkDrinkId]);
  // Back from "Create food": go straight to the serving step with the new food.
  useEffect(() => {
    if (linkDrinkId == null || !pendingLinkPick || pendingLinkPick.drinkId !== linkDrinkId) return;
    const { foodId } = pendingLinkPick;
    pendingLinkPick = null;
    db.foods.get(foodId).then((f) => f && setPicked({ food: f, title: foodLabel(f), subtitle: foodLine(f) }));
  }, [linkDrinkId]);
  // Back from Create food / a reviewed barcode food, or Quick estimate's "Add another".
  useEffect(() => {
    if (carry) {
      setNext(carry);
      carry = null;
    }
    if (linkDrinkId != null || !pendingPick) return;
    const { foodId } = pendingPick;
    pendingPick = null;
    db.foods.get(foodId).then((f) => f && setPicked({ food: f, title: foodLabel(f), subtitle: foodLine(f) }));
  }, [linkDrinkId]);
  const toast = useToast();
  const [scanning, setScanning] = useState(false);
  /** "Paste from Claude" (D88): the clipboard's text ('' = couldn't read it). */
  const [pasted, setPasted] = useState<string | null>(null);
  /** Set by "Add another": the next entry keeps this meal, date and time. */
  const [next, setNext] = useState<{ meal: Meal; when: When } | null>(null);
  /** The entry just added (the sheet stays with "Add another" / "Done"). */
  const [added, setAdded] = useState<{ title: string; meal: Meal; when: When } | null>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<FoodSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [pickedMeal, setPickedMeal] = useState<number | null>(null);
  const [filter, setFilter] = useState<FoodFilter>('all');
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);

  // Debounced search: library at once, USDA after a pause. Not re-run when the data changes
  // (adding a food would send the last search again); your foods are matched at display time.
  const [retry, setRetry] = useState(0);
  const foodsRef = useRef<Food[]>([]);
  if (data) foodsRef.current = data.foods;
  const ready = data != null;
  const usdaKey = data?.usdaKey ?? '';
  useEffect(() => {
    if (!ready) return;
    const q = query.trim();
    if (!q) {
      setResult(null);
      setSearching(false);
      return;
    }
    setResult((r) => ({ library: searchLibrary(foodsRef.current, q), whole: r?.whole ?? [], dishes: r?.dishes ?? [], branded: r?.branded ?? [], failed: [], note: r?.note ?? null, message: r?.message ?? null }));
    const ctrl = new AbortController();
    setSearching(!!usdaKey && online);
    const t = setTimeout(() => {
      searchFoods(q, foodsRef.current, { key: usdaKey, online, signal: ctrl.signal })
        .then((r) => {
          setResult(r);
          setSearching(false);
        })
        .catch(() => {});
    }, 450);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, ready, usdaKey, online, retry]);

  if (!data || drink === undefined) return <main />;
  if (linkDrinkId != null && !drink)
    return (
      <main>
        <BackBar title="Link drink" />
        <p className="muted">This drink no longer exists.</p>
      </main>
    );

  const savedMeal = savedMealId != null ? data.savedMeals.find((m) => m.id === savedMealId) : undefined;
  if (savedMealId != null && !savedMeal)
    return (
      <main>
        <BackBar title="Add item" />
        <p className="muted">This meal no longer exists.</p>
      </main>
    );

  if (picked && savedMeal)
    return (
      <main>
        <header className="back-bar">
          <button className="back-button" onClick={() => setPicked(null)}>
            ‹ Search
          </button>
          <h1 className="one-line">{picked.title}</h1>
        </header>
        {picked.subtitle && <p className="muted small-text">{picked.subtitle}</p>}
        <section className="card">
          <AmountForm
            food={picked.food}
            initial={{ portionLabel: defaultPortion(picked.food).portion.label, amount: defaultPortion(picked.food).amount, meal: null, when: defaultWhen(null) }}
            saveLabel="Add to meal"
            noMealTime
            onSave={async (v) => {
              const foodId = await ensureFood(db, picked.food);
              const item = foodItem((await db.foods.get(foodId))!, v.portion, v.amount);
              await addMealItem(db, savedMeal.id!, item);
              toast(`Added ${picked.title} to ${savedMeal.name}`, () => removeMealItem(db, savedMeal.id!, item.id));
              goBack();
            }}
          />
        </section>
      </main>
    );

  if (picked && drink)
    return (
      <main>
        <header className="back-bar">
          <button className="back-button" onClick={() => setPicked(null)}>
            ‹ Search
          </button>
          <h1 className="one-line">{picked.title}</h1>
        </header>
        {picked.subtitle && <p className="muted small-text">{picked.subtitle}</p>}
        <section className="card">
          <DrinkLinkForm
            drink={drink}
            food={picked.food}
            onSaved={async (v, mg) => {
              const foodId = await ensureFood(db, picked.food);
              const old = await setDrinkLink(db, drink.id!, { foodId, portionLabel: v.portion.label, amount: v.amount, mg, portion: v.portion }, portionFlOz(v.portion.label, v.amount));
              toast(`Linked ${drink.name} to ${picked.title}`, async () => {
                await setDrinkLink(db, drink.id!, old);
              });
              goBack();
            }}
          />
        </section>
      </main>
    );

  if (added)
    return (
      <main>
        <BackBar title={`Add to ${MEAL_LABEL[added.meal]}`} />
        <AddedCard
          text={`Added ${added.title} to ${MEAL_LABEL[added.meal]}${onDay(added.when.date)}`}
          meal={added.meal}
          onAnother={() => {
            setNext({ meal: added.meal, when: added.when });
            setAdded(null);
            setPicked(null);
            setPickedMeal(null);
            setPasted(null);
            setQuery('');
          }}
        />
      </main>
    );

  const reviewing = pickedMeal != null ? data.savedMeals.find((m) => m.id === pickedMeal) : undefined;
  if (reviewing)
    return (
      <MealReview
        saved={reviewing}
        foods={data.foods}
        logs={data.logs}
        meal={next?.meal ?? meal ?? null}
        day={day}
        carried={next?.when ?? null}
        onBack={() => setPickedMeal(null)}
        onAdded={(title, m, when) => setAdded({ title, meal: m, when })}
      />
    );

  if (pasted != null)
    return (
      <ClaudePasteFlow
        text={pasted}
        logs={data.logs}
        meal={next?.meal ?? meal ?? null}
        day={day}
        carried={next?.when ?? null}
        backTo="Search"
        onBack={() => setPasted(null)}
        onAdded={(title, m, when) => setAdded({ title, meal: m, when })}
      />
    );

  if (picked)
    return (
      <main>
        <header className="back-bar">
          <button className="back-button" onClick={() => setPicked(null)}>
            ‹ Search
          </button>
          <h1 className="one-line">{picked.title}</h1>
        </header>
        {picked.subtitle && <p className="muted small-text">{picked.subtitle}</p>}
        <section className="card">
          <AmountFormFor
            food={picked.food}
            meal={next?.meal ?? meal ?? null}
            day={day}
            carried={next?.when ?? null}
            logs={data.logs}
            onSaved={async (v) => {
              const r = await logFood(db, { food: picked.food, portion: v.portion, amount: v.amount, meal: v.meal, at: whenIso(v.when) });
              toast(`Added ${picked.title} to ${MEAL_LABEL[v.meal]}${onDay(v.when.date)}`, () => undoLogFood(db, r));
              setAdded({ title: picked.title, meal: v.meal, when: v.when });
            }}
          />
        </section>
      </main>
    );

  const pickLibrary = (f: Food) => setPicked({ food: f, title: foodLabel(f), subtitle: foodLine(f) });
  const pickUsda = async (h: UsdaHit) => {
    setPickError(null);
    setLoadingId(h.fdcId);
    try {
      const food = await fetchUsdaFood(h.fdcId, data.usdaKey);
      setPicked({ food, title: food.name, subtitle: foodLine(food) });
    } catch (err) {
      setPickError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingId(null);
    }
  };

  const openCreate = (start: DraftStart | null) => {
    pendingCreate = { draft: start };
    if (next) carry = next;
    navigate(drink ? { name: 'customFood', id: 'new', forDrink: String(drink.id) } : { name: 'customFood', id: 'new' });
  };

  const q = query.trim();
  const { recent, frequent } = recentAndFrequent(data.foods);
  const note = !q ? (!data.usdaKey ? NOTE_TEXT['no-key'] : !online ? NOTE_TEXT.offline : null) : result?.message;

  const logging = !drink && !savedMeal;
  const openMeal = (m: { id?: number }) => {
    setPickedMeal(m.id!);
    window.scrollTo(0, 0);
  };
  const show = (f: FoodFilter) => filter === 'all' || filter === f;
  const yours = searchLibrary(data.foods, q).filter((f) => inFilter(f, filter));
  const failed = result ? failedText(result.failed, filter) : null;
  const hits = result ? (show('whole') ? result.whole.length : 0) + (show('dish') ? result.dishes.length : 0) + (show('branded') ? result.branded.length : 0) : 0;
  const mealsShown = logging && filter === 'all' && searchMeals(data.savedMeals, data.foods, q).length > 0;

  return (
    <main>
      <BackBar title={drink ? `Link ${drink.name}` : savedMeal ? `Add to ${savedMeal.name}` : (next?.meal ?? meal) ? `Add to ${MEAL_LABEL[(next?.meal ?? meal)!]}` : 'Add food'} />
      {scanning && (
        <FoodBarcodeFlow
          usdaKey={data.usdaKey}
          onClose={() => setScanning(false)}
          onFood={(f) => {
            setScanning(false);
            pickLibrary(f);
          }}
          onDraft={(start) => {
            setScanning(false);
            openCreate(start);
          }}
        />
      )}
      {next && logging && (
        <p className="muted small-text">
          Next entry: {MEAL_LABEL[next.meal]} · {whenText(next.when)}
        </p>
      )}
      {drink && (
        <>
          <p className="muted small-text">
            Pick the food for one serving of {drink.name}, or create it from its label. Logging the drink then also logs this food (its caffeine stays on the
            caffeine log).
          </p>
          <button className="button secondary link-create" onClick={() => openCreate(null)}>
            Create food
          </button>
        </>
      )}
      <div className="search-scan">
      <input
        className="text search-input"
        type="search"
        autoFocus={!next}
        autoComplete="off"
        autoCorrect="off"
        enterKeyHint="search"
        placeholder="Search foods"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
        <button className="button secondary scan-button" onClick={() => setScanning(true)}>
          Scan barcode
        </button>
      </div>
      {note && (
        <p className="muted small-text search-note">
          {note}{' '}
          {(!data.usdaKey || result?.note === 'error') && (
            <button className="text-link" onClick={() => navigate({ name: 'settings' })}>
              Settings
            </button>
          )}
        </p>
      )}
      {pickError && <p className="error">{pickError}</p>}

      {!q && (
        <>
          {logging && <MealSearchList meals={data.savedMeals} foods={data.foods} query="" onPick={openMeal} />}
          <FoodList title="Recent" foods={recent} onPick={pickLibrary} />
          <FoodList title="Most used" foods={frequent} onPick={pickLibrary} />
          {recent.length === 0 && <p className="muted empty">Foods you log show up here.</p>}
        </>
      )}
      {q && (
        <div className="chips food-filters" role="radiogroup" aria-label="Show">
          {FOOD_FILTERS.map((f) => (
            <button type="button" key={f.id} role="radio" aria-checked={filter === f.id} className={`chip${filter === f.id ? ' on' : ''}`} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      )}
      {q && result && (
        <>
          {mealsShown && <MealSearchList meals={data.savedMeals} foods={data.foods} query={q} onPick={openMeal} />}
          <FoodList title="Your foods" foods={yours} onPick={pickLibrary} />
          {show('whole') && <HitList title="Whole foods" hits={result.whole} loadingId={loadingId} onPick={pickUsda} />}
          {show('dish') && <HitList title="Dishes" hits={result.dishes} loadingId={loadingId} onPick={pickUsda} />}
          {show('branded') && <HitList title="Branded" hits={result.branded} loadingId={loadingId} onPick={pickUsda} />}
          {searching && <p className="muted small-text">Searching USDA…</p>}
          {!searching && failed && (
            <p className="muted small-text">
              {failed}{' '}
              <button className="text-link" onClick={() => setRetry((n) => n + 1)}>
                Try again
              </button>
            </p>
          )}
          {!searching && !mealsShown && yours.length + hits === 0 && !failed && result.note !== 'error' && <p className="muted empty">No matches.</p>}
        </>
      )}

      {!drink && (
        <div className="button-row food-add-actions">
          <button className="button secondary" onClick={() => openCreate(null)}>
            Create food
          </button>
          <button
            className="button secondary"
            onClick={() => {
              if (next) carry = next;
              navigate(savedMeal ? { name: 'savedMealEstimate', id: String(savedMeal.id) } : { name: 'estimate', meal: next?.meal ?? meal });
            }}
          >
            Quick estimate
          </button>
          {logging && <PasteFromClaudeButton onText={setPasted} />}
        </div>
      )}
    </main>
  );
}

function FoodList({ title, foods, onPick }: { title: string; foods: Food[]; onPick: (f: Food) => void }) {
  if (!foods.length) return null;
  return (
    <>
      <h2>{title}</h2>
      <section className="card small">
        <ul className="result-list">
          {foods.map((f) => (
            <li key={f.id}>
              <button className="result" onClick={() => onPick(f)}>
                <span className="clamp-2">{foodLabel(f)}</span>
                <span className="muted small-text block clamp-2">{foodLine(f)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function HitList(props: { title: string; hits: UsdaHit[]; loadingId: number | null; onPick: (h: UsdaHit) => void }) {
  if (!props.hits.length) return null;
  return (
    <>
      <h2>{props.title}</h2>
      <section className="card small">
        <ul className="result-list">
          {props.hits.map((h) => (
            <li key={h.fdcId}>
              <button className="result" disabled={props.loadingId != null} onClick={() => props.onPick(h)}>
                <span className="clamp-2">{h.name}</span>
                <span className="muted small-text block clamp-2">
                  {props.loadingId === h.fdcId ? 'Loading…' : [h.dataType === DISH_TYPE ? 'Dish' : h.brand, h.detail].filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** One serving of the drink: amount × portion of the food, and the caffeine in it (D65). */
function DrinkLinkForm({ drink, food, onSaved }: { drink: Drink; food: FoodInput; onSaved: (v: { portion: Portion; amount: number }, mg: number) => Promise<void> }) {
  const same = drink.foodLink && (food as Food).id === drink.foodLink.foodId ? drink.foodLink : null;
  const start = defaultPortion(food);
  const [mg, setMg] = useState(String(same?.mg ?? drink.mg));
  const mgValue = parseAmount(mg);
  return (
    <>
      <label className="field">
        <span className="label">mg caffeine in this serving</span>
        <input className="text big-input" inputMode="decimal" value={mg} onChange={(e) => setMg(e.target.value)} />
      </label>
      {mgValue == null && <p className="error small-text">Type the caffeine in one serving (mg).</p>}
      <p className="muted small-text">One serving of {drink.name} is:</p>
      <AmountForm
        food={food}
        initial={{ portionLabel: same?.portionLabel ?? start.portion.label, amount: same?.amount ?? start.amount, meal: null, when: defaultWhen(null) }}
        saveLabel="Link"
        noMealTime
        onSave={async (v) => {
          if (mgValue == null) return;
          await onSaved(v, mgValue);
        }}
      />
    </>
  );
}

/** The amount step of a new entry (where it starts: newEntryStart). */
function AmountFormFor(props: { food: FoodInput; meal: Meal | null; day?: string; carried: When | null; logs: FoodLog[]; onSaved: (v: AmountValues) => Promise<void> }) {
  const start = defaultPortion(props.food);
  const [initial] = useState(() => newEntryStart(props));
  return (
    <AmountForm
      food={props.food}
      initial={{ ...initial, portionLabel: start.portion.label, amount: start.amount }}
      mealTime={initial.mealTime}
      saveLabel="Add"
      onSave={props.onSaved}
    />
  );
}

/** After saving (D71): stay here with what was added, "Add another to Dinner" and "Done". */
function AddedCard({ text, meal, onAnother, onDone = () => goBack() }: { text: string; meal: Meal; onAnother: () => void; onDone?: () => void }) {
  return (
    <section className="card added-card" role="status">
      <p className="added-text">
        <span className="added-check" aria-hidden>
          ✓
        </span>{' '}
        {text}
      </p>
      <button className="button primary" onClick={onAnother}>
        Add another to {MEAL_LABEL[meal]}
      </button>
      <button className="button secondary" onClick={onDone}>
        Done
      </button>
    </section>
  );
}

// ---------------------------------------------------------------- edit an entry
export function FoodEntryScreen({ id }: { id: string }) {
  const toast = useToast();
  const [state, setState] = useState<{ log: FoodLog; food: Food | null; caffeine: CaffeineEntry | null } | null | 'missing'>(null);
  useEffect(() => {
    (async () => {
      const log = await db.foodLogs.get(Number(id));
      if (!log) return setState('missing');
      const caffeine = log.caffeineEntryId != null ? ((await db.caffeineEntries.get(log.caffeineEntryId)) ?? null) : null;
      setState({ log, food: log.foodId != null ? ((await db.foods.get(log.foodId)) ?? null) : null, caffeine });
    })();
  }, [id]);
  if (state === null) return <main />;
  if (state === 'missing')
    return (
      <main>
        <BackBar title="Food entry" />
        <p className="muted">This entry no longer exists.</p>
      </main>
    );
  const { log, food, caffeine } = state;
  const base = snapshotFood(log, food);
  const label = logLabel(log, food ? [food] : []);
  const original = food ? food.name : log.foodName;
  return (
    <main>
      <BackBar title={label} />
      {label !== original && <p className="muted small-text clamp-2">Original name: {original}</p>}
      <p className="muted small-text">
        {log.source === 'Claude estimate' && 'Claude estimate · '}
        {amountLabel(log)} · logged {MEAL_LABEL[log.meal]}. Changes use this entry's own numbers.
      </p>
      {caffeine && (
        <p className="muted small-text">
          <span className="tag linked">☕ {Math.round(caffeine.mg)} mg</span> Logged with {caffeineName(caffeine)} on the Caffeine card, which counts its caffeine.
          Changing the amount or time here changes that log too; deleting deletes both.
        </p>
      )}
      <RenameField
        value={food ? food.displayName ?? '' : log.displayName ?? ''}
        placeholder={original}
        hint={food ? 'Renames this food everywhere, past entries too (their numbers stay the same).' : 'Renames this entry.'}
        onSave={async (name) => {
          await renameEntry(db, log, name);
          setState({ caffeine, log: { ...log, displayName: food ? log.displayName : name.trim() || null }, food: food ? { ...food, displayName: name.trim() || null } : null });
          toast(name.trim() ? `Renamed to ${name.trim()}` : 'Name reset');
        }}
      />
      <section className="card">
        <AmountForm
          food={base}
          initial={{ portionLabel: log.portionLabel, amount: log.amount, meal: log.meal, when: { date: log.date, time: hhmmOf(log.at) } }}
          saveLabel="Save"
          onSave={async (v) => {
            const vals = entryValues(base, v.portion, v.amount);
            if (!vals) return;
            const before = { log: { ...log }, ...(caffeine ? { caffeine: { ...caffeine } } : {}) };
            await updateLog(db, log.id!, { ...vals, meal: v.meal, at: whenIso(v.when) });
            if (v.when.date !== log.date) toast(`Moved ${label} to ${dayText(v.when.date)}${caffeine ? ' with its caffeine log' : ''}`, () => restoreLog(db, before));
            else toast(`Saved ${label}`, () => restoreLog(db, before));
            goBack();
          }}
        >
          <button
            type="button"
            className="button danger-text"
            onClick={async () => {
              const row = await deleteLog(db, log.id!);
              if (row) toast(`Deleted ${label}${row.caffeine ? ' and its caffeine log' : ''}`, () => restoreLog(db, row));
              goBack();
            }}
          >
            Delete entry
          </button>
        </AmountForm>
      </section>
    </main>
  );
}

/** "Rename" (D61): a short display name; blank = back to the original name. */
function RenameField({ value, placeholder, hint, onSave }: { value: string; placeholder: string; hint: string; onSave: (name: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  if (!open)
    return (
      <button className="text-link" onClick={() => setOpen(true)}>
        Rename
      </button>
    );
  return (
    <div className="rename">
      <label className="field">
        <span className="label">Display name</span>
        <input className="text" value={text} placeholder={placeholder} autoFocus onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="muted small-text">{hint} Leave blank to use the original name.</p>
      <div className="button-row">
        <button
          className="button primary small"
          onClick={async () => {
            await onSave(text);
            setOpen(false);
          }}
        >
          Save name
        </button>
        <button
          className="button secondary small"
          onClick={() => {
            setText(value);
            setOpen(false);
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- create / edit your own food
const FACTS: { key: string; label: string }[] = [
  { key: 'energy_kcal', label: 'Calories' },
  { key: 'fat', label: 'Fat (g)' },
  { key: 'sat_fat', label: 'Saturated fat (g)' },
  { key: 'trans_fat', label: 'Trans fat (g)' },
  { key: 'cholesterol', label: 'Cholesterol (mg)' },
  { key: 'sodium', label: 'Sodium (mg)' },
  { key: 'carbs', label: 'Carbs (g)' },
  { key: 'fiber', label: 'Fiber (g)' },
  { key: 'sugars', label: 'Total sugars (g)' },
  { key: 'added_sugars', label: 'Added sugars (g)' },
  { key: 'protein', label: 'Protein (g)' },
];

/** 0 is a real value on a label ("0 g trans fat"); blank = unknown. */
const zeroOrMore = (s: string): number | null => (/^\s*0*[.,]?0*\s*$/.test(s) && /0/.test(s) ? 0 : parseAmount(s));
const valid = (s: string) => s.trim() === '' || zeroOrMore(s) != null;
const fieldText = (v: number | undefined) => (v == null ? '' : String(Math.round(v * 1000) / 1000));

export function CustomFoodScreen({ id, forDrink }: { id: string; forDrink?: string }) {
  const toast = useToast();
  const isNew = id === 'new';
  const [food, setFood] = useState<Food | null | 'missing'>(null);
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [serving, setServing] = useState('1 serving');
  const [servingGrams, setServingGrams] = useState('');
  const [facts, setFacts] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<string[]>([]); // micro keys shown
  const [adding, setAdding] = useState(false);
  const [barcode, setBarcode] = useState<string | null>(null);
  const [servingMl, setServingMl] = useState<number | null>(null);
  /** Opened from Add food: after Save, its amount step opens with this food. */
  const [fromAdd, setFromAdd] = useState(false);
  /** Reviewing a USDA / Open Food Facts result (D68): saved with its source and id. */
  const [origin, setOrigin] = useState<FoodDraft['origin']>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [reader, setReader] = useState<NutritionStart | null>(null);
  const loaded = useRef(false);

  const fill = (v: LabelValues) => {
    if (v.servingLabel) setServing(v.servingLabel);
    if (v.servingGrams != null) setServingGrams(fieldText(v.servingGrams));
    if (v.servingMl != null) setServingMl(v.servingMl);
    setFacts((f) => ({ ...f, ...Object.fromEntries(Object.entries(v.nutrients).map(([k, n]) => [k, fieldText(n)])) }));
    setExtra((e) => [...e, ...MICROS.filter((m) => v.nutrients[m.key] != null && !e.includes(m.key)).map((m) => m.key)]);
  };

  // Opened from Add food: maybe a barcode result to review, or a barcode with a label to read.
  useEffect(() => {
    if (!isNew || !pendingCreate) return;
    const start = pendingCreate.draft;
    pendingCreate = null;
    setFromAdd(true);
    if (!start) return;
    const d = start.draft;
    setName(d.name);
    setBrand(d.brand);
    setBarcode(d.barcode);
    setOrigin(d.origin);
    setNotes(d.notes);
    fill({ servingLabel: d.servingLabel, servingGrams: d.servingGrams, servingMl: d.servingMl, nutrients: d.nutrients });
    if (start.label) setReader(start.label);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew]);

  useEffect(() => {
    if (isNew || loaded.current) return;
    loaded.current = true;
    db.foods.get(Number(id)).then((f) => {
      if (!f || !isEditableFood(f)) return setFood('missing');
      setFood(f);
      setName(f.name);
      setBrand(f.brand ?? '');
      const s = f.portions.find((p) => p.servings === 1);
      setServing(s?.label ?? '1 serving');
      setServingGrams(f.servingGrams ? fieldText(f.servingGrams) : '');
      setFacts(Object.fromEntries(Object.entries(f.nutrients).map(([k, v]) => [k, fieldText(v)])));
      setExtra(MICROS.filter((m) => f.nutrients[m.key] != null).map((m) => m.key));
      setBarcode(f.barcode);
      const fl = f.portions.find((p) => p.label === 'fl oz' && p.servings);
      setServingMl(!f.servingGrams && fl?.servings ? Math.round((ML_PER_FL_OZ / fl.servings) * 10) / 10 : null);
    });
  }, [id, isNew]);

  if (food === 'missing')
    return (
      <main>
        <BackBar title="My food" />
        <p className="muted">This food can't be edited here.</p>
      </main>
    );

  const grams = servingGrams.trim() === '' ? null : parseAmount(servingGrams);
  const allKeys = [...FACTS.map((f) => f.key), ...extra];
  const ok = name.trim() !== '' && (servingGrams.trim() === '' || grams != null) && allKeys.every((k) => valid(facts[k] ?? ''));

  const save = async () => {
    const nutrients: Nutrients = {};
    for (const k of allKeys) {
      const v = (facts[k] ?? '').trim() === '' ? null : zeroOrMore(facts[k]);
      if (v != null) nutrients[k] = v;
    }
    const label = serving.trim() || '1 serving';
    const usda = origin?.source === 'USDA';
    const data: FoodData = {
      name: name.trim(),
      brand: brand.trim() || null,
      kind: food ? food.kind : usda ? 'usda' : 'custom',
      fdcId: food ? food.fdcId : (origin?.fdcId ?? null),
      usdaDataType: food ? food.usdaDataType : (origin?.usdaDataType ?? null),
      basis: 'perServing',
      servingGrams: grams,
      nutrients,
      portions: servingPortions(label, grams, servingMl),
      barcode,
      source: food ? food.source : (origin?.source ?? 'manual'),
    };
    const savedId = await saveCustomFood(db, isNew ? null : Number(id), data);
    if (isNew && forDrink) pendingLinkPick = { drinkId: Number(forDrink), foodId: savedId };
    else if (isNew && fromAdd) pendingPick = { foodId: savedId };
    toast(isNew ? `Saved ${data.name} to your foods` : `Saved ${data.name}. Past entries keep their numbers.`);
    goBack();
  };

  const remaining = MICROS.filter((m) => !extra.includes(m.key));
  const pasteLabel = async () => {
    let text: string | null = null;
    try {
      text = (await navigator.clipboard.readText()) || null;
    } catch {
      text = null;
    }
    setReader({ start: 'paste', text });
  };
  return (
    <main>
      <BackBar title={origin ? 'Check the food' : isNew ? 'Create food' : 'Edit food'} />
      {reader && (
        <NutritionLabelReader
          start={reader}
          onClose={() => setReader(null)}
          onUse={(v) => {
            fill(v);
            setReader(null);
            toast(`Filled ${Object.keys(v.nutrients).length} values from the label. Check them, then save.`);
          }}
        />
      )}
      {origin && (
        <>
          <p className="source-line small-text">
            From {origin.source}: <strong>{origin.product}</strong>
          </p>
          <p className="muted small-text">Check it against your package and fix anything that's off. Nothing is saved until you save.</p>
          {notes.map((n) => (
            <p key={n} className="muted small-text">
              {n}
            </p>
          ))}
        </>
      )}
      {barcode && (
        <p className="muted small-text">
          Barcode {formatBarcode(barcode)}
          {!origin && (
            <>
              {' · '}
              <button className="text-link" onClick={() => setBarcode(null)}>
                Remove
              </button>
            </>
          )}
        </p>
      )}
      <div className="button-row label-buttons">
        <PhotoInput className="button secondary small" onPhoto={(file) => setReader({ start: 'scan', file })}>
          Scan label
        </PhotoInput>
        <button className="button secondary small" onClick={pasteLabel}>
          Paste from label
        </button>
      </div>
      <section className="card">
        <label className="field">
          <span className="label">Name</span>
          <input className="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Protein bar" />
        </label>
        <label className="field">
          <span className="label">Brand (optional)</span>
          <input className="text" value={brand} onChange={(e) => setBrand(e.target.value)} />
        </label>
        <div className="field-row">
          <label className="field">
            <span className="label">Serving</span>
            <input className="text" value={serving} onChange={(e) => setServing(e.target.value)} placeholder="1 bar" />
          </label>
          <label className="field">
            <span className="label">Serving grams (optional)</span>
            <input className="text" inputMode="decimal" value={servingGrams} onChange={(e) => setServingGrams(e.target.value)} />
          </label>
        </div>
      </section>
      <h2>Nutrition Facts per serving</h2>
      <section className="card">
        <p className="muted small-text">Leave a field blank if the label doesn't say.</p>
        <div className="facts-grid">
          {FACTS.map((f) => (
            <FactField key={f.key} label={f.label} value={facts[f.key] ?? ''} onChange={(v) => setFacts({ ...facts, [f.key]: v })} />
          ))}
          {extra.map((k) => {
            const m = MICROS.find((x) => x.key === k)!;
            return <FactField key={k} label={`${m.name} (${m.unit})`} value={facts[k] ?? ''} onChange={(v) => setFacts({ ...facts, [k]: v })} />;
          })}
        </div>
        {adding ? (
          <label className="field">
            <span className="label">Add a nutrient</span>
            <select
              className="text"
              value=""
              onChange={(e) => {
                if (e.target.value) setExtra([...extra, e.target.value]);
                setAdding(false);
              }}
            >
              <option value="">Choose…</option>
              {remaining.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name} ({m.unit})
                </option>
              ))}
            </select>
          </label>
        ) : (
          remaining.length > 0 && (
            <button type="button" className="text-link" onClick={() => setAdding(true)}>
              + more nutrients
            </button>
          )
        )}
      </section>
      <button className="button primary" disabled={!ok} onClick={save}>
        {!isNew ? 'Save changes' : forDrink ? 'Save food' : fromAdd ? 'Save and add' : 'Save food'}
      </button>
    </main>
  );
}

function FactField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className={`field${valid(value) ? '' : ' invalid'}`}>
      <span className="label">{label}</span>
      <input className="text" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

// ---------------------------------------------------------------- Quick estimate
const ESTIMATE_FIELDS = [
  { key: 'energy_kcal', label: 'Calories' },
  { key: 'carbs', label: 'Carbs (g)' },
  { key: 'protein', label: 'Protein (g)' },
  { key: 'fat', label: 'Fat (g)' },
  { key: 'fiber', label: 'Fiber (g)' },
];

/** Quick estimate as an item of a saved meal (D72): just a name and numbers. */
export function MealEstimateScreen({ id }: { id: string }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const { nutrients, allValid } = estimateNutrients(vals);
  const ok = allValid && (name.trim() !== '' || Object.keys(nutrients).length > 0);
  return (
    <main>
      <BackBar title="Quick estimate" />
      <p className="muted small-text">An item for this saved meal: your best guess. Any number can stay blank.</p>
      <section className="card">
        <label className="field">
          <span className="label">What is it?</span>
          <input className="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Side salad" />
        </label>
        <div className="facts-grid">
          {ESTIMATE_FIELDS.map((f) => (
            <FactField key={f.key} label={f.label} value={vals[f.key] ?? ''} onChange={(v) => setVals({ ...vals, [f.key]: v })} />
          ))}
        </div>
        <button
          className="button primary"
          disabled={!ok}
          onClick={async () => {
            const item = estimateItem(name, nutrients);
            await addMealItem(db, Number(id), item);
            toast(`Added ${item.name} to the meal`, () => removeMealItem(db, Number(id), item.id));
            // Past the search, back to the saved meal.
            if (history.state?.phred) history.go(-2);
            else goBack();
          }}
        >
          Add to meal
        </button>
      </section>
    </main>
  );
}

function estimateNutrients(vals: Record<string, string>): { nutrients: Nutrients; allValid: boolean } {
  const nutrients: Nutrients = {};
  for (const f of ESTIMATE_FIELDS) {
    const v = (vals[f.key] ?? '').trim() === '' ? null : zeroOrMore(vals[f.key]);
    if (v != null) nutrients[f.key] = v;
  }
  return { nutrients, allValid: ESTIMATE_FIELDS.every((f) => valid(vals[f.key] ?? '')) };
}

export function EstimateScreen({ meal: routeMeal, day }: { meal?: Meal; day?: string }) {
  const toast = useToast();
  const data = useFood(db, 0, day);
  const [name, setName] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  // "Add another" from Add food carries its meal, date and time (D71).
  const [carried] = useState(() => {
    const c = carry;
    carry = null;
    return c;
  });
  const [start] = useState(() => (carried ? { ...carried.when, lateNight: false } : defaultWhen(day)));
  const [when, setWhen] = useState<When>({ date: start.date, time: start.time });
  const [meal, setMeal] = useState<Meal>(carried?.meal ?? routeMeal ?? mealForTime(start.time));
  const [touched, setTouched] = useState(carried != null || routeMeal != null);
  const [timeTouched, setTimeTouched] = useState(carried != null);
  const [save, setSave] = useState(false);
  const [added, setAdded] = useState<{ text: string; meal: Meal; when: When } | null>(null);
  const [pasted, setPasted] = useState<string | null>(null);
  // D69: a meal that already has entries that day starts at its latest time (once the day's logs are loaded).
  const applied = useRef(false);
  useEffect(() => {
    if (!data || applied.current || timeTouched) return;
    applied.current = true;
    const t = latestMealTime(data.logs, when.date, meal);
    if (t) {
      setWhen({ ...when, time: t });
      setTouched(true);
    }
  }, [data, timeTouched, when, meal]);

  if (added)
    return (
      <main>
        <BackBar title="Quick estimate" />
        <AddedCard
          text={added.text}
          meal={added.meal}
          onAnother={() => {
            carry = { meal: added.meal, when: added.when };
            goBack(); // Add food, which picks up the meal, date and time
          }}
          // Done: past Add food, back to where "+ Add" was tapped.
          onDone={() => (history.state?.phred ? history.go(-2) : goBack())}
        />
      </main>
    );

  if (pasted != null && data)
    return (
      <ClaudePasteFlow
        text={pasted}
        logs={data.logs}
        meal={carried?.meal ?? routeMeal ?? null}
        day={day}
        carried={carried?.when ?? null}
        backTo="Quick estimate"
        onBack={() => setPasted(null)}
        onAdded={(title, m, w) => setAdded({ text: `Added ${title} to ${MEAL_LABEL[m]}${onDay(w.date)}`, meal: m, when: w })}
      />
    );

  const { nutrients, allValid } = estimateNutrients(vals);
  const ok = allValid && whenProblem(when) == null && (name.trim() !== '' || Object.keys(nutrients).length > 0);

  return (
    <main>
      <BackBar title="Quick estimate" />
      <p className="muted small-text">For eating out: your best guess. Any number can stay blank.</p>
      <div className="button-row label-buttons">
        <PasteFromClaudeButton small onText={setPasted} />
      </div>
      <section className="card">
        <label className="field">
          <span className="label">What was it?</span>
          <input className="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Burrito bowl" />
        </label>
        <div className="facts-grid">
          {ESTIMATE_FIELDS.map((f) => (
            <FactField key={f.key} label={f.label} value={vals[f.key] ?? ''} onChange={(v) => setVals({ ...vals, [f.key]: v })} />
          ))}
        </div>
        <span className="label">Meal</span>
        <MealPicker
          meal={meal}
          onChange={(m) => {
            setMeal(m);
            setTouched(true);
            if (!timeTouched && data) setWhen({ ...when, time: latestMealTime(data.logs, when.date, m) ?? start.time });
          }}
        />
        <WhenField
          value={when}
          lateNight={start.lateNight}
          onChange={(w) => {
            if (w.time !== when.time) setTimeTouched(true);
            setWhen(w);
            if (!touched && /^\d{2}:\d{2}$/.test(w.time)) setMeal(mealForTime(w.time));
          }}
        />
        <label className="toggle">
          <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
          <span>Save to my foods</span>
        </label>
        <button
          className="button primary"
          disabled={!ok}
          onClick={async () => {
            const r = await logEstimate(db, { name, nutrients, meal, at: whenIso(when), saveToLibrary: save });
            const label = name.trim() || 'Estimate';
            const text = `Added ${label} to ${MEAL_LABEL[meal]}${onDay(when.date)}`;
            toast(text, async () => {
              if (r.foodId != null) await undoLogFood(db, r as Parameters<typeof undoLogFood>[1]);
              else await deleteLog(db, r.logId);
            });
            setAdded({ text, meal, when });
          }}
        >
          Add
        </button>
      </section>
    </main>
  );
}

// ---------------------------------------------------------------- Food library
export function FoodLibrary() {
  const data = useFood(db);
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [used, setUsed] = useState<Set<number> | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  useEffect(() => {
    const load = () => usedFoodIds(db).then(setUsed);
    load();
    window.addEventListener(FOOD_EVENT, load);
    return () => window.removeEventListener(FOOD_EVENT, load);
  }, []);

  if (!data || !used) return <main />;
  const words = query.trim();
  const all = [...data.foods].sort((a, b) => foodLabel(a).localeCompare(foodLabel(b)));
  const matches = (f: Food) => !words || searchLibrary([{ ...f, hidden: false }], words).length > 0;
  const visible = all.filter((f) => !f.hidden && matches(f));
  const hidden = all.filter((f) => f.hidden && matches(f));

  const inMeals = (f: Food) => data.savedMeals.filter((m) => m.items.some((i) => i.foodId === f.id)).map((m) => m.name);

  const row = (f: Food) => {
    const inUse = !canDeleteFood(f.id!, [...used].map((foodId) => ({ foodId })));
    return (
      <li key={f.id}>
        <button className="result" onClick={() => setOpen(open === f.id ? null : f.id!)} aria-expanded={open === f.id}>
          <span className="clamp-2">
            {foodLabel(f)} {f.hidden && <span className="tag hidden-tag">Hidden</span>}
          </span>
          <span className="muted small-text block clamp-2">{foodLine(f)}</span>
        </button>
        {open === f.id && (
          <div className="library-actions">
            {f.displayName?.trim() && <p className="small-text">{f.name}</p>}
            <RenameField
              value={f.displayName ?? ''}
              placeholder={f.name}
              hint="Shown everywhere instead of the full name, past entries too."
              onSave={async (name) => {
                const before = f.displayName ?? '';
                await setFoodDisplayName(db, f.id!, name);
                toast(name.trim() ? `Renamed to ${name.trim()}` : 'Name reset', () => setFoodDisplayName(db, f.id!, before));
              }}
            />
            <NutrientPreview n={f.nutrients} />
            <p className="muted small-text">{f.basis === 'per100g' ? 'Per 100 g.' : 'Per serving.'} Used {f.useCount} {f.useCount === 1 ? 'time' : 'times'}.</p>
            {confirm === f.id ? (
              <div className="confirm-box">
                <p>Delete {foodLabel(f)} from your foods?</p>
                {inMeals(f).length > 0 && <p className="small-text">It's in your saved {inMeals(f).length === 1 ? 'meal' : 'meals'} {inMeals(f).join(', ')}, and will show there as "Missing food".</p>}
                <div className="button-row">
                  <button
                    className="button destructive small"
                    onClick={async () => {
                      setConfirm(null);
                      try {
                        const row = await deleteFood(db, f.id!);
                        if (row) toast(`Deleted ${foodLabel(f)}`, () => restoreFood(db, row));
                      } catch (err) {
                        toast(err instanceof FoodInUseError ? err.message : String(err));
                      }
                    }}
                  >
                    Delete
                  </button>
                  <button className="button secondary small" onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="button-row">
                {isEditableFood(f) && (
                  <button className="button secondary small" onClick={() => navigate({ name: 'customFood', id: String(f.id) })}>
                    Edit
                  </button>
                )}
                <button
                  className="button secondary small"
                  onClick={async () => {
                    await setFoodHidden(db, f.id!, !f.hidden);
                    toast(f.hidden ? `${foodLabel(f)} is back in search` : `Hid ${foodLabel(f)}`, () => setFoodHidden(db, f.id!, f.hidden));
                  }}
                >
                  {f.hidden ? 'Unhide' : 'Hide'}
                </button>
                {inUse ? (
                  <span className="muted small-text">In your log: hide it instead of deleting.</span>
                ) : (
                  <button className="button danger-text small" onClick={() => setConfirm(f.id!)}>
                    Delete
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <main>
      <BackBar title="Food library" />
      <input className="text search-input" type="search" placeholder="Search your foods" value={query} onChange={(e) => setQuery(e.target.value)} />
      <button className="button secondary" onClick={() => navigate({ name: 'customFood', id: 'new' })}>
        Create food
      </button>
      {all.length === 0 && <p className="muted empty">Nothing yet. Foods you log or create show up here.</p>}
      {visible.length > 0 && (
        <section className="card small">
          <ul className="result-list">{visible.map(row)}</ul>
        </section>
      )}
      {hidden.length > 0 && (
        <>
          <button className="text-link" onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? 'Hide hidden foods' : `Show hidden foods (${hidden.length})`}
          </button>
          {showHidden && (
            <section className="card small">
              <ul className="result-list">{hidden.map(row)}</ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}
