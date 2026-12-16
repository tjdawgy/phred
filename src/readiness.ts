// Readiness v1.1. The formula is written out in CLAUDE.md ("Readiness"):
// the v1 watch score, plus a small adjustment from the morning check-in.
import { MORNING_ITEMS } from './checkins/checkins';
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
      /** The v1 watch score (before the check-in). */
      watch: number;
      /** Check-in adjustment (−10…+10), or null when there's none. */
      checkin: number | null;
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

// ---- Readiness v1.1: morning check-in adjustment
/** Each point of the check-in average away from 3 moves the score this much… */
export const CHECKIN_POINTS = 5;
/** …so the adjustment is at most ±10. */
export const CHECKIN_MAX = 10;
/** An adjustment this low or lower adds a "You feel: …" reason. */
export const CHECKIN_REASON_AT = -5;

export interface CheckinAdjustment {
  avg: number;
  adjustment: number;
  /** Phrases for the lowest items (value ≤ 2), lowest first, e.g. ["low energy", "sore"]. */
  low: string[];
}

/** Rounds halves away from zero, so +2.5 → +3 and −2.5 → −3. */
const roundHalfAway = (v: number) => Math.sign(v) * Math.round(Math.abs(v));

/**
 * avg = mean of the answered items among Rested, Energy, Mood and (6 − Soreness);
 * adjustment = round((avg − 3) × 5), −10…+10. Null when nothing was answered.
 */
export function checkinAdjustment(answers: Record<string, number | null | undefined> | null | undefined): CheckinAdjustment | null {
  if (!answers) return null;
  const vals: { v: number; phrase: string }[] = [];
  for (const item of MORNING_ITEMS) {
    const a = answers[item.id];
    if (a == null || !(a >= 1 && a <= 5)) continue;
    vals.push({ v: item.inverted ? 6 - a : a, phrase: item.lowPhrase ?? item.label.toLowerCase() });
  }
  if (!vals.length) return null;
  const avg = vals.reduce((s, x) => s + x.v, 0) / vals.length;
  const adjustment = clamp(roundHalfAway((avg - 3) * CHECKIN_POINTS), -CHECKIN_MAX, CHECKIN_MAX) + 0; // + 0 turns −0 into 0
  const low = vals
    .filter((x) => x.v <= 2)
    .sort((a, b) => a.v - b.v)
    .map((x) => x.phrase);
  return { avg, adjustment, low };
}

/**
 * `sleepTargetMin` is the Goals sleep target in effect for that date.
 * `morningAnswers` is that date's morning check-in (if any).
 */
export function computeReadiness(
  inputs: ReadinessInputs,
  sleepTargetMin: number,
  morningAnswers?: Record<string, number | null> | null,
): Readiness {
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

  const present = Object.keys(components) as Component[];
  const enough = present.length >= 2;

  // The check-in never creates a score by itself: only with enough watch data.
  const adj = enough ? checkinAdjustment(morningAnswers) : null;
  if (adj && adj.adjustment <= CHECKIN_REASON_AT && adj.low.length) {
    // Its 1–5 average on the same 0–100 scale, so it sorts with the others.
    reasons.push({ text: `You feel: ${adj.low.join(', ')}`, status: 'low', score: ((adj.avg - 1) / 4) * 100 });
  }

  // Weakest component first: that's the most useful line to read.
  reasons.sort((a, b) => a.score - b.score);
  const allReasons = [...reasons.map(({ text, status }) => ({ text, status })), ...missing].slice(0, 3);

  if (!enough) return { enough: false, components, reasons: allReasons };

  // Missing component → the others are re-weighted proportionally.
  const totalWeight = present.reduce((sum, c) => sum + WEIGHTS[c], 0);
  const watch = Math.round(present.reduce((sum, c) => sum + WEIGHTS[c] * components[c]!, 0) / totalWeight);
  const score = adj ? clamp(watch + adj.adjustment) : watch;
  return { enough: true, score, ...labelFor(score), watch, checkin: adj ? adj.adjustment : null, components, reasons: allReasons };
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
