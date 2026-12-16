// Per-day water and caffeine summaries, against the goal in effect that day.
import type { CaffeineEntry, WaterEntry } from '../db';
import { goalOn, waterGoal, type Goals, type WaterGoal } from '../goals';
import { anyLate, capStatus, lastTime, totalMg } from './caffeine';
import { waterTotal } from './store';

export interface WaterDay {
  totalOz: number;
  goal: WaterGoal;
}

export function waterDay(date: string, water: WaterEntry[], caffeine: CaffeineEntry[], goals: Goals, exerciseMin: number | null | undefined): WaterDay {
  return { totalOz: waterTotal(date, water, caffeine), goal: waterGoal(goalOn(goals, 'water', date), date, exerciseMin) };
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

export function caffeineDay(date: string, caffeine: CaffeineEntry[], goals: Goals): CaffeineDay {
  const t = goalOn(goals, 'caffeine', date);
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
