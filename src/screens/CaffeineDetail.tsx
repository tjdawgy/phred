import { useState } from 'react';
import { db, type Drink } from '../db';
import { activeAt, bedtimeOn, isLate, usualBedtimeMinutes, HALF_LIFE_HOURS } from '../logging/caffeine';
import { clock12 } from '../logging/day';
import { addCaffeine, deleteCaffeine, deleteDrink, displayName, editDrink, parseAmount, updateCaffeine } from '../logging/store';
import { caffeineDay, cutoffLabel, fmt } from '../logging/summary';
import { useLogs, type LogsData } from '../logging/useLogs';
import { isoWithOffset } from '../util/time';
import { useToast } from '../ui/Toast';
import { AddCaffeineButton } from './AddSheets';
import { BackBar } from './BackBar';
import { Bar, CAP_COLOR } from './LogCards';
import { EditGoalLink, EntryRow, HistoryBars, NumberField, Section } from './logParts';

export function CaffeineDetail({ version }: { version: number }) {
  const data = useLogs(version);
  if (!data) return <main />;
  return <CaffeineScreen data={data} />;
}

function CaffeineScreen({ data }: { data: LogsData }) {
  const toast = useToast();
  const { today } = data;
  const c = caffeineDay(today, data.caffeine, data.goals);
  const bedMin = usualBedtimeMinutes(data.nights);
  const bedtime = bedMin == null ? null : bedtimeOn(today, bedMin);
  const active = bedtime ? activeAt(c.entries, bedtime) : null;

  return (
    <main>
      <BackBar title="Caffeine" back="Today" />
      <section className="card">
        <div className="log-value big">
          {fmt(c.totalMg)} <span className="unit">/ {c.capMg} mg today</span>
          {c.late && <span className="tag late">Late</span>}
        </div>
        <Bar value={c.totalMg} max={c.capMg} color={CAP_COLOR[c.status]} />
        <div className="goal-line">
          <span className="muted small-text">
            {c.last ? `Last ${clock12(c.last)}` : 'None today'} · late after {cutoffLabel(c.cutoff)}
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

      <Section title="Today">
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
              onSave={(mg, time) => updateCaffeine(db, e.id!, mg, time)}
              onDelete={async () => {
                const { mg, time, drinkName, oz, countsAsWater } = e;
                await deleteCaffeine(db, e.id!);
                toast(`Deleted ${displayName(e)}`, async () => {
                  await addCaffeine(db, { mg, time, drinkName, oz, countsAsWater });
                });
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

/** Tap to rename, change the default mg, or delete. */
function DrinkRow({ drink }: { drink: Drink }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(drink.name);
  const [mg, setMg] = useState(String(drink.mg));
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mgValue = parseAmount(mg);

  if (!editing)
    return (
      <li>
        <button
          className="entry"
          onClick={() => {
            setName(drink.name);
            setMg(String(drink.mg));
            setError(null);
            setConfirmDelete(false);
            setEditing(true);
          }}
        >
          <span className="drink-main">
            <span>{drink.name}</span>
            <span className="muted small-text">
              {[`${fmt(drink.mg)} mg`, drink.oz != null && `${fmt(drink.oz)} fl oz`, drink.countsAsWater && 'counts as water', `logged ${drink.uses}×`]
                .filter(Boolean)
                .join(' · ')}
            </span>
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
            disabled={mgValue == null || name.trim() === ''}
            onClick={async () => {
              const err = await editDrink(db, drink.id!, name, mgValue!);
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
