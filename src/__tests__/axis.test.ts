import { describe, expect, it } from 'vitest';
import { axisDate, dataExtent, fitToData, labelsThatFit, MAX_X_LABELS, numericTicks, thinIndices } from '../ui/axis';

const days = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10));

// Plot widths at 375 and 430 px screens: the viewport minus the page and card padding and the y axes.
const PLOT_375 = 375 - 2 * 16 - 2 * 16 - 40 - 36;
const PLOT_430 = 430 - 2 * 16 - 2 * 16 - 40 - 36;

describe('x axis labels (D64)', () => {
  for (const n of [3, 14, 30, 90]) {
    it(`${n} days: at most ${MAX_X_LABELS} labels, evenly spaced, newest shown, no overlap at 375 and 430 px`, () => {
      const labels = days(n).map(axisDate);
      const longest = Math.max(...labels.map((l) => l.length));
      for (const width of [PLOT_375, PLOT_430]) {
        const max = labelsThatFit(width, longest);
        const idx = thinIndices(n, max);
        expect(idx.length).toBeLessThanOrEqual(MAX_X_LABELS);
        expect(idx.length).toBeLessThanOrEqual(max);
        expect(idx[idx.length - 1]).toBe(n - 1);
        const gaps = idx.slice(1).map((v, i) => v - idx[i]);
        expect(new Set(gaps).size).toBeLessThanOrEqual(1); // evenly thinned
        if (idx.length > 1) {
          const slotPx = width / n; // category slots fill the plot
          expect(gaps[0] * slotPx).toBeGreaterThanOrEqual(longest * 7); // never overlapping
        }
        if (n <= max) expect(idx).toEqual(labels.map((_, i) => i)); // few days: every label
      }
    });
  }

  it('the exact picks', () => {
    expect(thinIndices(3, 6)).toEqual([0, 1, 2]);
    expect(thinIndices(14, 6)).toEqual([1, 4, 7, 10, 13]);
    expect(thinIndices(30, 6)).toEqual([5, 11, 17, 23, 29]);
    expect(thinIndices(90, 6)).toEqual([17, 35, 53, 71, 89]);
    expect(thinIndices(8, 4)).toEqual([1, 4, 7]);
    expect(thinIndices(1, 6)).toEqual([0]);
    expect(thinIndices(0, 6)).toEqual([]);
    expect(thinIndices(5, 1)).toEqual([4]);
  });

  it('short date format', () => {
    expect(axisDate('2026-12-11')).toBe('Dec 11');
    expect(axisDate('2026-01-03')).toBe('Jan 3');
  });

  it('how many fit: at most 6, at least 1', () => {
    expect(labelsThatFit(1000, 6)).toBe(6);
    expect(labelsThatFit(PLOT_375, 6)).toBe(4);
    expect(labelsThatFit(10, 6)).toBe(1);
  });
});

describe('x range fits the data (D64)', () => {
  for (const [n, have] of [
    [28, 3],
    [28, 14],
    [30, 30],
    [90, 30],
  ] as const) {
    it(`${have} days of data in a ${n}-day window → ${have} slots`, () => {
      const labels = days(n).map(axisDate);
      const short = labels.map((_, i) => (i >= n - have ? i : null));
      const long = labels.map((_, i) => (i >= n - have + 1 ? i * 2 : null));
      const out = fitToData(labels, [{ values: short }, { values: long }]);
      expect(out.labels).toEqual(labels.slice(n - have));
      expect(out.series[0].values[0]).toBe(n - have);
      expect(out.series[1].values[0]).toBeNull(); // a gap inside the range stays
      expect(out.series.every((s) => s.values.length === have)).toBe(true);
    });
  }

  it('empty days in the middle stay; leading and trailing ones go', () => {
    expect(dataExtent([[null, 1, null, 2, null]])).toEqual({ first: 1, last: 3 });
    expect(dataExtent([[null, null]])).toBeNull();
    expect(fitToData(['a', 'b'], [{ values: [null, null] }]).labels).toEqual(['a', 'b']);
    expect(dataExtent([[0, 0, null]])).toEqual({ first: 0, last: 1 }); // 0 is data
  });

  it('time axis: round ticks, at most the number that fit', () => {
    expect(numericTicks(0, 45, 6)).toEqual([0, 10, 20, 30, 40]);
    expect(numericTicks(3, 128, 4)).toEqual([50, 100]);
    expect(numericTicks(0, 7, 6)).toEqual([0, 2, 4, 6]);
    for (const [lo, hi] of [
      [0, 30],
      [0, 90],
      [12, 400],
    ])
      expect(numericTicks(lo, hi, 5).length).toBeLessThanOrEqual(5);
  });
});
