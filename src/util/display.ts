import type { SleepNight } from '../db';

/**
 * Whether to show a night's sleep numbers. "—" instead when COROS said there's
 * no data, or the sleep score is 0 (COROS's "nothing recorded").
 */
export function hasSleep(n: SleepNight | undefined): boolean {
  if (!n || n.noData) return false;
  if (n.sleepScore === 0) return false;
  return n.sleepScore != null || !!n.asleepMin;
}
