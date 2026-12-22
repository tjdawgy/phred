// Weight calculator (D86), pure: the keypad's expression, its result, and the plates for a barbell.
export const OPERATORS = ['+', '−', '×', '÷'] as const;
export type Operator = (typeof OPERATORS)[number];
const isOp = (c: string | undefined): c is Operator => OPERATORS.includes(c as Operator);

export type CalcResult = { value: number } | { error: string };

/** Longest expression the keypad takes. */
const MAX_LENGTH = 40;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** "135+20" → 155 (× and ÷ before + and −; rounded to 0.01), or what's wrong in words. */
export function evaluate(text: string): CalcResult {
  const t = text.replace(/\s+/g, '').replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−');
  if (!t) return { error: 'Type a weight.' };
  const tokens = t.match(/\d+\.?\d*|\.\d+|[+−×÷]/g) ?? [];
  if (tokens.join('') !== t) return { error: 'That isn’t a sum Phred can read.' };
  if (isOp(tokens[tokens.length - 1])) return { error: 'Finish the sum.' };
  // Numbers and operators must alternate, starting and ending with a number.
  if (tokens.some((x, i) => isOp(x) !== (i % 2 === 1))) return { error: 'That isn’t a sum Phred can read.' };
  const terms = [Number(tokens[0])];
  for (let i = 1; i < tokens.length; i += 2) {
    const n = Number(tokens[i + 1]);
    const op = tokens[i];
    if (op === '+') terms.push(n);
    else if (op === '−') terms.push(-n);
    else if (op === '×') terms[terms.length - 1] *= n;
    else {
      if (n === 0) return { error: 'Can’t divide by 0.' };
      terms[terms.length - 1] /= n;
    }
  }
  const value = round2(terms.reduce((a, b) => a + b, 0));
  if (!Number.isFinite(value)) return { error: 'That number is too big.' };
  if (value < 0) return { error: 'That’s below 0 lb.' };
  return { value: value === 0 ? 0 : value };
}

/** `fresh`: the text is the box's weight, so a digit replaces it and an operator adds to it. */
export interface CalcState {
  text: string;
  fresh: boolean;
}

/** One key: a digit, '.', an operator, 'back' or 'clear'. Keys that make no sense there do nothing. */
export function pressKey(s: CalcState, key: string): CalcState {
  if (key === 'clear') return { text: '', fresh: false };
  if (key === 'back') return { text: s.text.slice(0, -1), fresh: false };
  if (isOp(key)) {
    if (!s.text) return s;
    if (isOp(s.text.at(-1))) return { text: s.text.slice(0, -1) + key, fresh: false };
    return s.text.length < MAX_LENGTH ? { text: s.text + key, fresh: false } : s;
  }
  if (!/^[\d.]$/.test(key)) return s;
  const text = s.fresh ? '' : s.text;
  if (text.length >= MAX_LENGTH) return s;
  const current = text.match(/[\d.]*$/)![0];
  if (key === '.') {
    if (current.includes('.')) return s;
    return { text: text + (current ? '.' : '0.'), fresh: false };
  }
  // "05" → "5"
  return { text: current === '0' ? text.slice(0, -1) + key : text + key, fresh: false };
}

/** The same keypad typing a custom bar's weight: digits, '.', 'back' and 'clear' (up to 6 characters). */
export function pressBarKey(text: string, key: string): string {
  if (isOp(key)) return text;
  const next = pressKey({ text, fresh: false }, key).text;
  return next.length > 6 ? text : next;
}

// ---- plates

/** Starting plates (editable in Settings, never used once they're saved there). */
export const DEFAULT_PLATES = [45, 35, 25, 10, 5, 2.5];
export const BARS: { lb: number; label: string }[] = [
  { lb: 45, label: '45' },
  { lb: 35, label: '35' },
  { lb: 25, label: '25 EZ bar' },
];
/** Until a bar is picked for the exercise: the EZ bar when its name says so, else 45. */
export const defaultBar = (exercise: string) => (/\bez\b/i.test(exercise) ? 25 : 45);
/** Heaviest total the plate breakdown works out. */
export const MAX_PLATE_LB = 2000;

export interface Loadable {
  total: number;
  /** Plates on each side, heaviest first ([] = the empty bar). */
  perSide: number[];
}

export interface PlateResult {
  exact: Loadable | null;
  /** When it can't be loaded exactly: the nearest weights that can (null = none on that side). */
  below: Loadable | null;
  above: Loadable | null;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Plates per side for a total on a bar, with as many of each size as needed. Works in 0.01 lb, a
 * pair of plates at a time. Heaviest-first when that fits, else the fewest plates.
 */
export function plateBreakdown(total: number, bar: number, plates: number[]): PlateResult {
  const target = Math.round(total * 100) - Math.round(bar * 100);
  const empty: Loadable = { total: round2(bar), perSide: [] };
  if (target < 0) return { exact: null, below: null, above: empty };
  if (target === 0) return { exact: empty, below: null, above: null };
  const sizes = [...new Set(plates.map((p) => Math.round(p * 100)))].filter((p) => p > 0).sort((a, b) => b - a);
  if (!sizes.length) return { exact: null, below: empty, above: null };
  const unit = sizes.map((p) => p * 2).reduce(gcd);
  const pairs = sizes.map((p) => (p * 2) / unit);
  const want = Math.floor(target / unit);
  const limit = want + pairs[pairs.length - 1]; // one more of the smallest pair always passes the target
  const fewest = new Array<number>(limit + 1).fill(Infinity);
  const used = new Array<number>(limit + 1).fill(-1);
  fewest[0] = 0;
  for (let n = 1; n <= limit; n++)
    pairs.forEach((p, i) => {
      if (p <= n && fewest[n - p] + 1 < fewest[n]) {
        fewest[n] = fewest[n - p] + 1;
        used[n] = i;
      }
    });
  const load = (n: number): Loadable => {
    const side: number[] = [];
    let rest = n;
    pairs.forEach((p, i) => {
      for (; rest >= p; rest -= p) side.push(sizes[i] / 100);
    });
    if (rest > 0) {
      side.length = 0;
      for (let k = n; k > 0; k -= pairs[used[k]]) side.push(sizes[used[k]] / 100);
      side.sort((a, b) => b - a);
    }
    return { total: round2(bar + (n * unit) / 100), perSide: side };
  };
  let lo = want;
  while (fewest[lo] === Infinity) lo--;
  if (lo * unit === target) return { exact: load(lo), below: null, above: null };
  let hi = want + 1;
  while (fewest[hi] === Infinity) hi++;
  return { exact: null, below: load(lo), above: load(hi) };
}

/** "45 + 10 + 2.5 each side", "2 × 45 + 5 each side", "just the bar". */
export function platesText(perSide: number[]): string {
  if (!perSide.length) return 'just the bar';
  const parts: string[] = [];
  for (const p of [...new Set(perSide)]) {
    const n = perSide.filter((x) => x === p).length;
    parts.push(n > 1 ? `${n} × ${p}` : `${p}`);
  }
  return `${parts.join(' + ')} each side`;
}

/** A typed bar or plate weight (up to 2 decimals), or null. `allowZero` allows a 0 lb bar. */
export function parseLb(text: string, max: number, allowZero = false): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(t)) return null;
  const v = Number(t);
  return v > max || (v === 0 && !allowZero) ? null : v;
}
export const MAX_BAR_LB = 200;
export const MAX_PLATE_SIZE_LB = 100;

/** Plates as stored: no repeats, heaviest first. */
export const tidyPlates = (plates: number[]) => [...new Set(plates)].sort((a, b) => b - a);
