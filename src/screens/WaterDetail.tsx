import { db } from '../db';
import { clock12, dayOf } from '../logging/day';
import { dayText, onDay } from '../logging/when';
import { addWater, deleteWater, displayName, updateWater, waterFromDrink } from '../logging/store';
import { fmt, waterDay } from '../logging/summary';
import { useLogs, type LogsData } from '../logging/useLogs';
import { useToast } from '../ui/Toast';
import { AddWaterButton } from './AddSheets';
import { BackBar } from './BackBar';
import { Bar } from './LogCards';
import { EditGoalLink, EntryRow, HistoryBars, Section } from './logParts';

/** `day`: the Food tab's day (D70); default today. */
export function WaterDetail({ version, day }: { version: number; day?: string }) {
  const data = useLogs(version, day);
  if (!data) return <main />;
  return <WaterScreen data={data} />;
}

function WaterScreen({ data }: { data: LogsData }) {
  const toast = useToast();
  const { day: today } = data; // the day shown (today, or the Food tab's past day)
  const isToday = today === data.today;
  const day = (date: string) => waterDay(date, data.water, data.caffeine, data.goals, data.daily[date]?.exerciseMin);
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
      <BackBar title="Water" />
      <section className="card">
        <div className="log-value big">
          {fmt(w.totalOz)} <span className="unit">/ {w.goal.totalOz} oz {isToday ? 'today' : dayText(today, data.today)}</span>
        </div>
        <Bar value={w.totalOz} max={w.goal.totalOz} color="var(--c-accent)" />
        <div className="goal-line">
          <span className="muted small-text">
            Goal {w.goal.baseOz} oz{w.goal.bonusOz > 0 ? ` +${w.goal.bonusOz} oz active day` : ''}
          </span>
          <EditGoalLink />
        </div>
        <AddWaterButton data={data} className="button primary" />
      </section>

      <Section title={dayText(today, data.today)}>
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
                onSave={async (oz, time) => {
                  const before = { ...r.e };
                  await updateWater(db, r.e.id!, oz, time);
                  toast(`Saved ${fmt(oz)} oz${onDay(dayOf(time))}`, () => updateWater(db, before.id!, before.oz, before.time));
                }}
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
                  <span className="entry-name muted">from {displayName(r.c)}</span>
                </div>
              </li>
            ),
          )}
        </ul>
        {fromDrinks.length > 0 && <p className="muted small-text">"From" rows are drinks logged in Caffeine. Edit them there.</p>}
      </Section>

      <Section title="Last 14 days">
        <HistoryBars
          unit="oz, total vs goal"
          rows={data.dates.map((date) => {
            const d = day(date);
            return { date, total: d.totalOz, target: d.goal.totalOz };
          })}
        />
      </Section>
    </main>
  );
}
