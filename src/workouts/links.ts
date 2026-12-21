// Linking COROS workouts to Phred lifting sessions (D81), pure. Times are compared as absolute
// instants: a session's start/end are ISO with their own offset, a COROS workout's are Unix
// seconds, so time zones and DST offsets never matter.
import type { LinkDismissal, Workout, WorkoutSession } from '../db';

/** A COROS workout starting this close to a session (before its start or after its end) is suggested (formula constant). */
export const LINK_WINDOW_MIN = 30;

type WorkoutTimes = Pick<Workout, 'startTs' | 'endTs' | 'durationSec'>;

/** A COROS workout's start and end in ms (end: endTs, else start + duration, else the start), or null with no start. */
export function corosSpan(w: WorkoutTimes): { start: number; end: number } | null {
  if (w.startTs == null) return null;
  const start = w.startTs * 1000;
  const end = w.endTs != null ? w.endTs * 1000 : start + (w.durationSec ?? 0) * 1000;
  return { start, end: Math.max(start, end) };
}

/** A session's start and end in ms (no end: the start). */
export function sessionSpan(s: Pick<WorkoutSession, 'startedAt' | 'endedAt'>): { start: number; end: number } {
  const start = Date.parse(s.startedAt);
  const end = s.endedAt ? Date.parse(s.endedAt) : start;
  return { start, end: Math.max(start, end) };
}

/**
 * Whether a COROS workout belongs with a session: their times overlap, or the workout starts
 * within 30 minutes before the session's start or after its end.
 */
export function timesMatch(session: Pick<WorkoutSession, 'startedAt' | 'endedAt'>, w: WorkoutTimes): boolean {
  const c = corosSpan(w);
  if (!c) return false;
  const s = sessionSpan(session);
  const win = LINK_WINDOW_MIN * 60000;
  const overlap = c.start <= s.end && c.end >= s.start;
  const near = c.start >= s.start - win && c.start <= s.end + win;
  return overlap || near;
}

export const linkedIds = (s: Pick<WorkoutSession, 'corosIds'>) => s.corosIds ?? [];

/** labelId → the session it's linked to. */
export function linkOwners(sessions: WorkoutSession[]): Map<string, WorkoutSession> {
  const m = new Map<string, WorkoutSession>();
  for (const s of sessions) for (const id of linkedIds(s)) if (!m.has(id)) m.set(id, s);
  return m;
}

export interface LinkSuggestion {
  sessionId: number;
  labelId: string;
}

const pairKey = (sessionId: number, labelId: string) => `${sessionId}|${labelId}`;

/**
 * Suggestions still to answer: finished sessions × COROS workouts that match by time, that aren't
 * linked to any session and weren't answered "Not this one" for that session. Never linked without a tap.
 */
export function linkSuggestions(sessions: WorkoutSession[], workouts: Workout[], dismissed: Pick<LinkDismissal, 'sessionId' | 'labelId'>[]): LinkSuggestion[] {
  const owners = linkOwners(sessions);
  const no = new Set(dismissed.map((d) => pairKey(d.sessionId, d.labelId)));
  const out: LinkSuggestion[] = [];
  const done = sessions.filter((s) => s.status === 'done' && s.id != null).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const s of done)
    for (const w of workouts) {
      if (owners.has(w.labelId) || no.has(pairKey(s.id!, w.labelId))) continue;
      if (timesMatch(s, w)) out.push({ sessionId: s.id!, labelId: w.labelId });
    }
  return out;
}

/** COROS workouts that could be linked by hand to a session: that day's (or matching by time) ones not linked anywhere. */
export function linkCandidates(session: WorkoutSession, sessions: WorkoutSession[], workouts: Workout[], dateOf: (w: Workout) => string): Workout[] {
  const owners = linkOwners(sessions);
  return workouts.filter((w) => !owners.has(w.labelId) && (dateOf(w) === session.date || timesMatch(session, w)));
}

/** Shown with an unlinked COROS strength workout's own sets (D82). */
export const AUTO_REPS_NOTE = 'Reps auto-counted by the watch; log sets in Phred for accurate numbers';

/**
 * How a COROS workout's own set list shows (D82): linked to a Phred workout → collapsed (Phred's
 * sets are the real ones); an unlinked strength workout → shown, with the note; other sports → none.
 */
export function corosSetsView(w: Pick<Workout, 'isStrength'>, linked: boolean): 'none' | 'shown' | 'collapsed' {
  if (!w.isStrength) return 'none';
  return linked ? 'collapsed' : 'shown';
}
