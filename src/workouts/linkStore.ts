// Linking COROS workouts to lifting sessions (D81), Dexie side. Links live on the session
// (`corosIds`); a COROS workout links to at most one session.
import type { HealthDB } from '../db';
import { isoWithOffset } from '../util/time';
import { linkedIds } from './links';
import { notifyLifting } from './store';

export type LinkResult = 'linked' | 'already' | 'linked-elsewhere' | 'missing';

/** Links a COROS workout to a session. Refused when it's linked to another session (unlink it there first). */
export async function linkWorkout(db: HealthDB, sessionId: number, labelId: string): Promise<LinkResult> {
  const r = await db.transaction('rw', db.workoutSessions, async (): Promise<LinkResult> => {
    const s = await db.workoutSessions.get(sessionId);
    if (!s) return 'missing';
    if (linkedIds(s).includes(labelId)) return 'already';
    const other = (await db.workoutSessions.toArray()).find((x) => x.id !== sessionId && linkedIds(x).includes(labelId));
    if (other) return 'linked-elsewhere';
    await db.workoutSessions.update(sessionId, { corosIds: [...linkedIds(s), labelId], updatedAt: isoWithOffset() });
    return 'linked';
  });
  notifyLifting();
  return r;
}

export async function unlinkWorkout(db: HealthDB, sessionId: number, labelId: string): Promise<void> {
  await db.transaction('rw', db.workoutSessions, async () => {
    const s = await db.workoutSessions.get(sessionId);
    if (!s) return;
    await db.workoutSessions.update(sessionId, { corosIds: linkedIds(s).filter((x) => x !== labelId), updatedAt: isoWithOffset() });
  });
  notifyLifting();
}

/** "Not this one": that workout is never suggested for that session again (it can still be linked by hand). */
export async function dismissSuggestion(db: HealthDB, sessionId: number, labelId: string, now = new Date()): Promise<number | null> {
  const existing = await db.linkDismissals.where('[sessionId+labelId]').equals([sessionId, labelId]).first();
  if (existing) return null;
  const id = (await db.linkDismissals.add({ sessionId, labelId, at: isoWithOffset(now) })) as number;
  notifyLifting();
  return id;
}

/** Undo of "Not this one". */
export async function undismiss(db: HealthDB, id: number) {
  await db.linkDismissals.delete(id);
  notifyLifting();
}
