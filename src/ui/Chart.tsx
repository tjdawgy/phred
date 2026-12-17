// Full charts (D28): uPlot, bundled from npm (no CDN), drawn in the dark theme's colors.
// Data shaping lives in pure, tested functions; this only draws.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { colors, font, fontSize } from '../theme';

export interface ChartSeries {
  label: string;
  values: (number | null)[];
  kind: 'bar' | 'line';
  color?: string;
  /** Series on 'right' get their own axis on the right. */
  axis?: 'left' | 'right';
  /** Value → text for the axis. */
  format?: (v: number) => string;
}

const axisFont = `${fontSize.xs}px ${font.family}`;

/** A category chart: one slot per label, bars and/or lines. */
export function Chart({ labels, series, height = 160, ariaLabel }: { labels: string[]; series: ChartSeries[]; height?: number; ariaLabel: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const hasRight = series.some((s) => s.axis === 'right');
    const axisBase = { stroke: colors.muted, font: axisFont, grid: { stroke: colors.border, width: 1 }, ticks: { show: false } };
    const opts: uPlot.Options = {
      width: el.clientWidth || 300,
      height,
      legend: { show: false },
      cursor: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      padding: [8, 4, 0, 0],
      scales: { x: { time: false, range: (_u, min, max) => [min - 0.5, max + 0.5] }, y: { range: (_u, _min, max) => [0, max > 0 ? max * 1.1 : 1] }, ...(hasRight ? { r: { range: (_u, _min, max) => [0, max > 0 ? max * 1.1 : 1] } } : {}) },
      axes: [
        { ...axisBase, grid: { show: false }, values: (_u, splits) => splits.map((i) => labels[i] ?? ''), splits: () => labels.map((_, i) => i), gap: 4, size: 24 },
        { ...axisBase, size: 40, values: (_u, splits) => splits.map((v) => (series.find((s) => s.axis !== 'right')?.format ?? String)(v)) },
        ...(hasRight ? [{ ...axisBase, scale: 'r', side: 1, grid: { show: false }, size: 36, values: (_u: uPlot, splits: number[]) => splits.map((v) => (series.find((s) => s.axis === 'right')?.format ?? String)(v)) }] : []),
      ],
      series: [
        {},
        ...series.map((s): uPlot.Series => {
          const color = s.color ?? colors.accent;
          return s.kind === 'bar'
            ? { label: s.label, scale: s.axis === 'right' ? 'r' : 'y', fill: color, stroke: color, width: 0, paths: uPlot.paths.bars!({ size: [0.6, 40], align: 0 }), points: { show: false } }
            : { label: s.label, scale: s.axis === 'right' ? 'r' : 'y', stroke: color, width: 2, spanGaps: false, points: { show: true, size: 6, fill: color, stroke: color } };
        }),
      ],
    };
    const data: uPlot.AlignedData = [labels.map((_, i) => i), ...series.map((s) => s.values)];
    const chart = new uPlot(opts, data, el);
    const ro = new ResizeObserver(() => chart.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.destroy();
    };
  }, [labels, series, height]);
  return <div className="chart" ref={box} role="img" aria-label={ariaLabel} />;
}

/** A line over time: x = minutes, gaps where a value is null; `invert` puts small values on top (pace). */
export function TimeChart({ minutes, values, color, format, invert = false, height = 140, ariaLabel }: { minutes: number[]; values: (number | null)[]; color?: string; format: (v: number) => string; invert?: boolean; height?: number; ariaLabel: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const axisBase = { stroke: colors.muted, font: axisFont, grid: { stroke: colors.border, width: 1 }, ticks: { show: false } };
    const nums = values.filter((v): v is number => v !== null);
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    const pad = hi > lo ? (hi - lo) * 0.1 : 1;
    const opts: uPlot.Options = {
      width: el.clientWidth || 300,
      height,
      legend: { show: false },
      cursor: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      padding: [8, 4, 0, 0],
      scales: { x: { time: false }, y: { dir: invert ? -1 : 1, range: () => [lo - pad, hi + pad] } },
      axes: [
        { ...axisBase, grid: { show: false }, size: 24, values: (_u, splits) => splits.map((v) => `${Math.round(v)}m`) },
        { ...axisBase, size: 44, values: (_u, splits) => splits.map(format) },
      ],
      series: [{}, { label: ariaLabel, stroke: color ?? colors.accent, width: 2, spanGaps: false, points: { show: false } }],
    };
    const chart = new uPlot(opts, [minutes, values], el);
    const ro = new ResizeObserver(() => chart.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.destroy();
    };
  }, [minutes, values, color, format, invert, height, ariaLabel]);
  return <div className="chart" ref={box} role="img" aria-label={ariaLabel} />;
}
