// The compact WATER and CAFFEINE cards on Today, each with one "+ Add" button.
import { clock12 } from '../logging/day';
import { caffeineDay, fmt, waterDay } from '../logging/summary';
import { useLogs } from '../logging/useLogs';
import { navigate } from '../router';
import { AddCaffeineButton, AddWaterButton } from './AddSheets';

export const CAP_COLOR = { ok: 'var(--c-accent)', near: 'var(--c-moderate)', over: 'var(--c-low)' } as const;

export function LogCards({ version }: { version: number }) {
  const data = useLogs(version);
  if (!data) return <div className="log-cards" />;
  const { today } = data;
  const w = waterDay(today, data.water, data.caffeine, data.goals, data.daily[today]?.exerciseMin);
  const c = caffeineDay(today, data.caffeine, data.goals);

  return (
    <div className="log-cards">
      <section className="card log-card">
        <button className="card-button" onClick={() => navigate({ name: 'water' })}>
          <h2 className="card-title">Water</h2>
          <div className="log-value">
            {fmt(w.totalOz)} <span className="unit">/ {w.goal.totalOz} oz</span>
          </div>
          <Bar value={w.totalOz} max={w.goal.totalOz} color="var(--c-accent)" />
          <div className="log-note">{w.goal.bonusOz > 0 ? `+${w.goal.bonusOz} oz active day` : ''}</div>
        </button>
        <AddWaterButton data={data} />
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
        <AddCaffeineButton data={data} />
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
