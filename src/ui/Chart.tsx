// Full charts (D28): uPlot, bundled from npm (no CDN), drawn in the dark theme's colors.
// Data shaping lives in pure, tested functions; this only draws.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { colors, font, fontSize } from '../theme';
import { dataExtent, fitToData, labelsThatFit, numericTicks, thinIndices } from './axis';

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

/** The plot area's width in CSS px. */
const plotWidth = (u: uPlot) => u.bbox.width / (uPlot.pxRatio || 1);

/**
 * A category chart: one slot per label, bars and/or lines. D64: the x-range
 * is cut to the slots that have data, and at most ~6 labels are drawn
 * (thinned evenly, the newest always shown), as many as fit the width.
 */
export function Chart({ labels: allLabels, series: allSeries, height = 160, ariaLabel }: { labels: string[]; series: ChartSeries[]; height?: number; ariaLabel: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const { labels, series } = fitToData(allLabels, allSeries);
    const longest = Math.max(1, ...labels.map((l) => l.length));
    const hasRight = series.some((s) => s.axis === 'right');
    const axisBase = { stroke: colors.muted, font: axisFont, grid: { stroke: colors.border, width: 1 }, ticks: { show: false } };
    const opts: uPlot.Options = {
      width: el.clientWidth || 300,
      height,
      legend: { show: false },
      cursor: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      padding: [8, hasRight ? 4 : Math.ceil(longest * 3.5), 0, 0], // room for half of the newest label
      scales: { x: { time: false, range: (_u, min, max) => [min - 0.5, max + 0.5] }, y: { range: (_u, _min, max) => [0, max > 0 ? max * 1.1 : 1] }, ...(hasRight ? { r: { range: (_u, _min, max) => [0, max > 0 ? max * 1.1 : 1] } } : {}) },
      axes: [
        { ...axisBase, grid: { show: false }, values: (_u, splits) => splits.map((i) => labels[i] ?? ''), splits: (u) => thinIndices(labels.length, labelsThatFit(plotWidth(u), longest)), gap: 4, size: 24 },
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
  }, [allLabels, allSeries, height]);
  return <div className="chart" ref={box} role="img" aria-label={ariaLabel} />;
}

/**
 * A line over time: x = minutes, gaps where a value is null; `invert` puts
 * small values on top (pace). D64: x runs from the first to the last value,
 * with at most ~6 round-number labels.
 */
export function TimeChart({ minutes: allMinutes, values: allValues, color, format, invert = false, height = 140, ariaLabel }: { minutes: number[]; values: (number | null)[]; color?: string; format: (v: number) => string; invert?: boolean; height?: number; ariaLabel: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ext = dataExtent([allValues]);
    const minutes = ext ? allMinutes.slice(ext.first, ext.last + 1) : allMinutes;
    const values = ext ? allValues.slice(ext.first, ext.last + 1) : allValues;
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
      padding: [8, 14, 0, 0], // room for half of the last label
      scales: { x: { time: false, range: (_u, min, max) => [min, max > min ? max : min + 1] }, y: { dir: invert ? -1 : 1, range: () => [lo - pad, hi + pad] } },
      axes: [
        {
          ...axisBase,
          grid: { show: false },
          size: 24,
          splits: (u, _i, min, max) => numericTicks(min, max, labelsThatFit(plotWidth(u), String(Math.round(max)).length + 1)),
          values: (_u, splits) => splits.map((v) => `${Math.round(v)}m`),
        },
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
  }, [allMinutes, allValues, color, format, invert, height, ariaLabel]);
  return <div className="chart" ref={box} role="img" aria-label={ariaLabel} />;
}
