// The compact WATER and CAFFEINE cards on Today, with quick-add buttons.
import { db } from '../db';
import { clock12 } from '../logging/day';
import { addDrink, addWater, deleteCaffeine, deleteWater } from '../logging/store';
import { caffeineDay, fmt, waterDay } from '../logging/summary';
import { useLogs } from '../logging/useLogs';
import { navigate } from '../router';
import { useToast } from '../ui/Toast';

export const CAP_COLOR = { ok: 'var(--c-accent)', near: 'var(--c-moderate)', over: 'var(--c-low)' } as const;

export function LogCards({ version }: { version: number }) {
  const data = useLogs(version);
  const toast = useToast();
  if (!data) return <div className="log-cards" />;
  const { today } = data;
  const w = waterDay(today, data.water, data.caffeine, data.waterTargets, data.daily[today]?.exerciseMin);
  const c = caffeineDay(today, data.caffeine, data.caffeineTargets);

  return (
    <div className="log-cards">
      <section className="card log-card">
        <button className="card-button" onClick={() => navigate({ name: 'water' })}>
          <h2 className="card-title">Water</h2>
          <div className="log-value">
            {fmt(w.totalOz)} <span className="unit">/ {w.goal.totalOz} oz</span>
          </div>
          <Bar value={w.totalOz} max={w.goal.totalOz} color="var(--c-accent)" />
          {w.goal.bonusOz > 0 && <div className="log-note">+{w.goal.bonusOz} oz active day</div>}
        </button>
        <div className="quick-grid">
          {data.bottles.map((oz, i) => (
            <button
              key={`${oz}-${i}`}
              className="quick"
              onClick={async () => {
                const id = await addWater(db, oz);
                toast(`Added ${fmt(oz)} oz water`, () => deleteWater(db, id));
              }}
            >
              +{fmt(oz)}
            </button>
          ))}
        </div>
      </section>

      <section className="card log-card">
        <button className="card-button" onClick={() => navigate({ name: 'caffeine' })}>
          <h2 className="card-title">
            Caffeine {c.late && <span className="tag late">Late</span>}
          </h2>
          <div className="log-value">
            {fmt(c.totalMg)} <span className="unit">/ {c.capMg} mg</span>
          </div>
          <Bar value={c.totalMg} max={c.capMg} color={CAP_COLOR[c.status]} />
          <div className="log-note">{c.last ? `Last ${clock12(c.last)}` : 'None today'}</div>
        </button>
        <div className="quick-list">
          {data.drinks.map((d) => (
            <button
              key={d.id}
              className="quick"
              onClick={async () => {
                const id = await addDrink(db, d);
                toast(`Added ${d.name} (${fmt(d.mg)} mg)`, () => deleteCaffeine(db, id));
              }}
            >
              {d.name}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Thin progress bar (full when value ≥ max). */
export function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="bar" role="progressbar" aria-valuenow={Math.round(pct)}>
      <div style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}
