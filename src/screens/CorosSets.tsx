// COROS's own set list for a strength workout: auto-counted by the watch, so display only (D82).
// Phred's log is the source of truth for exercises, sets, reps and weights.
import { useMemo, useState } from 'react';
import type { StrengthSummary, Workout } from '../db';
import { colors } from '../theme';
import { strengthGroupText, strengthSetText } from '../training/detail';
import { Chart, type ChartSeries } from '../ui/Chart';
import { formatDuration } from '../util/units';

const fmtBpm = (v: number) => `${Math.round(v)}`;

/** In a linked workout: collapsed and muted. The chart is drawn only once it's opened (it needs a width). */
export function CorosSetDetail({ w }: { w: Workout }) {
  const [open, setOpen] = useState(false);
  if (!w.isStrength || !w.strength) return null;
  return (
    <details className="coros-sets muted" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="small-text">COROS set detail (auto-counted, not accurate)</summary>
      {open && <StrengthSets s={w.strength} />}
    </details>
  );
}

/** A strength workout's sets: per-set chart (time bars, avg HR line), then the sets by exercise group. */
export function StrengthSets({ s }: { s: StrengthSummary }) {
  const labels = useMemo(() => s.sets.map((_, i) => String(i + 1)), [s]);
  const series = useMemo<ChartSeries[]>(
    () => [
      { label: 'Set time', values: s.sets.map((x) => x.seconds), kind: 'bar', format: (v) => formatDuration(v) },
      ...(s.sets.some((x) => x.avgHr != null) ? [{ label: 'Avg HR', values: s.sets.map((x) => x.avgHr), kind: 'line', axis: 'right', color: colors.muted, format: fmtBpm } as ChartSeries] : []),
    ],
    [s],
  );
  const groups = s.groups ?? [];
  const numbered = s.sets.map((set, i) => ({ set, n: i + 1 }));
  return (
    <div className="sets">
      <div className="muted">
        {[
          `${s.totalSets} sets`,
          s.totalReps > 0 && `${s.totalReps} reps counted`,
          s.totalRestSec != null && `rest ${formatDuration(s.totalRestSec)}`,
          s.bodyParts.length > 0 && s.bodyParts.join(', '),
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
      {s.sets.length >= 2 && (
        <>
          <Chart labels={labels} series={series} ariaLabel="Time and average heart rate per set" />
          <div className="chart-legend small-text">
            <span>
              <span className="legend-swatch" style={{ background: 'var(--c-accent)' }} /> time per set
            </span>
            <span>
              <span className="legend-swatch" style={{ background: 'var(--c-muted)' }} /> avg HR (low trust while lifting)
            </span>
          </div>
        </>
      )}
      {groups.length > 0 ? (
        groups.map((g, gi) => (
          <div className="set-group" key={gi}>
            <div className="set-group-title">{strengthGroupText(g)}</div>
            <ol>
              {numbered
                .filter(({ set }) => set.group === gi + 1)
                .map(({ set, n }) => (
                  <li key={n}>{strengthSetText(n, set)}</li>
                ))}
            </ol>
          </div>
        ))
      ) : (
        <ol>
          {numbered.map(({ set, n }) => (
            <li key={n}>{strengthSetText(n, set)}</li>
          ))}
        </ol>
      )}
      <p className="muted small-text">The exercise name is a body-part group from the watch; reps are approximate (D25).</p>
    </div>
  );
}
