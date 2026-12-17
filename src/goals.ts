// Goals: every target Phred uses, stored as versions (see CLAUDE.md "Goals").
// The numbers below are ONLY the first-run starting values; everything reads
// the stored goal in effect on a date, and every goal is edited on the Goals page.
import { useEffect, useState } from 'react';
import type { CaffeineTarget, EatingWindowTarget, FoodTarget, HealthDB, NutrientGoal, SleepTarget, Target, WaterTarget, WeightTarget } from './db';
import { fromFoodTarget } from './food/nutrientGoals';
import { daysBetween, weekdayOnOrBefore } from './logging/day';
import { isoDate } from './util/time';

type NewGoal<T> = Omit<T, 'id' | 'startDate'>;
export type NewGoalAny =
  | NewGoal<WaterTarget>
  | NewGoal<CaffeineTarget>
  | NewGoal<SleepTarget>
  | NewGoal<WeightTarget>
  | NewGoal<EatingWindowTarget>;

export const INITIAL_GOALS: {
  water: NewGoal<WaterTarget>;
  caffeine: NewGoal<CaffeineTarget>;
  sleep: NewGoal<SleepTarget>;
  weight: NewGoal<WeightTarget>;
  food: NewGoal<FoodTarget>;
  eatingWindow: NewGoal<EatingWindowTarget>;
} = {
  water: {
    kind: 'water',
    mode: 'ramp',
    fixedOz: 95,
    rampStart: '2026-12-15',
    startOz: 75,
    stepOz: 10,
    stepDay: 1, // Monday
    goalOz: 95,
    activeBonusOz: 15,
    activeMinutes: 45,
    source: 'manual',
  },
  caffeine: { kind: 'caffeine', capMg: 190, cutoff: '14:00', source: 'manual' },
  sleep: { kind: 'sleep', targetMin: 450, source: 'manual' },
  // Start = first weigh-in on or after this date; target = start × 0.95 (D40).
  weight: { kind: 'weight', fromDate: '2026-12-15', startLb: null, targetLb: null, source: 'manual' },
  // Plan v1's carb limits per meal and per day and fiber goal (D51). Since D58 these
  // are only the starting nutrient goals (see INITIAL_NUTRIENT_GOALS); this entry is
  // also what migrateToV10 adds to older data (moved by migrateToV12).
  food: { kind: 'food', mealCarbsG: 50, dayCarbsG: 150, fiberG: 35, source: 'manual' },
  // Off until turned on; these times are what it starts with (D52).
  eatingWindow: { kind: 'eatingWindow', enabled: false, start: '10:30', end: '18:30', source: 'manual' },
};
/** Start date for the first versions (the water ramp's first week). */
export const INITIAL_GOALS_DATE = '2026-12-15';

/** The starting nutrient goals (D58): carbs ≤ 50 g per meal, ≤ 150 g per day, fiber ≥ 35 g per day. Deletable. */
export const INITIAL_NUTRIENT_GOALS = fromFoodTarget({ ...INITIAL_GOALS.food, startDate: INITIAL_GOALS_DATE });

export type GoalKind = Exclude<Target['kind'], 'food'>;
type ByKind = {
  water: WaterTarget;
  caffeine: CaffeineTarget;
  sleep: SleepTarget;
  weight: WeightTarget;
  eatingWindow: EatingWindowTarget;
};

/** All versions of every goal, grouped by kind. */
export interface Goals {
  water: WaterTarget[];
  caffeine: CaffeineTarget[];
  sleep: SleepTarget[];
  weight: WeightTarget[];
  eatingWindow: EatingWindowTarget[];
  /** Nutrient goals (D58), every version of every goal. */
  nutrients: NutrientGoal[];
}

/**
 * The version in effect on `date`: the latest starting on or before it (the
 * earliest for dates before any version). Falls back to the first-run values.
 */
export function goalOn<K extends GoalKind>(goals: Goals, kind: K, date: string): ByKind[K] {
  const versions = [...goals[kind]] as ByKind[K][];
  versions.sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.id ?? 0) - (b.id ?? 0));
  let found = versions[0];
  for (const v of versions) if (v.startDate <= date) found = v;
  return found ?? ({ ...INITIAL_GOALS[kind], startDate: INITIAL_GOALS_DATE } as unknown as ByKind[K]);
}

export interface WaterGoal {
  baseOz: number;
  bonusOz: number; // active-day bonus (0 if not active)
  totalOz: number;
}

/**
 * Fixed: fixedOz. Ramp: startOz the week of rampStart, +stepOz on each stepDay
 * after it, up to goalOz. Bonus: +activeBonusOz when COROS exercise minutes ≥
 * activeMinutes that day.
 */
export function waterGoal(t: Omit<WaterTarget, 'id'>, date: string, exerciseMin: number | null | undefined): WaterGoal {
  let baseOz: number;
  if (t.mode === 'fixed') baseOz = t.fixedOz;
  else {
    const steps = Math.max(0, Math.floor(daysBetween(weekdayOnOrBefore(t.rampStart, t.stepDay), date) / 7));
    const ramped = t.startOz + steps * t.stepOz;
    baseOz = t.stepOz >= 0 ? Math.min(t.goalOz, ramped) : Math.max(t.goalOz, ramped);
  }
  const bonusOz = exerciseMin != null && exerciseMin >= t.activeMinutes ? t.activeBonusOz : 0;
  return { baseOz, bonusOz, totalOz: baseOz + bonusOz };
}

export const GOAL_KINDS = ['water', 'caffeine', 'sleep', 'weight', 'eatingWindow'] as const;

/**
 * Adds a first version of any goal that has none (fresh install), and the
 * starting nutrient goals when there are no nutrient goal rows at all (deleting
 * a goal keeps an "ended" row, so they never come back). Idempotent.
 */
export async function ensureGoals(db: HealthDB): Promise<void> {
  await db.transaction('rw', db.targets, db.nutrientGoals, async () => {
    for (const kind of GOAL_KINDS) {
      if ((await db.targets.where('kind').equals(kind).count()) === 0)
        await db.targets.add({ ...INITIAL_GOALS[kind], startDate: INITIAL_GOALS_DATE } as Target);
    }
    if ((await db.nutrientGoals.count()) === 0) {
      const createdAt = new Date().toISOString();
      for (const g of INITIAL_NUTRIENT_GOALS) await db.nutrientGoals.add({ ...g, source: 'manual', createdAt });
    }
  });
}

export async function loadGoals(db: HealthDB): Promise<Goals> {
  await ensureGoals(db);
  const [all, nutrients] = await Promise.all([db.targets.toArray(), db.nutrientGoals.toArray()]);
  return {
    water: all.filter((t): t is WaterTarget => t.kind === 'water'),
    caffeine: all.filter((t): t is CaffeineTarget => t.kind === 'caffeine'),
    sleep: all.filter((t): t is SleepTarget => t.kind === 'sleep'),
    weight: all.filter((t): t is WeightTarget => t.kind === 'weight'),
    eatingWindow: all.filter((t): t is EatingWindowTarget => t.kind === 'eatingWindow'),
    nutrients,
  };
}

/**
 * Save a goal as a new version starting `today`, so past days keep the goal
 * they had. A second save on the same day updates that day's version.
 */
export async function saveGoal(db: HealthDB, goal: NewGoalAny, today = isoDate(new Date())) {
  const versions = await db.targets.where('kind').equals(goal.kind).toArray();
  const same = versions.find((v) => v.startDate === today);
  const row = { ...goal, startDate: today, source: 'manual' } as Target;
  if (same?.id != null) await db.targets.put({ ...row, id: same.id });
  else await db.targets.add(row);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(GOALS_EVENT));
}

export const GOALS_EVENT = 'phred:goals-changed';

/** Goals, reloaded when they change. */
export function useGoals(db: HealthDB): Goals | null {
  const [goals, setGoals] = useState<Goals | null>(null);
  useEffect(() => {
    const load = () => loadGoals(db).then(setGoals);
    load();
    window.addEventListener(GOALS_EVENT, load);
    return () => window.removeEventListener(GOALS_EVENT, load);
  }, [db]);
  return goals;
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
