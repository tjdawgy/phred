// Cardio (D83) and stretch (D87) items in the lifting log, pure: the machines offered, the default machine
// for a cardio item, custom names typed before, and the minutes and text used in history and CSV.
import type { WorkoutSession } from '../db';
import { exerciseKey, type SessionItem } from './program';

/** Always offered, in this order; names typed under Other come after them. */
export const MACHINES = ['Bike', 'Elliptical', 'Rower', 'Incline walk', 'Stair stepper', 'Treadmill'] as const;

/** Words in a plan item's name that mean one of the machines (the machine's own name included). */
const MACHINE_WORDS: Record<(typeof MACHINES)[number], RegExp> = {
  Bike: /\b(bike|biking|cycling|cycle)\b/i,
  Elliptical: /\belliptical\b/i,
  Rower: /\b(rower|row|rowing)\b/i,
  'Incline walk': /\bincline\b.*\bwalk(ing)?\b/i,
  'Stair stepper': /\bstair ?(stepper|climber|master)\b/i,
  Treadmill: /\btreadmill\b/i,
};

/** A typed machine, tidied: a built-in one keeps its own spelling ("bike" → "Bike"). */
export function tidyMachine(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return MACHINES.find((m) => exerciseKey(m) === exerciseKey(t)) ?? t;
}

/** The one machine a plan item's name says ("Easy bike" → Bike); none or several ("Bike or rower") → null. */
export function machineInName(name: string, custom: string[] = []): string | null {
  const exact = [...MACHINES, ...custom].find((m) => exerciseKey(m) === exerciseKey(name));
  if (exact) return exact;
  let hits = MACHINES.filter((m) => MACHINE_WORDS[m].test(name));
  // "Incline treadmill walk" is the incline walk.
  if (hits.includes('Incline walk')) hits = hits.filter((m) => m !== 'Treadmill');
  return hits.length === 1 ? hits[0] : null;
}

type SessionLike = Pick<WorkoutSession, 'startedAt' | 'items'>;
const newest = <T extends SessionLike>(sessions: T[]) => [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt));

/** Machine names typed under Other before, most recent first, one per spelling (any case). */
export function customMachines(sessions: SessionLike[]): string[] {
  const seen = new Map<string, string>();
  for (const s of newest(sessions))
    for (const i of s.items) {
      const k = i.machine ? exerciseKey(i.machine) : '';
      if (!k || k === 'other' || MACHINES.some((m) => exerciseKey(m) === k) || seen.has(k)) continue;
      seen.set(k, i.machine!);
    }
  return [...seen.values()];
}

/** The machine used the last time this cardio item was ticked off. */
export function lastMachine(name: string, sessions: SessionLike[]): string | null {
  for (const s of newest(sessions)) {
    const hit = s.items.find((i) => i.kind === 'cardio' && i.done && i.machine && exerciseKey(i.name) === exerciseKey(name));
    if (hit) return hit.machine!;
  }
  return null;
}

/** Default: the plan item's name if it is a machine, else the machine used last time for it, else none. */
export const defaultMachine = (name: string, sessions: SessionLike[]): string | null => machineInName(name, customMachines(sessions)) ?? lastMachine(name, sessions);

/** Minutes done: as typed; items from before D83 (cardio) / D87 (stretch) have only the plan's. */
export const actualMinutes = (i: Pick<SessionItem, 'actualMin' | 'minutes'>): number | null => (i.actualMin === undefined ? i.minutes : i.actualMin);

type TimedKind = 'cardio' | 'stretch';
const BOTH: TimedKind[] = ['cardio', 'stretch'];

/** Cardio and stretch items ticked off in a session, in the plan's order. */
export const doneTimed = (s: Pick<WorkoutSession, 'items'>, kinds: TimedKind[] = BOTH): SessionItem[] => s.items.filter((i) => i.done && kinds.some((k) => k === i.kind));

/** "Bike 25 min · After-lift stretch 4 min" ('' = none done). The machine (cardio), else the item's name. */
export const timedText = (s: Pick<WorkoutSession, 'items'>, sep = ' · ', kinds: TimedKind[] = BOTH): string =>
  doneTimed(s, kinds)
    .map((i) => {
      const min = actualMinutes(i);
      return `${i.machine || i.name}${min == null ? '' : ` ${min} min`}`;
    })
    .join(sep);
