// The WATER and CAFFEINE cards, each with one "+ Add" button. On Today they are
// tiles that open the Food tab; on Food they open the Water / Caffeine screens.
// Renders the two cards only: the caller puts them in a grid.
import { clock12 } from '../logging/day';
import { caffeineDay, fmt, waterDay } from '../logging/summary';
import { useLogs } from '../logging/useLogs';
import { goTab, navigate } from '../router';
import { AddCaffeineButton, AddWaterButton } from './AddSheets';

export const CAP_COLOR = { ok: 'var(--c-accent)', near: 'var(--c-moderate)', over: 'var(--c-low)' } as const;

/** `day`: the Food tab's day (D70); Today's tiles always show today. */
export function LogCards({ version, tiles = false, day }: { version: number; tiles?: boolean; day?: string }) {
  const data = useLogs(version, tiles ? undefined : day);
  if (!data) return null;
  const open = (name: 'water' | 'caffeine') => (tiles ? goTab('food') : navigate({ name }));
  const shown = data.day;
  const w = waterDay(shown, data.water, data.caffeine, data.goals, data.daily[shown]?.exerciseMin);
  const c = caffeineDay(shown, data.caffeine, data.goals);

  return (
    <>
      <section className="card log-card">
        <button className="card-button" onClick={() => open('water')}>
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
        <button className="card-button" onClick={() => open('caffeine')}>
          <h2 className="card-title">
            Caffeine {c.late && <span className="tag late">Late</span>}
          </h2>
          <div className="log-value">
            {fmt(c.totalMg)} <span className="unit">/ {c.capMg} mg</span>
          </div>
          <Bar value={c.totalMg} max={c.capMg} color={CAP_COLOR[c.status]} />
          <div className="log-note">{c.last ? `Last ${clock12(c.last)}` : shown === data.today ? 'None today' : 'None'}</div>
        </button>
        <AddCaffeineButton data={data} />
      </section>
    </>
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
