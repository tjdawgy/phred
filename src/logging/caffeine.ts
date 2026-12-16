// Caffeine totals, the "late" flag, and the bedtime estimate (see CLAUDE.md).
import type { CaffeineEntry, SleepNight } from '../db';
import { median } from '../readiness';
import { hasSleep } from '../util/display';
import { hhmmOf } from './day';

export const HALF_LIFE_HOURS = 5;
export const BEDTIME_NIGHTS = 14;

export const totalMg = (entries: Pick<CaffeineEntry, 'mg'>[]) => entries.reduce((s, e) => s + e.mg, 0);

/** Caffeine at or after the cutoff ("HH:mm", local) is late. */
export const isLate = (e: Pick<CaffeineEntry, 'time'>, cutoff: string) => hhmmOf(e.time) >= cutoff;

export const anyLate = (entries: Pick<CaffeineEntry, 'time'>[], cutoff: string) => entries.some((e) => isLate(e, cutoff));

/** Latest entry time, or null. */
export function lastTime(entries: Pick<CaffeineEntry, 'time'>[]): string | null {
  let best: string | null = null;
  for (const e of entries) if (!best || new Date(e.time) > new Date(best)) best = e.time;
  return best;
}

/** Bar status: normal below 80% of the cap, "near" from 80%, "over" above the cap. */
export function capStatus(total: number, cap: number): 'ok' | 'near' | 'over' {
  if (total > cap) return 'over';
  if (total >= 0.8 * cap) return 'near';
  return 'ok';
}

/**
 * Usual bedtime: median sleep start of the last 14 worn nights (nights with
 * real sleep data), as minutes after NOON, so 10 PM and 12:30 AM sort right.
 * `nights` newest first. Null if there are none.
 */
export function usualBedtimeMinutes(nights: (SleepNight | undefined)[]): number | null {
  const mins: number[] = [];
  for (const n of nights) {
    if (mins.length >= BEDTIME_NIGHTS) break;
    if (!n || !hasSleep(n) || !n.sleepStartLocal) continue;
    const m = n.sleepStartLocal.match(/T(\d{2}):(\d{2})/);
    if (!m) continue;
    mins.push((Number(m[1]) * 60 + Number(m[2]) + 12 * 60) % 1440);
  }
  const med = median(mins);
  return med == null ? null : Math.round(med);
}

/** Tonight's bedtime for `date` (YYYY-MM-DD) from minutes after noon. */
export function bedtimeOn(date: string, minutesAfterNoon: number): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12, minutesAfterNoon);
}

/**
 * Rough estimate of mg still active at bedtime: each entry decays with a
 * 5-hour half-life. Entries after bedtime don't count.
 */
export function activeAt(entries: Pick<CaffeineEntry, 'time' | 'mg'>[], at: Date, halfLifeHours = HALF_LIFE_HOURS): number {
  let sum = 0;
  for (const e of entries) {
    const hours = (at.getTime() - new Date(e.time).getTime()) / 3600000;
    if (hours < 0) continue;
    sum += e.mg * Math.pow(0.5, hours / halfLifeHours);
  }
  return sum;
}
