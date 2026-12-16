// Water and caffeine targets. Formula and defaults are in CLAUDE.md.
import type { CaffeineTarget, Target, WaterTarget } from '../db';
import { daysBetween, mondayOnOrBefore } from './day';

export const DEFAULT_WATER: Omit<WaterTarget, 'id'> = {
  kind: 'water',
  startDate: '2026-12-15',
  rampStart: '2026-12-15',
  startOz: 75,
  stepOz: 10,
  goalOz: 95,
  activeBonusOz: 15,
  activeMinutes: 45,
  source: 'manual',
};

export const DEFAULT_CAFFEINE: Omit<CaffeineTarget, 'id'> = {
  kind: 'caffeine',
  startDate: '2026-12-15',
  capMg: 190,
  cutoff: '14:00',
  source: 'manual',
};

/**
 * The target version in effect on `date`: the latest one starting on or before
 * it (the earliest one for dates before any version).
 */
export function targetFor<T extends Target>(versions: T[], date: string): T | null {
  const sorted = [...versions].sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.id ?? 0) - (b.id ?? 0));
  let found: T | null = sorted[0] ?? null;
  for (const v of sorted) if (v.startDate <= date) found = v;
  return found;
}

export interface WaterGoal {
  baseOz: number;
  bonusOz: number; // active-day bonus (0 if not active)
  totalOz: number;
}

/**
 * Base: startOz in the ramp's first week, +stepOz each Monday after, up to goalOz.
 * Bonus: +activeBonusOz when COROS exercise minutes ≥ activeMinutes that day.
 */
export function waterGoal(t: Omit<WaterTarget, 'id'>, date: string, exerciseMin: number | null | undefined): WaterGoal {
  const weeks = Math.max(0, Math.floor(daysBetween(mondayOnOrBefore(t.rampStart), date) / 7));
  const ramped = t.startOz + weeks * t.stepOz;
  const baseOz = t.stepOz >= 0 ? Math.min(t.goalOz, ramped) : Math.max(t.goalOz, ramped);
  const bonusOz = exerciseMin != null && exerciseMin >= t.activeMinutes ? t.activeBonusOz : 0;
  return { baseOz, bonusOz, totalOz: baseOz + bonusOz };
}
