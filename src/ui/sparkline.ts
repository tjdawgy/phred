/** Point positions for a sparkline; null values become gaps. */
export interface SparkGeometry {
  /** One SVG path per unbroken run of 2+ points. */
  paths: string[];
  /** Runs of a single point (drawn as a dot). */
  dots: { x: number; y: number }[];
  /** The last value that exists (highlighted). */
  last: { x: number; y: number } | null;
}

/** The low and high of every value given (several series share one scale). */
export function rangeOf(...series: (number | null | undefined)[][]): { min: number; max: number } | null {
  const nums = series.flat().filter((v): v is number => v != null);
  return nums.length ? { min: Math.min(...nums), max: Math.max(...nums) } : null;
}

/** Positions of single points (no lines), on the given scale. */
export function sparkPoints(
  values: (number | null | undefined)[],
  width: number,
  height: number,
  range: { min: number; max: number },
  pad = 3,
): { x: number; y: number }[] {
  const n = values.length;
  const { min, max } = range;
  const out: { x: number; y: number }[] = [];
  values.forEach((v, i) => {
    if (v == null) return;
    const x = n === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (n - 1);
    const y = max === min ? height / 2 : pad + ((max - v) * (height - 2 * pad)) / (max - min);
    out.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  });
  return out;
}

export function sparkGeometry(
  values: (number | null | undefined)[],
  width: number,
  height: number,
  pad = 3,
  range = rangeOf(values),
): SparkGeometry {
  if (!range || values.every((v) => v == null)) return { paths: [], dots: [], last: null };
  const { min, max } = range;
  const n = values.length;
  const x = (i: number) => (n === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (n - 1));
  const y = (v: number) => (max === min ? height / 2 : pad + ((max - v) * (height - 2 * pad)) / (max - min));
  const round = (v: number) => Math.round(v * 10) / 10;

  const paths: string[] = [];
  const dots: { x: number; y: number }[] = [];
  let run: { x: number; y: number }[] = [];
  const flush = () => {
    if (run.length === 1) dots.push(run[0]);
    else if (run.length > 1) paths.push(run.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' '));
    run = [];
  };
  let last: { x: number; y: number } | null = null;
  values.forEach((v, i) => {
    if (v == null) return flush();
    const p = { x: round(x(i)), y: round(y(v)) };
    run.push(p);
    last = p;
  });
  flush();
  return { paths, dots, last };
}
