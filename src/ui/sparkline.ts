/** Point positions for a sparkline; null values become gaps. */
export interface SparkGeometry {
  /** One SVG path per unbroken run of 2+ points. */
  paths: string[];
  /** Runs of a single point (drawn as a dot). */
  dots: { x: number; y: number }[];
  /** The last value that exists (highlighted). */
  last: { x: number; y: number } | null;
}

export function sparkGeometry(values: (number | null | undefined)[], width: number, height: number, pad = 3): SparkGeometry {
  const nums = values.filter((v): v is number => v != null);
  if (nums.length === 0) return { paths: [], dots: [], last: null };
  const min = Math.min(...nums);
  const max = Math.max(...nums);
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
