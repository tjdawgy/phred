// Weight math (D38–D40): entry checks, the gap-aware trend, the weekly rate,
// the amber line and the goal defaults. Pure functions, tested in weight.test.ts.
import type { WeightTarget } from '../db';
import { daysBetween } from '../logging/day';

/** Trend smoothing per day (D39). Formula constant: change only on purpose. */
export const TREND_ALPHA = 0.25;
/** Amber when losing faster than this share of body weight per week (D39). Formula constant. */
export const FAST_LOSS_PER_WEEK = 0.01;
/** Entries outside this range ask to confirm (D38). */
export const CONFIRM_BELOW_LB = 80;
export const CONFIRM_ABOVE_LB = 500;
/** Default target = start × this (D40). Changed per goal on the Goals page. */
export const DEFAULT_TARGET_FACTOR = 0.95;

export const HINT = 'Same time each morning, after the bathroom, before food or drink.';

/** Rounds to one decimal. */
export const round1 = (n: number) => Math.round(n * 10) / 10;

/** A typed weight (comma or dot decimals) → lb to one decimal, or null. */
export function parseWeight(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return null;
  const r = round1(n);
  return r > 0 ? r : null;
}

/** True when a value is unusual enough to ask "Is that right?" first. */
export const needsConfirm = (lb: number) => lb < CONFIRM_BELOW_LB || lb > CONFIRM_ABOVE_LB;

export interface WeighIn {
  date: string; // YYYY-MM-DD
  lb: number;
}

export interface TrendPoint {
  date: string;
  lb: number; // scale weight
  trend: number;
}

/**
 * Gap-aware exponential average (D39). First trend = first weight. Then, for
 * each weigh-in, α = 1 − (1 − 0.25)^(days since the previous weigh-in) and
 * trend = trend + α · (weight − trend). Recomputed from the full list every
 * time, so editing or deleting a past entry updates every later trend.
 */
export function trendPoints(entries: WeighIn[]): TrendPoint[] {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const out: TrendPoint[] = [];
  for (const e of sorted) {
    const prev = out[out.length - 1];
    if (!prev) {
      out.push({ date: e.date, lb: e.lb, trend: e.lb });
      continue;
    }
    const days = Math.max(1, daysBetween(prev.date, e.date));
    const alpha = 1 - (1 - TREND_ALPHA) ** days;
    out.push({ date: e.date, lb: e.lb, trend: prev.trend + alpha * (e.lb - prev.trend) });
  }
  return out;
}

/**
 * The trend on any date: the weigh-in's trend on days with one, a straight
 * line between weigh-ins, the last trend carried forward after the last one,
 * and null before the first.
 */
export function trendOn(points: TrendPoint[], date: string): number | null {
  if (!points.length || date < points[0].date) return null;
  let i = 0;
  while (i + 1 < points.length && points[i + 1].date <= date) i++;
  const a = points[i];
  const b = points[i + 1];
  if (a.date === date || !b) return a.trend;
  const t = daysBetween(a.date, date) / daysBetween(a.date, b.date);
  return a.trend + t * (b.trend - a.trend);
}

/** lb per week: trend on `date` − trend 7 days before (null until there are 7 days of trend). */
export function weeklyRate(points: TrendPoint[], date: string): number | null {
  const now = trendOn(points, date);
  const before = trendOn(points, addDays(date, -7));
  return now == null || before == null ? null : now - before;
}

/** Amber only when LOSING faster than 1% of body weight per week. Exactly 1% is not amber; gains never are. */
export function rateIsFast(ratePerWeek: number | null, bodyWeightLb: number | null): boolean {
  if (ratePerWeek == null || bodyWeightLb == null || ratePerWeek >= 0) return false;
  return -ratePerWeek > FAST_LOSS_PER_WEEK * bodyWeightLb;
}

/** Daily trend values for the `days` days ending on `endDate` (oldest first), plus the scale weights. */
export function dailySeries(points: TrendPoint[], endDate: string, days: number): { trend: (number | null)[]; scale: (number | null)[] } {
  const byDate = new Map(points.map((p) => [p.date, p.lb]));
  const trend: (number | null)[] = [];
  const scale: (number | null)[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(endDate, -i);
    trend.push(trendOn(points, d));
    scale.push(byDate.get(d) ?? null);
  }
  return { trend, scale };
}

export interface ResolvedWeightGoal {
  startLb: number;
  targetLb: number;
  /** True when the start (or target) is the default, not typed in. */
  startIsDefault: boolean;
  targetIsDefault: boolean;
}

/**
 * The weight goal with its defaults filled in (D40): start = the typed start
 * weight, else the first weigh-in on or after `fromDate`; target = the typed
 * target, else start × 0.95. Null until there is a start weight ("Set after
 * your first weigh-in").
 */
export function resolveWeightGoal(goal: Pick<WeightTarget, 'fromDate' | 'startLb' | 'targetLb'>, entries: WeighIn[]): ResolvedWeightGoal | null {
  let startLb = goal.startLb;
  if (startLb == null) {
    const first = [...entries].filter((e) => e.date >= goal.fromDate).sort((a, b) => a.date.localeCompare(b.date))[0];
    startLb = first?.lb ?? null;
  }
  if (startLb == null) return null;
  return {
    startLb,
    targetLb: goal.targetLb ?? round1(startLb * DEFAULT_TARGET_FACTOR),
    startIsDefault: goal.startLb == null,
    targetIsDefault: goal.targetLb == null,
  };
}

/** Progress toward the goal: how far the trend has moved toward the target, out of the whole distance. */
export function goalProgress(goal: ResolvedWeightGoal, trend: number | null): { done: number; total: number } | null {
  if (trend == null) return null;
  const total = Math.abs(goal.startLb - goal.targetLb);
  const direction = goal.targetLb <= goal.startLb ? 1 : -1; // 1 = losing
  return { done: (goal.startLb - trend) * direction, total };
}

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** "−0.8", "+0.3", "0.0" (one decimal, real minus sign). */
export function signed1(n: number): string {
  const r = round1(n);
  if (r === 0) return '0.0';
  return `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}`;
}
