import { sparkGeometry } from './sparkline';

const W = 120;
const H = 32;

/** Thin accent line, gaps for missing/not-worn days, last point highlighted. */
export function Sparkline({ values, label }: { values: (number | null | undefined)[]; label: string }) {
  const g = sparkGeometry(values, W, H);
  return (
    <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {g.paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--c-accent)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {g.dots.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="1.5" fill="var(--c-accent)" />
      ))}
      {g.last && <circle cx={g.last.x} cy={g.last.y} r="3" fill="var(--c-accent)" stroke="var(--c-card)" strokeWidth="1.5" />}
    </svg>
  );
}
