// Per-day water and caffeine summaries from loaded data.
import type { CaffeineEntry, CaffeineTarget, WaterEntry, WaterTarget } from '../db';
import { anyLate, capStatus, lastTime, totalMg } from './caffeine';
import { waterTotal } from './store';
import { DEFAULT_CAFFEINE, DEFAULT_WATER, targetFor, waterGoal, type WaterGoal } from './targets';

export interface WaterDay {
  totalOz: number;
  goal: WaterGoal;
}

export function waterDay(
  date: string,
  water: WaterEntry[],
  caffeine: CaffeineEntry[],
  targets: WaterTarget[],
  exerciseMin: number | null | undefined,
): WaterDay {
  const t = targetFor(targets, date) ?? DEFAULT_WATER;
  return { totalOz: waterTotal(date, water, caffeine), goal: waterGoal(t, date, exerciseMin) };
}

export interface CaffeineDay {
  entries: CaffeineEntry[];
  totalMg: number;
  capMg: number;
  cutoff: string;
  late: boolean;
  last: string | null;
  status: 'ok' | 'near' | 'over';
}

export function caffeineDay(date: string, caffeine: CaffeineEntry[], targets: CaffeineTarget[]): CaffeineDay {
  const t = targetFor(targets, date) ?? DEFAULT_CAFFEINE;
  const entries = caffeine.filter((c) => c.date === date);
  const total = totalMg(entries);
  return {
    entries,
    totalMg: total,
    capMg: t.capMg,
    cutoff: t.cutoff,
    late: anyLate(entries, t.cutoff),
    last: lastTime(entries),
    status: capStatus(total, t.capMg),
  };
}

/** Number display: 42, 8.5 */
export const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** "2:00 PM" from "14:00". */
export function cutoffLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
