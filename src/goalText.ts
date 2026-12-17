// A goal version in words (goals.csv and the labs "Changed between draws" list).
import type { NutrientGoal, Target } from './db';
import { goalText } from './food/nutrientGoals';
import { WEEKDAYS } from './goals';
import { hoursMinutes } from './readiness';

export const GOAL_NAME: Record<Target['kind'], string> = {
  water: 'Water',
  caffeine: 'Caffeine',
  sleep: 'Sleep',
  weight: 'Weight',
  food: 'Food',
  eatingWindow: 'Eating window',
};

/** [goal name, value in words]. */
export function describeGoal(t: Target): [string, string] {
  if (t.kind === 'water') {
    const base =
      t.mode === 'fixed'
        ? `${t.fixedOz} fl oz a day`
        : `Ramp: ${t.startOz} fl oz from the week of ${t.rampStart}, +${t.stepOz} fl oz each ${WEEKDAYS[t.stepDay]}, up to ${t.goalOz} fl oz`;
    return ['Water', `${base}; +${t.activeBonusOz} fl oz on days with ${t.activeMinutes}+ exercise min`];
  }
  if (t.kind === 'caffeine') return ['Caffeine', `${t.capMg} mg a day; late at or after ${t.cutoff}`];
  if (t.kind === 'weight')
    return [
      'Weight',
      `Start ${t.startLb != null ? `${t.startLb} lb` : `first weigh-in on or after ${t.fromDate}`}; target ${t.targetLb != null ? `${t.targetLb} lb` : 'start × 0.95'}`,
    ];
  if (t.kind === 'food') return ['Food', `Carbs ≤ ${t.mealCarbsG} g per meal and ≤ ${t.dayCarbsG} g per day; fiber ${t.fiberG} g a day`];
  if (t.kind === 'eatingWindow') return ['Eating window', t.enabled ? `On: ${t.start}–${t.end}` : 'Off'];
  return ['Sleep', `${hoursMinutes(t.targetMin)} asleep (${t.targetMin} min)`];
}

/** A nutrient goal version (D58) in words: ["Food goal", "Carbs ≤ 50 g per meal"] ("… (deleted)" for an ended version). */
export function describeNutrientGoal(g: NutrientGoal): [string, string] {
  return ['Food goal', g.ended ? `${goalText(g)} (deleted)` : goalText(g)];
}
