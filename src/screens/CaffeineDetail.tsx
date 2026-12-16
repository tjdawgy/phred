import { useEffect, useState } from 'react';
import { db, type CaffeineTarget, type DrinkPreset } from '../db';
import { activeAt, bedtimeOn, isLate, usualBedtimeMinutes, HALF_LIFE_HOURS } from '../logging/caffeine';
import { atLocal, clock12 } from '../logging/day';
import { addCaffeine, deleteCaffeine, deleteDrink, moveDrink, saveDrink, saveTarget, updateCaffeine } from '../logging/store';
import { caffeineDay, cutoffLabel, fmt } from '../logging/summary';
import { DEFAULT_CAFFEINE, targetFor } from '../logging/targets';
import { useLogs, type LogsData } from '../logging/useLogs';
import { isoWithOffset } from '../util/time';
import { useToast } from '../ui/Toast';
import { BackBar } from './BackBar';
import { Bar, CAP_COLOR } from './LogCards';
import { EntryRow, HistoryBars, NumberField, nowHHMM, positive, Section } from './logParts';

const CUSTOM = 'custom';
const PILL_NAME = 'Caffeine pill / pre-workout';

export function CaffeineDetail({ version }: { version: number }) {
  const data = useLogs(version);
  if (!data) return <main />;
  return <CaffeineScreen data={data} />;
}

function CaffeineScreen({ data }: { data: LogsData }) {
  const toast = useToast();
  const { today } = data;
  const c = caffeineDay(today, data.caffeine, data.caffeineTargets);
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
        <div className="muted small-text">
          {c.last ? `Last caffeine ${clock12(c.last)}` : 'No caffeine today'} · late after {cutoffLabel(c.cutoff)}
        </div>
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
              name={e.drinkName}
              late={isLate(e, c.cutoff)}
              onSave={(mg, time) => updateCaffeine(db, e.id!, mg, time)}
              onDelete={async () => {
                const { mg, time, drinkName, drinkId, oz, countsAsWater } = e;
                await deleteCaffeine(db, e.id!);
                toast(`Deleted ${drinkName}`, async () => {
                  await addCaffeine(db, { mg, drinkName, drinkId, oz, countsAsWater }, time);
                });
              }}
            />
          ))}
        </ul>
      </Section>

      <AddCaffeine
        drinks={data.drinks}
        onAdd={async (entry, time) => {
          const id = await addCaffeine(db, entry, atLocal(today, time));
          toast(`Added ${entry.drinkName} (${fmt(entry.mg)} mg)`, () => deleteCaffeine(db, id));
        }}
      />

      <Section title="Last 14 days">
        <HistoryBars
          unit="mg, total vs cap"
          rows={data.dates.map((date) => {
            const d = caffeineDay(date, data.caffeine, data.caffeineTargets);
            return { date, total: d.totalMg, target: d.capMg, color: CAP_COLOR[d.status] };
          })}
        />
      </Section>

      <DrinkSettings drinks={data.drinks} />
      <CaffeineTargetSettings current={targetFor(data.caffeineTargets, today) ?? { ...DEFAULT_CAFFEINE }} />
    </main>
  );
}

type NewEntry = { mg: number; drinkName: string; drinkId: number | null; oz: number | null; countsAsWater: boolean };

/** Add a saved drink or a custom amount (just mg), at any time today. */
function AddCaffeine({ drinks, onAdd }: { drinks: DrinkPreset[]; onAdd: (e: NewEntry, time: string) => Promise<void> }) {
  const [choice, setChoice] = useState(CUSTOM);
  const [mg, setMg] = useState('');
  const [name, setName] = useState('');
  const [time, setTime] = useState(nowHHMM());
  const drink = drinks.find((d) => String(d.id) === choice);
  const value = positive(mg);

  return (
    <Section title="Add caffeine">
      <label className="field">
        <span className="label">Drink</span>
        <select
          className="text"
          value={choice}
          onChange={(e) => {
            setChoice(e.target.value);
            const d = drinks.find((x) => String(x.id) === e.target.value);
            setMg(d ? String(d.mg) : '');
          }}
        >
          <option value={CUSTOM}>Custom amount (pill, pre-workout…)</option>
          {drinks.map((d) => (
            <option key={d.id} value={String(d.id)}>
              {d.name} ({fmt(d.mg)} mg)
            </option>
          ))}
        </select>
      </label>
      {!drink && (
        <label className="field">
          <span className="label">Name (optional)</span>
          <input className="text" value={name} placeholder={PILL_NAME} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <div className="field-row">
        <NumberField label="Caffeine (mg)" value={mg} onChange={setMg} />
        <label className="field">
          <span className="label">Time today</span>
          <input className="text" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <button
        className="button primary"
        disabled={value == null || !time}
        onClick={async () => {
          await onAdd(
            drink
              ? { mg: value!, drinkName: drink.name, drinkId: drink.id ?? null, oz: drink.oz, countsAsWater: drink.countsAsWater }
              : { mg: value!, drinkName: name.trim() || PILL_NAME, drinkId: null, oz: null, countsAsWater: false },
            time,
          );
          setMg(drink ? String(drink.mg) : '');
          setName('');
          setTime(nowHHMM());
        }}
      >
        Add
      </button>
    </Section>
  );
}

function DrinkSettings({ drinks }: { drinks: DrinkPreset[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <Section title="My drinks">
      <p className="muted small-text">Each drink gets a quick-add button on Today.</p>
      <ul className="drinks">
        {drinks.map((d, i) => (
          <DrinkRow key={d.id} drink={d} first={i === 0} last={i === drinks.length - 1} />
        ))}
      </ul>
      {adding ? (
        <DrinkForm onDone={() => setAdding(false)} />
      ) : (
        <button className="button secondary small" onClick={() => setAdding(true)}>
          Add drink
        </button>
      )}
    </Section>
  );
}

function DrinkRow({ drink, first, last }: { drink: DrinkPreset; first: boolean; last: boolean }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <DrinkForm drink={drink} onDone={() => setEditing(false)} />;
  return (
    <li className="drink-row">
      <button className="entry" onClick={() => setEditing(true)}>
        <span className="drink-main">
          <span>{drink.name}</span>
          <span className="muted small-text">
            {[`${fmt(drink.mg)} mg`, drink.oz != null && `${fmt(drink.oz)} fl oz`, drink.countsAsWater && 'counts as water']
              .filter(Boolean)
              .join(' · ')}
          </span>
          {drink.note && <span className="tag note">{drink.note}</span>}
        </span>
      </button>
      <button className="mini" disabled={first} onClick={() => moveDrink(db, drink.id!, -1)} aria-label="Move up">
        ↑
      </button>
      <button className="mini" disabled={last} onClick={() => moveDrink(db, drink.id!, 1)} aria-label="Move down">
        ↓
      </button>
    </li>
  );
}

function DrinkForm({ drink, onDone }: { drink?: DrinkPreset; onDone: () => void }) {
  const [name, setName] = useState(drink?.name ?? '');
  const [mg, setMg] = useState(drink ? String(drink.mg) : '');
  const [oz, setOz] = useState(drink?.oz != null ? String(drink.oz) : '');
  const [water, setWater] = useState(drink?.countsAsWater ?? false);
  const mgValue = positive(mg);
  const ozValue = oz.trim() === '' ? null : positive(oz);
  const valid = name.trim() !== '' && mgValue != null && (oz.trim() === '' || ozValue != null);

  return (
    <li className="drink-form">
      <label className="field">
        <span className="label">Name</span>
        <input className="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="field-row">
        <NumberField label="Caffeine (mg)" value={mg} onChange={setMg} />
        <NumberField label="Size (fl oz, optional)" value={oz} onChange={setOz} />
      </div>
      <label className="toggle">
        <input type="checkbox" checked={water && ozValue != null} disabled={ozValue == null} onChange={(e) => setWater(e.target.checked)} />
        <span>Also counts as water{ozValue == null ? ' (needs a size)' : ''}</span>
      </label>
      <div className="button-row">
        <button
          className="button primary small"
          disabled={!valid}
          onClick={async () => {
            await saveDrink(db, {
              ...(drink ?? { order: 0 }),
              name: name.trim(),
              mg: mgValue!,
              oz: ozValue,
              countsAsWater: water && ozValue != null,
              source: 'manual',
            });
            onDone();
          }}
        >
          Save
        </button>
        <button className="button secondary small" onClick={onDone}>
          Cancel
        </button>
        {drink?.id != null && (
          <button className="button danger-text small" onClick={() => deleteDrink(db, drink.id!).then(onDone)}>
            Delete
          </button>
        )}
      </div>
    </li>
  );
}

function CaffeineTargetSettings({ current }: { current: Omit<CaffeineTarget, 'id'> }) {
  const [cap, setCap] = useState(String(current.capMg));
  const [cutoff, setCutoff] = useState(current.cutoff);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setCap(String(current.capMg));
    setCutoff(current.cutoff);
  }, [current.capMg, current.cutoff]);
  const capValue = positive(cap);
  return (
    <Section title="Caffeine limits">
      <div className="field-row">
        <NumberField label="Daily cap (mg)" value={cap} onChange={setCap} />
        <label className="field">
          <span className="label">Late after</span>
          <input className="text" type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
        </label>
      </div>
      <p className="muted small-text">Changes apply from today.</p>
      <button
        className="button primary"
        disabled={capValue == null || !/^\d{2}:\d{2}$/.test(cutoff)}
        onClick={async () => {
          await saveTarget(db, { kind: 'caffeine', capMg: capValue!, cutoff, source: 'manual' });
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        }}
      >
        {saved ? 'Saved' : 'Save caffeine limits'}
      </button>
    </Section>
  );
}
