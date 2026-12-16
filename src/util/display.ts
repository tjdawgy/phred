import type { DailyMetrics, SleepNight } from '../db';

/**
 * Whether to show a night's sleep numbers. "—" instead when COROS said there's
 * no data, or the sleep score is 0 (COROS's "nothing recorded").
 */
export function hasSleep(n: SleepNight | undefined): boolean {
  if (!n || n.noData) return false;
  if (n.sleepScore === 0) return false;
  return n.sleepScore != null || !!n.asleepMin;
}

export const NOT_WORN_STEPS = 1000;

/**
 * "Not worn": fewer than 1,000 steps AND no sleep record for that date.
 * Any average or baseline Phred computes must skip these days.
 * (Unknown steps never count as not worn.)
 */
export function isNotWorn(daily: Pick<DailyMetrics, 'steps'> | undefined, sleep: SleepNight | undefined): boolean {
  return daily?.steps != null && daily.steps < NOT_WORN_STEPS && !hasSleep(sleep);
}

/** HRV statuses shown in red. */
export const isLowHrv = (status: string | null | undefined) => status === 'Below' || status === 'Low';
