// Labs (D53–D56), pure: value and range parsing, status vs reference / optimal,
// change since the last test, what changed between draws, next draw and prep timing.
import type { LabMarker, LabPanel, LabResult, NutrientGoal, PrepItem, PrepLeadTime, SupplementItem, Target } from '../db';
import { LEGACY_GOAL_IDS } from '../food/nutrientGoals';

const STARTING_GOAL_IDS = new Set<string>(Object.values(LEGACY_GOAL_IDS));
import { describeGoal, describeNutrientGoal, GOAL_NAME } from '../goalText';
import { daysBetween } from '../logging/day';

/** Marker key: lowercase name, anything but letters and digits → "_". "LDL-C" → "ldl_c". */
export function markerKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const isIsoDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/** A plain number ("1,234.5", "-2", ".5"), or null. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/,(?=\d{3}(\D|$))/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export interface ParsedValue {
  value: number | null;
  valueText: string;
  comparator: '<' | '>' | null;
}

/** "5.2" → 5.2; "<0.5" / "≤0.5" → 0.5 with '<'; "Negative" → text only (value null). */
export function parseValue(text: string): ParsedValue {
  const valueText = text.trim();
  const m = valueText.match(/^(<=|>=|<|>|≤|≥)\s*(.+)$/);
  if (m) {
    const n = parseNumber(m[2]);
    if (n != null) return { value: n, valueText, comparator: m[1].startsWith('<') || m[1] === '≤' ? '<' : '>' };
  }
  const n = parseNumber(valueText);
  return { value: n, valueText, comparator: null };
}

// ---- ranges
export interface Bound {
  v: number;
  inclusive: boolean;
}
export interface Range {
  low: Bound | null;
  high: Bound | null;
}

/**
 * A printed range: "<100" → high 100 (exclusive), "≤1.0" / "<=1.0" → high 1.0
 * (inclusive), ">39" → low 39 (exclusive), "≥ 30" → low 30 (inclusive),
 * "3.5-5.0" / "3.5 – 5.0" → both, inclusive. Anything else → null.
 */
export function parseRangeText(text: string): Range | null {
  const t = text.trim();
  if (!t) return null;
  const one = t.match(/^(<=|>=|<|>|≤|≥)\s*([-+]?[\d.,]+)$/);
  if (one) {
    const v = parseNumber(one[2]);
    if (v == null) return null;
    const op = one[1];
    const inclusive = op === '<=' || op === '>=' || op === '≤' || op === '≥';
    const b = { v, inclusive };
    return op.startsWith('<') || op === '≤' ? { low: null, high: b } : { low: b, high: null };
  }
  const two = t.match(/^([-+]?[\d.,]+)\s*(?:-|–|—|to)\s*([-+]?[\d.,]+)$/i);
  if (two) {
    const lo = parseNumber(two[1]);
    const hi = parseNumber(two[2]);
    if (lo == null || hi == null || lo > hi) return null;
    return { low: { v: lo, inclusive: true }, high: { v: hi, inclusive: true } };
  }
  return null;
}

/**
 * The reference range of a result. Both bounds stored → both inclusive. Only
 * one bound (or none) → the printed text decides ("<100" → below 100, not 100
 * itself); with no usable text, a stored bound is inclusive.
 */
export function referenceRange(r: Pick<LabResult, 'refLow' | 'refHigh' | 'refText'>): Range {
  if (r.refLow != null && r.refHigh != null) return { low: { v: r.refLow, inclusive: true }, high: { v: r.refHigh, inclusive: true } };
  const text = parseRangeText(r.refText ?? '');
  const low = r.refLow != null ? { v: r.refLow, inclusive: true } : null;
  const high = r.refHigh != null ? { v: r.refHigh, inclusive: true } : null;
  if (text) {
    const oneSided = (text.low == null) !== (text.high == null);
    if (oneSided) {
      // The text's own bound wins (it says whether the edge counts); a stored bound on the other side stays.
      return { low: text.low ?? low, high: text.high ?? high };
    }
    if (!low && !high) return text;
  }
  return { low, high };
}

/** The optimal range: bounds inclusive. */
export function optimalRange(r: Pick<LabResult, 'optimalLow' | 'optimalHigh'>): Range {
  return {
    low: r.optimalLow != null ? { v: r.optimalLow, inclusive: true } : null,
    high: r.optimalHigh != null ? { v: r.optimalHigh, inclusive: true } : null,
  };
}

export const hasRange = (r: Range) => r.low != null || r.high != null;

const belowLow = (x: number, b: Bound) => (b.inclusive ? x < b.v : x <= b.v);
const aboveHigh = (x: number, b: Bound) => (b.inclusive ? x > b.v : x >= b.v);

export type Position = 'below' | 'in' | 'above';

/**
 * Where a value sits in a range. A comparator value ("<0.5" = somewhere under
 * 0.5) is compared conservatively: "in" only when every value it could be is
 * in range; if it could be outside, it counts as outside on that side.
 */
export function position(value: number, comparator: '<' | '>' | null, range: Range): Position {
  const { low, high } = range;
  if (comparator == null) {
    if (low && belowLow(value, low)) return 'below';
    if (high && aboveHigh(value, high)) return 'above';
    return 'in';
  }
  if (comparator === '<') {
    // Possible values: (−∞, value). Any lower bound can be crossed.
    if (low) return 'below';
    if (high && value > high.v) return 'above';
    return 'in';
  }
  // '>': possible values (value, ∞). Any upper bound can be crossed.
  if (high) return 'above';
  if (low && value < low.v) return 'below';
  return 'in';
}

export type LabStatus = 'outside' | 'outsideOptimal' | 'in' | 'none';

export interface ResultStatus {
  status: LabStatus;
  /** Which side, when outside (the reference, or for outsideOptimal the optimal range). */
  side: 'below' | 'above' | null;
  /** True for comparator results ("<0.5"): the status is a conservative estimate. */
  approximate: boolean;
}

/**
 * "Outside range" (amber) if outside the reference; "Outside optimal" (muted)
 * if inside the reference but outside the optimal range; else "In range".
 * No number or no range → 'none'. A text result that matches its printed
 * reference ("Negative" / "Negative") is in range.
 */
export function resultStatus(r: Pick<LabResult, 'value' | 'valueText' | 'comparator' | 'refLow' | 'refHigh' | 'refText' | 'optimalLow' | 'optimalHigh'>): ResultStatus {
  const approximate = r.comparator != null;
  const ref = referenceRange(r);
  const opt = optimalRange(r);
  if (r.value == null) {
    const same = r.refText.trim() && r.valueText.trim().toLowerCase() === r.refText.trim().toLowerCase();
    return { status: same ? 'in' : 'none', side: null, approximate: false };
  }
  if (!hasRange(ref) && !hasRange(opt)) return { status: 'none', side: null, approximate };
  if (hasRange(ref)) {
    const p = position(r.value, r.comparator, ref);
    if (p !== 'in') return { status: 'outside', side: p, approximate };
  }
  if (hasRange(opt)) {
    const p = position(r.value, r.comparator, opt);
    if (p !== 'in') return { status: 'outsideOptimal', side: p, approximate };
  }
  return { status: 'in', side: null, approximate };
}

export const STATUS_TEXT: Record<LabStatus, string> = {
  outside: 'Outside range',
  outsideOptimal: 'Outside optimal',
  in: 'In range',
  none: 'No range',
};

export const PROVIDER_NOTE = 'Outside the reference range: discuss with your provider.';

/** "4.6–6.0", "< 100", "≥ 39", "" (none). */
export function rangeText(r: Range): string {
  const f = (n: number) => fmtNum(n);
  if (r.low && r.high) return `${f(r.low.v)}–${f(r.high.v)}`;
  if (r.high) return `${r.high.inclusive ? '≤' : '<'} ${f(r.high.v)}`;
  if (r.low) return `${r.low.inclusive ? '≥' : '>'} ${f(r.low.v)}`;
  return '';
}

/** Up to 3 decimals, no trailing zeros, thousands separated. */
export function fmtNum(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

/** "5.2", "<0.5", "Negative". */
export function valueLabel(r: Pick<LabResult, 'value' | 'valueText' | 'comparator'>): string {
  if (r.valueText.trim()) return r.valueText.trim();
  return r.value == null ? '—' : `${r.comparator ?? ''}${fmtNum(r.value)}`;
}

// ---- panels and history
export const byPanelDate = (a: LabPanel, b: LabPanel) => a.date.localeCompare(b.date) || (a.id ?? 0) - (b.id ?? 0);

export interface MarkerPoint {
  panel: LabPanel;
  result: LabResult;
}

/** Every result of one marker, oldest panel first. */
export function markerHistory(markerId: number, panels: LabPanel[], results: LabResult[]): MarkerPoint[] {
  const byId = new Map(panels.map((p) => [p.id!, p]));
  return results
    .filter((r) => r.markerId === markerId && byId.has(r.panelId))
    .map((result) => ({ panel: byId.get(result.panelId)!, result }))
    .sort((a, b) => byPanelDate(a.panel, b.panel));
}

export interface Change {
  delta: number; // latest − previous
  direction: 'up' | 'down' | 'same';
  previous: MarkerPoint;
  approximate: boolean;
}

/**
 * Change since the last test: the latest numeric result vs the previous panel
 * that has this marker with a number (panels without it are skipped).
 * With `upTo`, measured at that panel instead of the latest.
 */
export function changeSinceLast(history: MarkerPoint[], upTo?: number): Change | null {
  const numeric = history.filter((h) => h.result.value != null);
  let i = numeric.length - 1;
  if (upTo != null) i = numeric.findIndex((h) => h.panel.id === upTo);
  if (i < 1) return null;
  const cur = numeric[i];
  const prev = numeric[i - 1];
  const delta = Math.round((cur.result.value! - prev.result.value!) * 1e6) / 1e6;
  return {
    delta,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same',
    previous: prev,
    approximate: cur.result.comparator != null || prev.result.comparator != null,
  };
}

/** "↑ 12", "↓ 0.4", "→ 0". */
export function changeText(c: Change): string {
  const arrow = c.direction === 'up' ? '↑' : c.direction === 'down' ? '↓' : '→';
  return `${c.approximate ? '≈ ' : ''}${arrow} ${fmtNum(Math.abs(c.delta))}`;
}

// ---- what changed between draws
export interface DrawChange {
  date: string;
  text: string;
}

export interface BetweenDraws {
  from: LabPanel;
  to: LabPanel;
  changes: DrawChange[];
}

/**
 * Supplements started / stopped and goal changes between each pair of panels
 * in `panels` (oldest first). A change on the earlier draw's date counts (it
 * came after that draw, e.g. "take supplements after the draw"); one on the
 * later draw's date doesn't. A goal's first version isn't a change.
 */
export function changesBetweenDraws(panels: LabPanel[], items: SupplementItem[], targets: Target[], nutrientGoals: NutrientGoal[] = []): BetweenDraws[] {
  const sorted = [...panels].sort(byPanelDate);
  const firstOfKind = new Map<string, Target>();
  for (const t of [...targets].sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.id ?? 0) - (b.id ?? 0)))
    if (!firstOfKind.has(t.kind)) firstOfKind.set(t.kind, t);
  const firstNutrient = new Map<string, NutrientGoal>();
  for (const g of [...nutrientGoals].sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.id ?? 0) - (b.id ?? 0)))
    if (!firstNutrient.has(g.goalId)) firstNutrient.set(g.goalId, g);
  const out: BetweenDraws[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const from = sorted[i - 1];
    const to = sorted[i];
    const within = (d: string | null | undefined) => !!d && d >= from.date && d < to.date;
    const changes: DrawChange[] = [];
    for (const it of items) {
      if (within(it.startDate)) changes.push({ date: it.startDate, text: `Started ${it.name}` });
      if (within(it.stopDate)) changes.push({ date: it.stopDate!, text: `Stopped ${it.name}` });
    }
    for (const t of targets) {
      if (firstOfKind.get(t.kind) === t || !within(t.startDate)) continue;
      changes.push({ date: t.startDate, text: `${GOAL_NAME[t.kind]} goal: ${describeGoal(t)[1]}` });
    }
    // Food goals (D58): a new goal, a changed one, or a deleted one; Plan v1's starting goals aren't changes.
    for (const g of nutrientGoals) {
      if (!within(g.startDate) || (firstNutrient.get(g.goalId) === g && STARTING_GOAL_IDS.has(g.goalId))) continue;
      changes.push({ date: g.startDate, text: `${describeNutrientGoal(g)[0]}: ${describeNutrientGoal(g)[1]}` });
    }
    changes.sort((a, b) => a.date.localeCompare(b.date) || a.text.localeCompare(b.text));
    out.push({ from, to, changes });
  }
  return out;
}

// ---- next labs and prep (D56)
/** Calendar months later; the day is kept, or the month's last day (Aug 31 + 6 → Feb 28). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const total = m - 1 + months;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export const NEXT_DRAW_MONTHS = 6;

/** The next draw: the date set by hand, else the latest panel + 6 months, else none. */
export function nextDrawDate(setDate: string | null | undefined, panels: Pick<LabPanel, 'date'>[]): string | null {
  if (setDate) return setDate;
  if (!panels.length) return null;
  const latest = panels.reduce((a, b) => (b.date > a.date ? b : a)).date;
  return addMonths(latest, NEXT_DRAW_MONTHS);
}

/** Days before the draw when each lead time starts. */
export const LEAD_DAYS: Record<PrepLeadTime, number> = { '2w': 14, '72h': 3, '24h': 1, morning: 0 };
export const LEAD_LABEL: Record<PrepLeadTime, string> = {
  '2w': '2 weeks before',
  '72h': '72 hours before',
  '24h': '24 hours before',
  morning: 'Morning of',
};
export const LEAD_TIMES: PrepLeadTime[] = ['2w', '72h', '24h', 'morning'];

/** The Today prep card shows from this many days before the draw. */
export const PREP_CARD_DAYS = 14;

/** Whole calendar days from today to the draw (DST-safe; negative = past). */
export const daysUntil = (today: string, draw: string) => daysBetween(today, draw);

/**
 * Prep items in effect today, by lead time: an item applies from its lead time
 * until the draw (holding creatine still applies 72 h before). None before
 * the 14-day window or after the draw day.
 */
export function prepDue(items: PrepItem[], draw: string | null, today: string): PrepItem[] {
  if (!draw) return [];
  const days = daysUntil(today, draw);
  if (days < 0 || days > PREP_CARD_DAYS) return [];
  return items
    .filter((i) => LEAD_DAYS[i.leadTime] >= days)
    .sort((a, b) => LEAD_DAYS[b.leadTime] - LEAD_DAYS[a.leadTime]);
}

export const prepCardShown = (draw: string | null, today: string) => !!draw && daysUntil(today, draw) >= 0 && daysUntil(today, draw) <= PREP_CARD_DAYS;

export const isPrepDone = (item: PrepItem, draw: string | null) => !!draw && item.doneFor === draw;

/** The provider's prep sheet (editable; used until the list is changed). */
export const DEFAULT_PREP_ITEMS: PrepItem[] = [
  { id: 'prep-creatine', text: 'Hold creatine and protein supplements', leadTime: '2w', doneFor: null },
  { id: 'prep-multi', text: 'Hold multivitamin and any biotin', leadTime: '72h', doneFor: null },
  { id: 'prep-exercise', text: 'No strenuous exercise', leadTime: '24h', doneFor: null },
  { id: 'prep-intercourse', text: 'No intercourse', leadTime: '24h', doneFor: null },
  { id: 'prep-water', text: 'Drink 16–24 oz of water', leadTime: 'morning', doneFor: null },
  { id: 'prep-fasting', text: 'Fasting: nothing but water', leadTime: 'morning', doneFor: null },
  { id: 'prep-waking', text: 'Draw within an hour of waking', leadTime: 'morning', doneFor: null },
  { id: 'prep-trt', text: 'If a testosterone/enclomiphene dose is due, do the labs first', leadTime: 'morning', doneFor: null },
  { id: 'prep-after', text: 'Take meds and supplements after the draw', leadTime: 'morning', doneFor: null },
];

// ---- grouping for the Labs screen
export const OTHER_CATEGORY = 'Other';
export const categoryOf = (m: Pick<LabMarker, 'category'>) => m.category.trim() || OTHER_CATEGORY;

export const byMarkerOrder = (a: LabMarker, b: LabMarker) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/** Categories in order of their first marker; markers in sort order. "Other" last. */
export function groupByCategory(markers: LabMarker[]): { category: string; markers: LabMarker[] }[] {
  const groups = new Map<string, LabMarker[]>();
  for (const m of [...markers].sort(byMarkerOrder)) {
    const c = categoryOf(m);
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c)!.push(m);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === OTHER_CATEGORY ? 1 : 0) - (b === OTHER_CATEGORY ? 1 : 0))
    .map(([category, markers]) => ({ category, markers }));
}
