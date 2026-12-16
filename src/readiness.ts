// Readiness v1. The formula is written out in CLAUDE.md ("Readiness v1").
import type { DailyMetrics, SleepNight } from './db';
import type { Status } from './theme';
import { hasSleep, isNotWorn } from './util/display';

export const WEIGHTS = { hrv: 0.4, rhr: 0.35, sleep: 0.25 } as const;
/** "Usual" resting HR = median of the last 30 worn days before today… */
export const USUAL_DAYS = 30;
/** …and needs at least this many of them, or there is no "usual" yet. */
export const MIN_USUAL_DAYS = 3;

export type Component = keyof typeof WEIGHTS;

/** One date's stored data. */
export interface DayData {
  date: string;
  daily?: DailyMetrics;
  sleep?: SleepNight;
}

export interface ReadinessInputs {
  /** COROS's HRV for the wake-up date, with its baseline and normal range. */
  hrv: { avg: number; baseline: number; low: number; high: number } | null;
  rhr: { today: number; usual: number } | null;
  asleepMin: number | null;
}

export interface Reason {
  text: string;
  status: Status | 'none';
}

export type Readiness =
  | {
      enough: true;
      score: number;
      label: 'Ready' | 'Moderate' | 'Take it easy';
      status: Status;
      components: Partial<Record<Component, number>>;
      reasons: Reason[];
    }
  | { enough: false; components: Partial<Record<Component, number>>; reasons: Reason[] };

export const clamp = (v: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** z = (today − baseline) / ((high − low) / 2); score = clamp(70 + 30·z). */
export function hrvScore(h: NonNullable<ReadinessInputs['hrv']>): number | null {
  const halfRange = (h.high - h.low) / 2;
  if (!(halfRange > 0)) return null;
  return clamp(70 + 30 * ((h.avg - h.baseline) / halfRange));
}

/** d = today − usual; score = clamp(85 − 7·d). */
export const rhrScore = (r: NonNullable<ReadinessInputs['rhr']>) => clamp(85 - 7 * (r.today - r.usual));

/** score = clamp(asleep / sleep goal × 100). The goal comes from Goals. */
export const sleepScore = (asleepMin: number, targetMin: number) => clamp((asleepMin / targetMin) * 100);

/** Within an hour under the sleep goal reads as "a little short". */
export const SLEEP_SHORT_MARGIN_MIN = 60;

export function labelFor(score: number): { label: 'Ready' | 'Moderate' | 'Take it easy'; status: Status } {
  if (score >= 70) return { label: 'Ready', status: 'good' };
  if (score >= 50) return { label: 'Moderate', status: 'moderate' };
  return { label: 'Take it easy', status: 'low' };
}

/** Minutes → "7h 41m". */
export const hoursMinutes = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;

/** `sleepTargetMin` is the Goals sleep target in effect for that date. */
export function computeReadiness(inputs: ReadinessInputs, sleepTargetMin: number): Readiness {
  const components: Partial<Record<Component, number>> = {};
  const reasons: (Reason & { score: number })[] = [];
  const missing: Reason[] = [];

  const hrv = inputs.hrv ? hrvScore(inputs.hrv) : null;
  if (hrv != null && inputs.hrv) {
    components.hrv = hrv;
    const { avg, low, high } = inputs.hrv;
    const text =
      avg < low ? 'HRV below your normal range' : avg > high ? 'HRV above your normal range' : 'HRV within your normal range';
    reasons.push({ text, status: avg < low ? 'low' : 'good', score: hrv });
  } else missing.push({ text: 'No HRV reading for last night', status: 'none' });

  if (inputs.rhr) {
    const score = rhrScore(inputs.rhr);
    components.rhr = score;
    const d = Math.round(inputs.rhr.today - inputs.rhr.usual);
    const text =
      d === 0 ? 'Resting HR at your usual' : `Resting HR ${Math.abs(d)} bpm ${d > 0 ? 'above' : 'below'} usual`;
    reasons.push({ text, status: d >= 5 ? 'low' : d >= 3 ? 'moderate' : 'good', score });
  } else missing.push({ text: 'No resting HR to compare yet', status: 'none' });

  if (inputs.asleepMin != null && inputs.asleepMin > 0) {
    const score = sleepScore(inputs.asleepMin, sleepTargetMin);
    components.sleep = score;
    const a = inputs.asleepMin;
    const nearly = sleepTargetMin - SLEEP_SHORT_MARGIN_MIN;
    const text =
      a >= sleepTargetMin
        ? `Sleep on target (${hoursMinutes(a)})`
        : a >= nearly
          ? `Sleep a little short (${hoursMinutes(a)})`
          : `Short sleep (${hoursMinutes(a)})`;
    reasons.push({ text, status: a >= sleepTargetMin ? 'good' : a >= nearly ? 'moderate' : 'low', score });
  } else missing.push({ text: 'No sleep data for last night', status: 'none' });

  // Weakest component first: that's the most useful line to read.
  reasons.sort((a, b) => a.score - b.score);
  const allReasons = [...reasons.map(({ text, status }) => ({ text, status })), ...missing].slice(0, 3);

  const present = Object.keys(components) as Component[];
  if (present.length < 2) return { enough: false, components, reasons: allReasons };

  // Missing component → the others are re-weighted proportionally.
  const totalWeight = present.reduce((sum, c) => sum + WEIGHTS[c], 0);
  const score = Math.round(present.reduce((sum, c) => sum + WEIGHTS[c] * components[c]!, 0) / totalWeight);
  return { enough: true, score, ...labelFor(score), components, reasons: allReasons };
}

/** Days that count for medians and averages: worn days only. */
export const wornDays = (days: DayData[]) => days.filter((d) => !isNotWorn(d.daily, d.sleep));

/**
 * Usual resting HR: median of the last 30 worn days with a reading,
 * before today. `history` is newest first and must not include today.
 */
export function usualRhr(history: DayData[]): number | null {
  const values = wornDays(history)
    .map((d) => d.daily?.rhr)
    .filter((v): v is number => v != null)
    .slice(0, USUAL_DAYS);
  return values.length >= MIN_USUAL_DAYS ? median(values) : null;
}

/** Inputs for today's wake-up date from stored data. `history` is newest first, today excluded. */
export function readinessInputs(today: DayData, history: DayData[]): ReadinessInputs {
  const d = today.daily;
  const hrv =
    d?.hrvAvg != null && d.hrvBaseline != null && d.hrvLow != null && d.hrvHigh != null
      ? { avg: d.hrvAvg, baseline: d.hrvBaseline, low: d.hrvLow, high: d.hrvHigh }
      : null;
  const usual = usualRhr(history);
  const rhr = d?.rhr != null && usual != null ? { today: d.rhr, usual } : null;
  const asleepMin = hasSleep(today.sleep) ? (today.sleep!.asleepMin ?? null) : null;
  return { hrv, rhr, asleepMin };
}
