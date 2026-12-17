// Flexible nutrient goals (D58): any nutrient key, per meal or per day, as a
// max, a min or a range. Each goal is a list of versions (same goalId) by start
// date; deleting a goal adds an `ended` version from a date, so past days keep
// it (D32). Pure functions first, then the Dexie reads/writes. Tested in
// nutrientGoals.test.ts.
import type { FoodTarget, GoalPeriod, GoalType, HealthDB, NutrientGoal } from '../db';
import { foodNutrient, fmtNutrient, unitOf } from './nutrients';

/** Where Plan v1's starting goals came from (the old food target). */
export const LEGACY_GOAL_IDS = { mealCarbs: 'carbs-meal', dayCarbs: 'carbs-day', dayFiber: 'fiber-day' } as const;

type NewVersion = Omit<NutrientGoal, 'id' | 'createdAt' | 'source'>;

/**
 * A food target (versions 10–11) as nutrient goal versions: carbs ≤ per meal,
 * carbs ≤ per day, fiber ≥ per day, all starting on the target's date.
 */
export function fromFoodTarget(t: Pick<FoodTarget, 'mealCarbsG' | 'dayCarbsG' | 'fiberG' | 'startDate'>): NewVersion[] {
  const base = { startDate: t.startDate, ended: false, min: null, max: null };
  return [
    { ...base, goalId: LEGACY_GOAL_IDS.mealCarbs, key: 'carbs', period: 'meal', type: 'max', max: t.mealCarbsG },
    { ...base, goalId: LEGACY_GOAL_IDS.dayCarbs, key: 'carbs', period: 'day', type: 'max', max: t.dayCarbsG },
    { ...base, goalId: LEGACY_GOAL_IDS.dayFiber, key: 'fiber', period: 'day', type: 'min', min: t.fiberG },
  ];
}

/**
 * Every food target version → nutrient goal versions. A goal only gets a new
 * version when its value changed, so an unchanged fiber goal stays one version.
 */
export function migrateFoodTargets(targets: Pick<FoodTarget, 'mealCarbsG' | 'dayCarbsG' | 'fiberG' | 'startDate' | 'id'>[]): NewVersion[] {
  const sorted = [...targets].sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.id ?? 0) - (b.id ?? 0));
  const last = new Map<string, NewVersion>();
  const out: NewVersion[] = [];
  for (const t of sorted)
    for (const v of fromFoodTarget(t)) {
      const prev = last.get(v.goalId);
      if (prev && prev.min === v.min && prev.max === v.max) continue;
      if (prev && prev.startDate === v.startDate) out.splice(out.indexOf(prev), 1); // same day: the later one wins
      out.push(v);
      last.set(v.goalId, v);
    }
  return out;
}

const byStart = (a: NutrientGoal, b: NutrientGoal) => a.startDate.localeCompare(b.startDate) || (a.id ?? 0) - (b.id ?? 0);

/** The versions of each goal, oldest first, goals in the order they were first added. */
export function goalHistories(all: NutrientGoal[]): { goalId: string; versions: NutrientGoal[] }[] {
  const map = new Map<string, NutrientGoal[]>();
  for (const v of [...all].sort((a, b) => (a.id ?? 0) - (b.id ?? 0))) {
    if (!map.has(v.goalId)) map.set(v.goalId, []);
    map.get(v.goalId)!.push(v);
  }
  return [...map].map(([goalId, versions]) => ({ goalId, versions: versions.sort(byStart) }));
}

/** The version of one goal in effect on `date` (null before its first version or after it ended). */
export function versionOn(versions: NutrientGoal[], date: string): NutrientGoal | null {
  let found: NutrientGoal | null = null;
  for (const v of [...versions].sort(byStart)) if (v.startDate <= date) found = v;
  return found && !found.ended ? found : null;
}

/** Every goal in effect on a date (optionally only one period). */
export function goalsOn(all: NutrientGoal[], date: string, period?: GoalPeriod): NutrientGoal[] {
  return goalHistories(all)
    .map((h) => versionOn(h.versions, date))
    .filter((v): v is NutrientGoal => v != null && (period == null || v.period === period));
}

/** Goals to list on the Goals page: in effect today, or starting later. */
export function listedGoals(all: NutrientGoal[], today: string): { goalId: string; current: NutrientGoal | null; next: NutrientGoal | null; versions: NutrientGoal[] }[] {
  return goalHistories(all)
    .map((h) => {
      const current = versionOn(h.versions, today);
      const next = h.versions.find((v) => v.startDate > today && !v.ended) ?? null;
      return { ...h, current, next };
    })
    .filter((h) => h.current || h.next);
}

// ---- status
/** over = above a max (amber); met = at/over a min or inside a range (mint); ok = under a max; under = below a min (neutral). */
export type GoalStatus = 'ok' | 'over' | 'met' | 'under';

/**
 * A goal against a total. Exactly at a max is fine; exactly at a min is met.
 * A min never turns amber during the day.
 */
export function goalStatus(g: Pick<NutrientGoal, 'type' | 'min' | 'max'>, value: number): GoalStatus {
  if (g.max != null && g.type !== 'min' && value > g.max) return 'over';
  if (g.type === 'max') return 'ok';
  return g.min != null && value >= g.min ? 'met' : 'under';
}

/** The number the bar fills toward: the max, or the min for a min goal. */
export const barMax = (g: Pick<NutrientGoal, 'type' | 'min' | 'max'>) => (g.type === 'min' ? g.min ?? 0 : g.max ?? g.min ?? 0);

/** CSS color for a status (design tokens). */
export const STATUS_COLOR: Record<GoalStatus, string> = {
  ok: 'var(--c-accent)',
  met: 'var(--c-accent)',
  over: 'var(--c-moderate)',
  under: 'var(--c-muted)',
};

const unitText = (key: string) => unitOf(key) ?? 'g';
const num = (key: string, v: number | null) => (v == null ? '—' : fmtNutrient(v, unitText(key) as never));

/** "≤ 50 g", "≥ 35 g", "60–100 g". */
export function goalValueText(g: Pick<NutrientGoal, 'key' | 'type' | 'min' | 'max'>): string {
  const u = unitText(g.key);
  if (g.type === 'max') return `≤ ${num(g.key, g.max)} ${u}`;
  if (g.type === 'min') return `≥ ${num(g.key, g.min)} ${u}`;
  return `${num(g.key, g.min)}–${num(g.key, g.max)} ${u}`;
}

export const PERIOD_TEXT: Record<GoalPeriod, string> = { meal: 'per meal', day: 'per day' };
export const TYPE_TEXT: Record<GoalType, string> = { max: 'At most', min: 'At least', range: 'Between' };

/** "Carbs ≤ 50 g per meal". */
export function goalText(g: Pick<NutrientGoal, 'key' | 'type' | 'min' | 'max' | 'period'>): string {
  return `${foodNutrient(g.key)?.name ?? g.key} ${goalValueText(g)} ${PERIOD_TEXT[g.period]}`;
}

/** Checks a goal form. Returns an error message, or null when it can be saved. */
export function goalError(g: Pick<NutrientGoal, 'key' | 'type' | 'min' | 'max' | 'startDate'>): string | null {
  if (!foodNutrient(g.key)) return 'Pick a nutrient.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(g.startDate)) return 'Pick a start date.';
  const ok = (v: number | null) => v != null && Number.isFinite(v) && v >= 0;
  if ((g.type === 'max' || g.type === 'range') && !ok(g.max)) return 'Enter the most.';
  if ((g.type === 'min' || g.type === 'range') && !ok(g.min)) return 'Enter the least.';
  if (g.type === 'range' && g.min! > g.max!) return 'The least must not be above the most.';
  return null;
}

// ---- Dexie
export const NUTRIENT_GOALS_EVENT = 'phred:goals-changed'; // same event as the other goals
const notify = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(NUTRIENT_GOALS_EVENT));

const newGoalId = () => `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export interface GoalInput {
  goalId: string | null; // null = a new goal
  key: string;
  period: GoalPeriod;
  type: GoalType;
  min: number | null;
  max: number | null;
  startDate: string;
}

/** What a save or delete changed, for Undo. */
export interface GoalChange {
  added: number | null;
  removed: NutrientGoal[];
}

/**
 * Saves a version of a goal starting `startDate`. A version already on that
 * date is replaced; later versions are removed (this value applies from
 * then on). Unused bounds are stored as null.
 */
export async function saveNutrientGoal(db: HealthDB, input: GoalInput, now = new Date()): Promise<GoalChange & { goalId: string }> {
  const goalId = input.goalId ?? newGoalId();
  const row: NutrientGoal = {
    goalId,
    startDate: input.startDate,
    key: input.key,
    period: input.period,
    type: input.type,
    min: input.type === 'max' ? null : input.min,
    max: input.type === 'min' ? null : input.max,
    ended: false,
    source: 'manual',
    createdAt: now.toISOString(),
  };
  const change = await replaceFrom(db, goalId, input.startDate, row);
  notify();
  return { ...change, goalId };
}

/** Deletes a goal from `fromDate` on (days before keep it). */
export async function endNutrientGoal(db: HealthDB, goalId: string, fromDate: string, now = new Date()): Promise<GoalChange> {
  const versions = await db.nutrientGoals.where('goalId').equals(goalId).toArray();
  const base = versionOn(versions, fromDate) ?? [...versions].sort(byStart)[0];
  if (!base) return { added: null, removed: [] };
  const { id: _id, ...rest } = base;
  const change = await replaceFrom(db, goalId, fromDate, { ...rest, startDate: fromDate, ended: true, createdAt: now.toISOString() });
  notify();
  return change;
}

async function replaceFrom(db: HealthDB, goalId: string, date: string, row: NutrientGoal): Promise<GoalChange> {
  return db.transaction('rw', db.nutrientGoals, async () => {
    const removed = (await db.nutrientGoals.where('goalId').equals(goalId).toArray()).filter((v) => v.startDate >= date);
    await db.nutrientGoals.bulkDelete(removed.map((v) => v.id!));
    const added = (await db.nutrientGoals.add(row)) as number;
    return { added, removed };
  });
}

/** Undo of a save or delete: the new row goes, the replaced rows come back. */
export async function undoGoalChange(db: HealthDB, c: GoalChange): Promise<void> {
  await db.transaction('rw', db.nutrientGoals, async () => {
    if (c.added != null) await db.nutrientGoals.delete(c.added);
    if (c.removed.length) await db.nutrientGoals.bulkPut(c.removed);
  });
  notify();
}
