import { useEffect, useState } from 'react';
import { db, type Drink, type Food } from '../db';
import { amountText, foodLabel } from '../food/food';
import { formatBarcode } from '../barcode/barcode';
import { navigate } from '../router';
import { linkProblem } from '../logging/drinkLink';
import { activeAt, bedtimeOn, isLate, usualBedtimeMinutes, HALF_LIFE_HOURS } from '../logging/caffeine';
import { clock12, dayOf } from '../logging/day';
import { dayText, onDay } from '../logging/when';
import { deleteCaffeine, deleteDrink, displayName, editDrink, parseAmount, restoreCaffeine, setDrinkBarcode, setDrinkLink, updateCaffeine } from '../logging/store';
import { caffeineDay, cutoffLabel, fmt } from '../logging/summary';
import { useLogs, type LogsData } from '../logging/useLogs';
import { isoWithOffset } from '../util/time';
import { useToast } from '../ui/Toast';
import { AddCaffeineButton } from './AddSheets';
import { BackBar } from './BackBar';
import { Bar, CAP_COLOR } from './LogCards';
import { EditGoalLink, EntryRow, HistoryBars, NumberField, Section } from './logParts';

/** `day`: the Food tab's day (D70); default today. */
export function CaffeineDetail({ version, day }: { version: number; day?: string }) {
  const data = useLogs(version, day);
  if (!data) return <main />;
  return <CaffeineScreen data={data} />;
}

function CaffeineScreen({ data }: { data: LogsData }) {
  const toast = useToast();
  const { day: today } = data; // the day shown (today, or the Food tab's past day)
  const isToday = today === data.today;
  const c = caffeineDay(today, data.caffeine, data.goals);
  const bedMin = usualBedtimeMinutes(data.nights);
  const bedtime = bedMin == null ? null : bedtimeOn(today, bedMin);
  const active = bedtime ? activeAt(c.entries, bedtime) : null;

  return (
    <main>
      <BackBar title="Caffeine" />
      <section className="card">
        <div className="log-value big">
          {fmt(c.totalMg)} <span className="unit">/ {c.capMg} mg {isToday ? 'today' : dayText(today, data.today)}</span>
          {c.late && <span className="tag late">Late</span>}
        </div>
        <Bar value={c.totalMg} max={c.capMg} color={CAP_COLOR[c.status]} />
        <div className="goal-line">
          <span className="muted small-text">
            {c.last ? `Last ${clock12(c.last)}` : isToday ? 'None today' : 'None'} · late after {cutoffLabel(c.cutoff)}
          </span>
          <EditGoalLink />
        </div>
        <AddCaffeineButton data={data} className="button primary" />
        <div className="estimate">
          {bedtime && active != null ? (
            <>
              <strong>≈ {Math.round(active)} mg still active at bedtime (estimate)</strong>
              <div className="muted small-text">
                Rough estimate only: assumes a {HALF_LIFE_HOURS}-hour half-life and a bedtime of about{' '}
                {clock12(isoWithOffset(bedtime))} (your usual sleep start over the last 14 nights COROS recorded).
              </div>
            </>
          ) : (
            <div className="muted small-text">The bedtime estimate needs COROS sleep data.</div>
          )}
        </div>
      </section>

      <Section title={dayText(today, data.today)}>
        {c.entries.length === 0 && <p className="muted">Nothing logged yet.</p>}
        <ul className="entries">
          {c.entries.map((e) => (
            <EntryRow
              key={e.id}
              time={e.time}
              date={e.date}
              amount={e.mg}
              unit="mg"
              name={displayName(e)}
              late={isLate(e, c.cutoff)}
              marker={e.foodLogId != null ? '+ food' : undefined}
              onSave={async (mg, time) => {
                const before = { entry: { ...e }, foodLog: e.foodLogId != null ? await db.foodLogs.get(e.foodLogId) : undefined };
                await updateCaffeine(db, e.id!, mg, time);
                toast(`Saved ${displayName(e)}${onDay(dayOf(time))}${before.foodLog ? ' and its food entry' : ''}`, () => restoreCaffeine(db, before));
              }}
              onDelete={async () => {
                const removed = await deleteCaffeine(db, e.id!);
                if (removed) toast(`Deleted ${displayName(e)}${removed.foodLog ? ' and its food entry' : ''}`, () => restoreCaffeine(db, removed));
              }}
            />
          ))}
        </ul>
      </Section>

      <Section title="Last 14 days">
        <HistoryBars
          unit="mg, total vs cap"
          rows={data.dates.map((date) => {
            const d = caffeineDay(date, data.caffeine, data.goals);
            return { date, total: d.totalMg, target: d.capMg, color: CAP_COLOR[d.status] };
          })}
        />
      </Section>

      <Section title="Drinks you've used">
        {data.drinks.length === 0 ? (
          <p className="muted small-text">Drinks you log with a name show up here, and in the Add form's suggestions.</p>
        ) : (
          <ul className="drinks">
            {data.drinks.map((d) => (
              <DrinkRow key={d.id} drink={d} />
            ))}
          </ul>
        )}
      </Section>
    </main>
  );
}

/** The food a drink is linked to (D65): undefined while loading, null when it was deleted. */
function useLinkedFood(drink: Drink): Food | null | undefined {
  const [food, setFood] = useState<Food | null | undefined>(undefined);
  const id = drink.foodLink?.foodId;
  useEffect(() => {
    if (id == null) return setFood(null);
    db.foods.get(id).then((f) => setFood(f ?? null));
  }, [id]);
  return food;
}

/** Tap to rename, change the default mg, fl oz, "Counts toward water", link nutrition (D65), or delete. */
function DrinkRow({ drink }: { drink: Drink }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(drink.name);
  const [mg, setMg] = useState(String(drink.mg));
  const [oz, setOz] = useState(drink.oz == null ? '' : String(drink.oz));
  const [water, setWater] = useState(drink.countsAsWater);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const food = useLinkedFood(drink);
  const mgValue = parseAmount(mg);
  const ozValue = oz.trim() === '' ? null : parseAmount(oz);
  const ozOk = oz.trim() === '' || ozValue != null;
  const link = drink.foodLink;
  const problem = food === undefined ? null : linkProblem(link, food);
  const servingText = link && food ? `${amountText(link.amount, link.portionLabel)} = ${fmt(link.mg)} mg caffeine` : null;
  const linkText = link && food ? `Nutrition: linked to ${foodLabel(food)}` : link && food === null ? 'Nutrition: the linked food was deleted' : null;

  if (!editing)
    return (
      <li>
        <button
          className="entry"
          onClick={() => {
            setName(drink.name);
            setMg(String(drink.mg));
            setOz(drink.oz == null ? '' : String(drink.oz));
            setWater(drink.countsAsWater);
            setError(null);
            setConfirmDelete(false);
            setEditing(true);
          }}
        >
          <span className="drink-main">
            <span>{drink.name}</span>
            <span className="muted small-text">
              {[drink.brand, `${fmt(drink.mg)} mg`, drink.oz != null && `${fmt(drink.oz)} fl oz`, drink.countsAsWater && 'counts as water', `logged ${drink.uses}×`]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {linkText && <span className="muted small-text clamp-2">{linkText}</span>}
            {servingText && <span className="muted small-text">{servingText}</span>}
            {problem && <span className="warn small-text">{problem}</span>}
          </span>
        </button>
      </li>
    );

  return (
    <li className="drink-form">
      <label className="field">
        <span className="label">Name</span>
        <input className="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <NumberField label="Default mg" value={mg} onChange={setMg} />
      <label className="field">
        <span className="label">fl oz (optional)</span>
        <input className="text" inputMode="decimal" value={oz} onChange={(e) => setOz(e.target.value)} />
      </label>
      <label className="toggle">
        <input type="checkbox" checked={water && ozValue != null} disabled={ozValue == null} onChange={(e) => setWater(e.target.checked)} />
        <span>Counts toward water{ozValue == null ? ' (enter fl oz)' : ''}</span>
      </label>
      <div className="drink-link">
        <span className="label">Nutrition</span>
        <span className="small-text clamp-2">{linkText ?? 'Not linked: only caffeine is logged.'}</span>
        {servingText && <span className="muted small-text">{servingText}</span>}
        {problem && <span className="warn small-text">{problem}</span>}
        <div className="button-row">
          <button className="button secondary small" onClick={() => navigate({ name: 'drinkLink', id: String(drink.id) })}>
            {link ? 'Change' : 'Link to a food'}
          </button>
          {link && (
            <button
              className="button secondary small"
              onClick={async () => {
                const old = await setDrinkLink(db, drink.id!, null);
                toast(`Unlinked ${drink.name}`, async () => {
                  await setDrinkLink(db, drink.id!, old);
                });
              }}
            >
              Unlink
            </button>
          )}
        </div>
      </div>
      {drink.barcode && (
        <p className="muted small-text">
          Barcode {formatBarcode(drink.barcode)} ·{' '}
          <button
            className="text-link"
            onClick={async () => {
              const old = await setDrinkBarcode(db, drink.id!, null);
              toast(`Removed the barcode from ${drink.name}`, async () => {
                await setDrinkBarcode(db, drink.id!, old);
              });
            }}
          >
            Remove
          </button>
        </p>
      )}
      {error && <p className="error small-text">{error}</p>}
      {confirmDelete ? (
        <div className="confirm">
          <p className="small-text">Remove "{drink.name}" from this list? Entries you've logged stay.</p>
          <div className="button-row">
            <button className="button danger-text small" onClick={() => deleteDrink(db, drink.id!)}>
              Remove
            </button>
            <button className="button secondary small" onClick={() => setConfirmDelete(false)}>
              Keep
            </button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <button
            className="button primary small"
            disabled={mgValue == null || name.trim() === '' || !ozOk}
            onClick={async () => {
              const err = await editDrink(db, drink.id!, name, mgValue!, { oz: ozValue, countsAsWater: water });
              if (err) setError(err);
              else setEditing(false);
            }}
          >
            Save
          </button>
          <button className="button secondary small" onClick={() => setEditing(false)}>
            Cancel
          </button>
          <button className="button danger-text small" onClick={() => setConfirmDelete(true)}>
            Delete
          </button>
        </div>
      )}
    </li>
  );
}
