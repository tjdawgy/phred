// Chart axis rules (D64), pure and tested: at most ~6 readable x labels,
// thinned evenly, and an x-range that fits the data present.

/** At most this many x labels on any chart. */
export const MAX_X_LABELS = 6;
/** Rough width of one axis character in CSS px (13px system font), plus the gap kept between labels. */
const CHAR_PX = 7;
const LABEL_GAP_PX = 14;

/** How many labels fit in `widthPx` when the longest label is `chars` characters long (1 … MAX_X_LABELS). */
export function labelsThatFit(widthPx: number, chars: number, max = MAX_X_LABELS): number {
  const per = Math.max(1, chars) * CHAR_PX + LABEL_GAP_PX;
  return Math.max(1, Math.min(max, Math.floor(widthPx / per)));
}

/**
 * Which of `n` slots get a label: at most `max`, evenly spaced, always the
 * last slot (the newest), counting back from it in equal steps.
 */
export function thinIndices(n: number, max = MAX_X_LABELS): number[] {
  if (n <= 0) return [];
  const m = Math.max(1, Math.floor(max));
  if (n <= m) return Array.from({ length: n }, (_, i) => i);
  const step = Math.ceil((n - 1) / (m - 1 || 1));
  const out: number[] = [];
  for (let i = n - 1; i >= 0 && out.length < m; i -= step) out.unshift(i);
  return out;
}

/** The first and last slot where any series has a value (null when none has one). */
export function dataExtent(series: (number | null)[][]): { first: number; last: number } | null {
  const n = Math.max(0, ...series.map((s) => s.length));
  const has = (i: number) => series.some((s) => s[i] != null);
  let first = 0;
  while (first < n && !has(first)) first++;
  if (first === n) return null;
  let last = n - 1;
  while (!has(last)) last--;
  return { first, last };
}

/** Labels and series cut to the slots that have data (D64: the x-range fits the data present). */
export function fitToData<S extends { values: (number | null)[] }>(labels: string[], series: S[]): { labels: string[]; series: S[] } {
  const ext = dataExtent(series.map((s) => s.values));
  if (!ext) return { labels, series };
  return {
    labels: labels.slice(ext.first, ext.last + 1),
    series: series.map((s) => ({ ...s, values: s.values.slice(ext.first, ext.last + 1) })),
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-11" → "Dec 11" (the short date for chart axes). */
export function axisDate(date: string): string {
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
}

/** Ticks for a numeric x axis from `min` to `max`: round steps (1, 2, 5 × 10ⁿ), at most `max` ticks. */
export function numericTicks(min: number, max: number, maxTicks = MAX_X_LABELS): number[] {
  if (!(max > min)) return [min];
  const raw = (max - min) / Math.max(1, maxTicks - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => (max - min) / s <= maxTicks - 1 + 1e-9) ?? 10 * mag;
  const out: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + 1e-9; t += step) out.push(Math.round(t * 1e6) / 1e6);
  return out.slice(0, maxTicks);
}
