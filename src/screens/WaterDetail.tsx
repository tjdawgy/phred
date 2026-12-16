import { useEffect, useState } from 'react';
import { db, type WaterTarget } from '../db';
import { atLocal, clock12 } from '../logging/day';
import { addWater, deleteWater, saveTarget, setBottles, updateWater, waterFromDrink } from '../logging/store';
import { fmt, waterDay } from '../logging/summary';
import { DEFAULT_WATER, targetFor } from '../logging/targets';
import { useLogs, type LogsData } from '../logging/useLogs';
import { useToast } from '../ui/Toast';
import { BackBar } from './BackBar';
import { Bar } from './LogCards';
import { EntryRow, HistoryBars, NumberField, nowHHMM, positive, Section } from './logParts';

export function WaterDetail({ version }: { version: number }) {
  const data = useLogs(version);
  if (!data) return <main />;
  return <WaterScreen data={data} />;
}

function WaterScreen({ data }: { data: LogsData }) {
  const toast = useToast();
  const { today } = data;
  const day = (date: string) => waterDay(date, data.water, data.caffeine, data.waterTargets, data.daily[date]?.exerciseMin);
  const w = day(today);
  const water = data.water.filter((e) => e.date === today);
  const fromDrinks = data.caffeine.filter((c) => c.date === today && waterFromDrink(c) > 0);

  // Today's list: water entries and drinks that count as water, by time.
  const rows = [
    ...water.map((e) => ({ kind: 'water' as const, time: e.time, e })),
    ...fromDrinks.map((c) => ({ kind: 'drink' as const, time: c.time, c })),
  ].sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());

  return (
    <main>
      <BackBar title="Water" back="Today" />
      <section className="card">
        <div className="log-value big">
          {fmt(w.totalOz)} <span className="unit">/ {w.goal.totalOz} oz today</span>
        </div>
        <Bar value={w.totalOz} max={w.goal.totalOz} color="var(--c-accent)" />
        <div className="muted small-text">
          Target {w.goal.baseOz} oz{w.goal.bonusOz > 0 ? ` +${w.goal.bonusOz} oz active day` : ''}
        </div>
      </section>

      <Section title="Today">
        {rows.length === 0 && <p className="muted">Nothing logged yet.</p>}
        <ul className="entries">
          {rows.map((r) =>
            r.kind === 'water' ? (
              <EntryRow
                key={`w${r.e.id}`}
                time={r.e.time}
                date={r.e.date}
                amount={r.e.oz}
                unit="oz"
                name="Water"
                onSave={(oz, time) => updateWater(db, r.e.id!, oz, time)}
                onDelete={async () => {
                  const { oz, time } = r.e;
                  await deleteWater(db, r.e.id!);
                  toast(`Deleted ${fmt(oz)} oz`, async () => {
                    await addWater(db, oz, time);
                  });
                }}
              />
            ) : (
              <li key={`c${r.c.id}`}>
                <div className="entry static">
                  <span className="entry-time">{clock12(r.c.time)}</span>
                  <span className="entry-amount">{fmt(waterFromDrink(r.c))} oz</span>
                  <span className="entry-name muted">from {r.c.drinkName}</span>
                </div>
              </li>
            ),
          )}
        </ul>
        {fromDrinks.length > 0 && <p className="muted small-text">"From" rows are drinks logged in Caffeine. Edit them there.</p>}
      </Section>

      <AddWater
        onAdd={async (oz, time) => {
          const id = await addWater(db, oz, atLocal(today, time));
          toast(`Added ${fmt(oz)} oz water`, () => deleteWater(db, id));
        }}
      />

      <Section title="Last 14 days">
        <HistoryBars
          unit="oz, total vs target"
          rows={data.dates.map((date) => {
            const d = day(date);
            return { date, total: d.totalOz, target: d.goal.totalOz };
          })}
        />
      </Section>

      <BottleSettings bottles={data.bottles} />
      <WaterTargetSettings current={targetFor(data.waterTargets, today) ?? { ...DEFAULT_WATER }} />
    </main>
  );
}

function AddWater({ onAdd }: { onAdd: (oz: number, time: string) => Promise<void> }) {
  const [oz, setOz] = useState('');
  const [time, setTime] = useState(nowHHMM());
  const value = positive(oz);
  return (
    <Section title="Add water">
      <div className="field-row">
        <NumberField label="Amount (oz)" value={oz} onChange={setOz} />
        <label className="field">
          <span className="label">Time today</span>
          <input className="text" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </div>
      <button
        className="button primary"
        disabled={value == null || !time}
        onClick={async () => {
          await onAdd(value!, time);
          setOz('');
          setTime(nowHHMM());
        }}
      >
        Add
      </button>
    </Section>
  );
}

function BottleSettings({ bottles }: { bottles: number[] }) {
  const [list, setList] = useState(bottles.map(String));
  const [saved, setSaved] = useState(false);
  useEffect(() => setList(bottles.map(String)), [bottles]);
  const valid = list.length > 0 && list.every((v) => positive(v) != null);
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    setList(next);
  };
  return (
    <Section title="Quick-add bottle sizes">
      <ul className="edit-list">
        {list.map((v, i) => (
          <li key={i}>
            <input
              className="text"
              inputMode="decimal"
              aria-label={`Bottle ${i + 1} (oz)`}
              value={v}
              onChange={(e) => setList(list.map((x, k) => (k === i ? e.target.value : x)))}
            />
            <span className="unit">oz</span>
            <button className="mini" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
              ↑
            </button>
            <button className="mini" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label="Move down">
              ↓
            </button>
            <button className="mini danger-text" onClick={() => setList(list.filter((_, k) => k !== i))} aria-label="Remove">
              ✕
            </button>
          </li>
        ))}
      </ul>
      <div className="button-row">
        <button className="button secondary small" onClick={() => setList([...list, ''])}>
          Add bottle
        </button>
        <button
          className="button primary small"
          disabled={!valid}
          onClick={async () => {
            await setBottles(db, list.map((v) => positive(v)!));
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
          }}
        >
          {saved ? 'Saved' : 'Save'}
        </button>
      </div>
    </Section>
  );
}

function WaterTargetSettings({ current }: { current: Omit<WaterTarget, 'id'> }) {
  const init = () => ({
    rampStart: current.rampStart,
    startOz: String(current.startOz),
    stepOz: String(current.stepOz),
    goalOz: String(current.goalOz),
    activeBonusOz: String(current.activeBonusOz),
    activeMinutes: String(current.activeMinutes),
  });
  const [f, setF] = useState(init);
  const [saved, setSaved] = useState(false);
  const nums = {
    startOz: positive(f.startOz),
    stepOz: Number(f.stepOz),
    goalOz: positive(f.goalOz),
    activeBonusOz: Number(f.activeBonusOz),
    activeMinutes: Number(f.activeMinutes),
  };
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(f.rampStart) &&
    nums.startOz != null &&
    nums.goalOz != null &&
    [nums.stepOz, nums.activeBonusOz, nums.activeMinutes].every((n) => Number.isFinite(n) && n >= 0);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <Section title="Water target">
      <p className="muted small-text">
        Starts at the start amount the week of the start date, goes up by the step each Monday until it reaches the goal.
        Active days (COROS exercise minutes at or above the threshold) add the bonus. Changes apply from today.
      </p>
      <label className="field">
        <span className="label">Start week</span>
        <input className="text" type="date" value={f.rampStart} onChange={(e) => set('rampStart')(e.target.value)} />
      </label>
      <div className="field-row">
        <NumberField label="Start (oz)" value={f.startOz} onChange={set('startOz')} />
        <NumberField label="Step each Monday (oz)" value={f.stepOz} onChange={set('stepOz')} />
      </div>
      <div className="field-row">
        <NumberField label="Goal (oz)" value={f.goalOz} onChange={set('goalOz')} />
        <NumberField label="Active-day bonus (oz)" value={f.activeBonusOz} onChange={set('activeBonusOz')} />
      </div>
      <NumberField label="Active day = exercise minutes at least" value={f.activeMinutes} onChange={set('activeMinutes')} />
      <button
        className="button primary"
        disabled={!valid}
        onClick={async () => {
          await saveTarget(db, {
            kind: 'water',
            rampStart: f.rampStart,
            startOz: nums.startOz!,
            stepOz: nums.stepOz,
            goalOz: nums.goalOz!,
            activeBonusOz: nums.activeBonusOz,
            activeMinutes: nums.activeMinutes,
            source: 'manual',
          });
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        }}
      >
        {saved ? 'Saved' : 'Save water target'}
      </button>
    </Section>
  );
}
