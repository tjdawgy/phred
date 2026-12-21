// Manual workouts (D74), pure: the types offered, the gym-day default, form checks.
import type { ManualWorkout } from '../db';

/** Types always offered (in this order); any type typed under Other is offered after them. */
export const MANUAL_TYPES = ['Basketball', 'Walk', 'Run', 'Bike', 'Row', 'Elliptical', 'Stair stepper', 'Hike', 'Strength'] as const;

/** Types that count as a gym day unless the toggle is turned off. */
export const GYM_DAY_TYPES = ['Bike', 'Row', 'Elliptical', 'Stair stepper', 'Strength'];

const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** "Counts as a gym day" starts on for Bike, Row, Elliptical, Stair stepper and Strength; off for the rest. */
export const defaultGymDay = (type: string) => GYM_DAY_TYPES.some((t) => key(t) === key(type));

/** A typed type, tidied: a built-in type keeps its own spelling ("bike" → "Bike"). */
export function tidyType(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return MANUAL_TYPES.find((m) => key(m) === key(t)) ?? t;
}

/** Custom types typed before (not built in, not "Other"), most recent first, one per spelling (any case). */
export function customTypes(rows: Pick<ManualWorkout, 'type' | 'start'>[]): string[] {
  const seen = new Map<string, string>();
  for (const r of [...rows].sort((a, b) => b.start.localeCompare(a.start))) {
    const k = key(r.type);
    if (!k || k === 'other' || MANUAL_TYPES.some((m) => key(m) === k) || seen.has(k)) continue;
    seen.set(k, r.type);
  }
  return [...seen.values()];
}

export interface ManualForm {
  type: string;
  minutes: string;
  miles: string;
  effort: number | null;
  zone2: string;
}

export interface ManualValues {
  type: string;
  durationMin: number;
  distanceMi: number | null;
  effort: number | null;
  zone2Min: number | null;
}

const decimal = (s: string) => {
  const t = s.trim().replace(',', '.');
  return /^\d+(\.\d+)?$|^\.\d+$/.test(t) ? Number(t) : null;
};

/** The form's values, or what's wrong in words. */
export function checkManual(f: ManualForm): { values: ManualValues } | { error: string } {
  const type = tidyType(f.type);
  if (!type) return { error: 'Pick a type (or type one under Other).' };
  const minutes = decimal(f.minutes);
  if (minutes == null || minutes <= 0) return { error: 'Type how many minutes it took.' };
  if (minutes > 24 * 60) return { error: 'That’s more than a day.' };
  let distanceMi: number | null = null;
  if (f.miles.trim()) {
    distanceMi = decimal(f.miles);
    if (distanceMi == null || distanceMi <= 0) return { error: 'Type the distance in miles, or leave it blank.' };
  }
  let zone2Min: number | null = null;
  if (f.zone2.trim()) {
    zone2Min = decimal(f.zone2);
    if (zone2Min == null) return { error: 'Type the Zone 2 minutes as a number, or leave it blank.' };
    if (zone2Min > minutes) return { error: 'Zone 2 minutes can’t be more than the workout’s minutes.' };
  }
  if (f.effort != null && (!Number.isInteger(f.effort) || f.effort < 1 || f.effort > 10)) return { error: 'Effort is 1 to 10.' };
  return { values: { type, durationMin: Math.round(minutes), distanceMi: distanceMi == null ? null : Math.round(distanceMi * 100) / 100, effort: f.effort, zone2Min: zone2Min == null ? null : Math.round(zone2Min) } };
}
