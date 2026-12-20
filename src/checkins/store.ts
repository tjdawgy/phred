// Reading and writing check-ins and tags (Dexie), plus change notifications.
import { useEffect, useState } from 'react';
import type { Checkin, CheckinKind, HealthDB, Tag } from '../db';
import { isoWithOffset } from '../util/time';
import { cleanLabel, labelKey, sortTags, starterTags } from './checkins';

const EVENT = 'phred:checkins-changed';
export const CHECKINS_EVENT = EVENT;
export const notifyCheckins = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(EVENT));

/** A number that goes up whenever check-ins or tags change. */
export function useCheckinsVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const on = () => setV((x) => x + 1);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return v;
}

// ---- check-ins
export interface CheckinInput {
  date: string;
  kind: CheckinKind;
  answers: Record<string, number | null>;
  tagIds: string[];
  note: string;
  /** Night only (D75); ignored for morning. */
  grateful?: string;
}

export const getCheckin = (db: HealthDB, date: string, kind: CheckinKind) =>
  db.checkins.where('[date+kind]').equals([date, kind]).first();

/** Saves the check-in for that date and kind, replacing any earlier one. */
export async function saveCheckin(db: HealthDB, c: CheckinInput, now = isoWithOffset()): Promise<number> {
  const id = await db.transaction('rw', db.checkins, async () => {
    const old = await getCheckin(db, c.date, c.kind);
    const row: Checkin = {
      date: c.date,
      kind: c.kind,
      answers: { ...c.answers },
      tagIds: [...new Set(c.tagIds)],
      note: c.note.trim(),
      ...(c.kind === 'night' ? { grateful: (c.grateful ?? '').trim() } : {}),
      source: 'manual',
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
    };
    if (old?.id != null) {
      await db.checkins.put({ ...row, id: old.id });
      return old.id;
    }
    return (await db.checkins.add(row)) as number;
  });
  notifyCheckins();
  return id;
}

export async function deleteCheckin(db: HealthDB, id: number) {
  await db.checkins.delete(id);
  notifyCheckins();
}

/** Check-ins on any of these dates. */
export const checkinsOn = (db: HealthDB, dates: string[]) => db.checkins.where('date').anyOf(dates).toArray();

// ---- tags
/** Adds any starter tag that's missing (fresh install). Never changes existing tags. */
export async function ensureTags(db: HealthDB): Promise<void> {
  const existing = await db.tags.toArray();
  if (existing.length >= starterTags().length && starterTags().every((t) => existing.some((e) => e.id === t.id))) return;
  await db.transaction('rw', db.tags, async () => {
    for (const t of starterTags()) if (!(await db.tags.get(t.id))) await db.tags.add(t);
  });
}

export async function listTags(db: HealthDB): Promise<Tag[]> {
  await ensureTags(db);
  return sortTags(await db.tags.toArray());
}

/**
 * "+ New tag": returns the id of the tag with that label. An existing tag with
 * the same name (any case) is reused, and shown again if it was hidden.
 */
export async function addTag(db: HealthDB, label: string, now = isoWithOffset()): Promise<string | null> {
  const clean = cleanLabel(label);
  if (!clean) return null;
  const id = await db.transaction('rw', db.tags, async () => {
    const same = (await db.tags.toArray()).find((t) => labelKey(t.label) === labelKey(clean));
    if (same) {
      if (same.hidden) await db.tags.update(same.id, { hidden: false });
      return same.id;
    }
    const slug = labelKey(clean).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tag';
    let newId = `${slug}-${Date.now().toString(36)}`;
    while (await db.tags.get(newId)) newId += 'x';
    await db.tags.add({ id: newId, label: clean, hidden: false, createdAt: now });
    return newId;
  });
  notifyCheckins();
  return id;
}

/** Rename a tag. Returns an error message, or null when saved. */
export async function renameTag(db: HealthDB, id: string, label: string): Promise<string | null> {
  const clean = cleanLabel(label);
  if (!clean) return 'Type a name.';
  const all = await db.tags.toArray();
  if (all.some((t) => t.id !== id && labelKey(t.label) === labelKey(clean))) return `There's already a tag called "${clean}".`;
  await db.tags.update(id, { label: clean });
  notifyCheckins();
  return null;
}

export async function setTagHidden(db: HealthDB, id: string, hidden: boolean) {
  await db.tags.update(id, { hidden });
  notifyCheckins();
}
