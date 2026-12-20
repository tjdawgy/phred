// Reading and writing supplements & meds (Dexie), plus change notifications.
import { useEffect, useState } from 'react';
import type { Dose, HealthDB, SupplementItem, SupplementLog, SupplementSchedule, Taper } from '../db';
import { isoWithOffset, localToIso } from '../util/time';
import { latestSchedule, onHandDelta, repeatWeek, scheduleOn, type SupplementCtx } from './supplements';

const EVENT = 'phred:supplements-changed';
export const SUPPLEMENTS_EVENT = EVENT;
const notify = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(EVENT));

export interface SupplementData extends SupplementCtx {
  logs: SupplementLog[];
}

export async function loadSupplements(db: HealthDB, fromDate?: string): Promise<SupplementData> {
  const [items, schedules, logs] = await Promise.all([
    db.supplementItems.toArray(),
    db.supplementSchedules.toArray(),
    fromDate ? db.supplementLogs.where('date').aboveOrEqual(fromDate).toArray() : db.supplementLogs.toArray(),
  ]);
  return { items, schedules, logs };
}

/** Items, schedules and logs (from `fromDate` on), reloaded on any change. */
export function useSupplements(db: HealthDB, fromDate?: string, version = 0): SupplementData | null {
  const [data, setData] = useState<SupplementData | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => loadSupplements(db, fromDate).then((d) => live && setData(d));
    load();
    window.addEventListener(EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(EVENT, load);
    };
  }, [db, fromDate, version]);
  return data;
}

// ---- items and schedules
export type ItemInput = Omit<SupplementItem, 'id' | 'source' | 'createdAt' | 'updatedAt'>;

export interface ScheduleInput {
  effectiveFrom: string;
  doses: Dose[];
  taper: Taper | null;
}

/** Same doses and taper (ignores the effective date). */
export function sameSchedule(a: Pick<SupplementSchedule, 'doses' | 'taper'> | null, b: Pick<SupplementSchedule, 'doses' | 'taper'> | null): boolean {
  const norm = (s: Pick<SupplementSchedule, 'doses' | 'taper'> | null) =>
    JSON.stringify(s ? { doses: s.doses, taper: s.taper ?? null } : { doses: [], taper: null });
  return norm(a) === norm(b);
}

/**
 * Saves a schedule version effective from a date. A version already starting
 * that date is replaced, so past dates keep the schedule they had.
 */
export async function putSchedule(db: HealthDB, itemId: number, s: ScheduleInput, now = isoWithOffset()): Promise<void> {
  const existing = await db.supplementSchedules.where('[itemId+effectiveFrom]').equals([itemId, s.effectiveFrom]).first();
  const row: SupplementSchedule = {
    itemId,
    effectiveFrom: s.effectiveFrom,
    doses: s.doses.map((d) => ({ ...d, weekdays: d.weekdays === 'daily' ? 'daily' : [...d.weekdays].sort((a, b) => a - b) })),
    taper: s.taper ? { ...s.taper, weeks: s.taper.weeks.map((w) => [...w].sort((a, b) => a - b)) } : null,
    source: 'manual',
    createdAt: existing?.createdAt ?? now,
  };
  if (existing?.id != null) await db.supplementSchedules.put({ ...row, id: existing.id });
  else await db.supplementSchedules.add(row);
}

/**
 * Creates or updates an item. The schedule is saved as a new version only
 * when it differs from the one in effect on its effective date.
 */
export async function saveItem(db: HealthDB, item: ItemInput, schedule: ScheduleInput | null, id?: number, now = isoWithOffset()): Promise<number> {
  const itemId = await db.transaction('rw', db.supplementItems, db.supplementSchedules, async () => {
    let itemId = id;
    if (itemId != null) {
      const old = await db.supplementItems.get(itemId);
      await db.supplementItems.put({ ...old!, ...item, id: itemId, updatedAt: now });
    } else itemId = (await db.supplementItems.add({ ...item, source: 'manual', createdAt: now, updatedAt: now })) as number;
    if (schedule) {
      const all = await db.supplementSchedules.where('itemId').equals(itemId).toArray();
      const current = scheduleOn(all, itemId, schedule.effectiveFrom);
      if (!current || current.effectiveFrom === schedule.effectiveFrom || !sameSchedule(current, schedule))
        await putSchedule(db, itemId, schedule, now);
    }
    return itemId;
  });
  notify();
  return itemId;
}

/** Stop: sets the stop date (the first day it's no longer taken). Never deletes. null = resume. */
export async function stopItem(db: HealthDB, itemId: number, stopDate: string | null) {
  await db.supplementItems.update(itemId, { stopDate, updatedAt: isoWithOffset() });
  notify();
}

/** "+ Refill": adds to on hand (starts counting if it wasn't). */
export async function refillItem(db: HealthDB, itemId: number, amount: number) {
  await db.transaction('rw', db.supplementItems, async () => {
    const item = await db.supplementItems.get(itemId);
    if (!item) return;
    await db.supplementItems.update(itemId, { onHand: Math.max(0, item.onHand ?? 0) + amount, updatedAt: isoWithOffset() });
  });
  notify();
}

export async function markTaperAsked(db: HealthDB, itemId: number, key: string) {
  await db.supplementItems.update(itemId, { taperAsked: key });
  notify();
}

/** "Repeat this week" on the taper in effect today (changed in place: past weeks don't move). */
export async function repeatTaperWeek(db: HealthDB, itemId: number, today: string) {
  await db.transaction('rw', db.supplementSchedules, async () => {
    const all = await db.supplementSchedules.where('itemId').equals(itemId).toArray();
    const s = scheduleOn(all, itemId, today) ?? latestSchedule(all, itemId);
    if (!s?.taper) return;
    await db.supplementSchedules.update(s.id!, { taper: repeatWeek(s.taper, today) });
  });
  notify();
}

// ---- logs
const findLog = (db: HealthDB, date: string, itemId: number, doseId: string) =>
  db.supplementLogs.where('[date+itemId+doseId]').equals([date, itemId, doseId]).first();

/**
 * Sets a dose's log: 'taken', 'skipped', or null (un-mark). On hand follows:
 * Taken subtracts the amount, un-marking (or switching to Skipped) adds it back.
 * Returns the log as it was before, for Undo.
 */
export async function setDoseLog(
  db: HealthDB,
  date: string,
  itemId: number,
  dose: Pick<Dose, 'id' | 'amount'>,
  status: 'taken' | 'skipped' | null,
  now = new Date(),
): Promise<SupplementLog | null> {
  const before = await db.transaction('rw', db.supplementLogs, db.supplementItems, () => writeLog(db, date, itemId, dose, status, now));
  notify();
  return before;
}

async function writeLog(db: HealthDB, date: string, itemId: number, dose: Pick<Dose, 'id' | 'amount'>, status: 'taken' | 'skipped' | null, now: Date) {
  const old = (await findLog(db, date, itemId, dose.id)) ?? null;
  const next = status ? { status, amount: old && old.status === status ? old.amount : dose.amount } : null;
  if (!next) {
    if (old) await db.supplementLogs.delete(old.id!);
  } else {
    const row: SupplementLog = { date, itemId, doseId: dose.id, status: next.status, amount: next.amount, at: isoWithOffset(now), source: 'manual' };
    if (old) await db.supplementLogs.put({ ...row, id: old.id, at: old.status === next.status ? old.at : row.at });
    else await db.supplementLogs.add(row);
  }
  const delta = onHandDelta(old, next);
  if (delta !== 0) {
    const item = await db.supplementItems.get(itemId);
    if (item && item.onHand != null) await db.supplementItems.update(itemId, { onHand: Math.round((item.onHand + delta) * 1000) / 1000 });
  }
  return old ? { ...old } : null;
}

/** Puts a dose's log back as it was (Undo). */
export async function restoreDoseLog(db: HealthDB, date: string, itemId: number, doseId: string, before: SupplementLog | null) {
  await setDoseLog(db, date, itemId, { id: doseId, amount: before?.amount ?? 0 }, before?.status ?? null);
}

/**
 * Changes when a Taken or Skipped dose was logged: `time` is "HH:mm" on the log's
 * own date. Only `at` changes; status, amount and on hand stay as they are.
 * Returns the old `at` (for Undo), or null when there is no log.
 */
export async function setDoseLogTime(db: HealthDB, date: string, itemId: number, doseId: string, time: string): Promise<string | null> {
  const iso = /^\d{2}:\d{2}$/.test(time) ? localToIso(`${date}T${time}`) : null;
  if (!iso) return null;
  const old = await findLog(db, date, itemId, doseId);
  if (!old) return null;
  await db.supplementLogs.update(old.id!, { at: iso });
  notify();
  return old.at;
}

/**
 * Changes when a Taken or Skipped dose was logged, date and time (D70). A new date
 * re-files the log to that day's dose (so the old day's dose is open again and the
 * new day's counts as logged); status, amount and on hand stay as they are.
 * Returns the log before (for Undo with `restoreMovedDoseLog`), or an error when
 * there is no log, the date/time isn't valid, or that day already has this dose logged.
 */
export async function moveDoseLog(
  db: HealthDB,
  date: string,
  itemId: number,
  doseId: string,
  to: { date: string; time: string },
): Promise<{ before: SupplementLog } | { error: string }> {
  const iso = /^\d{2}:\d{2}$/.test(to.time) ? localToIso(`${to.date}T${to.time}`) : null;
  if (!iso) return { error: 'Pick a date and time.' };
  const out = await db.transaction('rw', db.supplementLogs, async () => {
    const old = await findLog(db, date, itemId, doseId);
    if (!old) return { error: 'This dose is no longer logged.' };
    if (to.date !== date && (await findLog(db, to.date, itemId, doseId))) return { error: 'That day already has this dose logged.' };
    await db.supplementLogs.update(old.id!, { date: to.date, at: iso });
    return { before: { ...old } };
  });
  if ('before' in out) notify();
  return out;
}

/** Undo of `moveDoseLog`: the log goes back to its old date and time. */
export async function restoreMovedDoseLog(db: HealthDB, before: SupplementLog) {
  await db.supplementLogs.update(before.id!, { date: before.date, at: before.at });
  notify();
}

/** Puts a log's old `at` back (Undo of a time change). */
export async function restoreDoseLogAt(db: HealthDB, date: string, itemId: number, doseId: string, at: string) {
  const old = await findLog(db, date, itemId, doseId);
  if (!old) return;
  await db.supplementLogs.update(old.id!, { at });
  notify();
}

/** "Take all": marks each as taken in one go. Returns the logs before, for Undo. */
export async function takeAll(db: HealthDB, date: string, doses: { itemId: number; dose: Pick<Dose, 'id' | 'amount'> }[], now = new Date()) {
  const before = await db.transaction('rw', db.supplementLogs, db.supplementItems, async () => {
    const out: { itemId: number; doseId: string; before: SupplementLog | null }[] = [];
    for (const d of doses) out.push({ itemId: d.itemId, doseId: d.dose.id, before: await writeLog(db, date, d.itemId, d.dose, 'taken', now) });
    return out;
  });
  notify();
  return before;
}

export async function undoTakeAll(db: HealthDB, date: string, before: Awaited<ReturnType<typeof takeAll>>) {
  await db.transaction('rw', db.supplementLogs, db.supplementItems, async () => {
    for (const b of before) await writeLog(db, date, b.itemId, { id: b.doseId, amount: b.before?.amount ?? 0 }, b.before?.status ?? null, new Date());
  });
  notify();
}

// ---- delete (Stop is the normal way to end an item; Delete removes it)
/** What deleting an item would also remove: its logged doses, and taper links from other items. */
export async function deleteImpact(db: HealthDB, itemId: number): Promise<{ logs: number; taperItems: SupplementItem[] }> {
  const [logs, schedules, items] = await Promise.all([
    db.supplementLogs.where('itemId').equals(itemId).count(),
    db.supplementSchedules.toArray(),
    db.supplementItems.toArray(),
  ]);
  const ids = new Set(schedules.filter((s) => s.itemId !== itemId && s.taper?.replacesItemId === itemId).map((s) => s.itemId));
  return { logs, taperItems: items.filter((i) => ids.has(i.id!)) };
}

/** Everything a delete removed or changed, so Undo can put it back exactly. */
export interface DeletedItem {
  item: SupplementItem;
  schedules: SupplementSchedule[];
  logs: SupplementLog[];
  /** Other items' schedule versions whose taper pointed at this item (as they were). */
  linked: SupplementSchedule[];
}

/** Deletes an item, its schedule versions and its logs, and clears taper links to it, in one transaction. */
export async function deleteItem(db: HealthDB, itemId: number): Promise<DeletedItem | null> {
  const out = await db.transaction('rw', db.supplementItems, db.supplementSchedules, db.supplementLogs, async () => {
    const item = await db.supplementItems.get(itemId);
    if (!item) return null;
    const schedules = await db.supplementSchedules.where('itemId').equals(itemId).toArray();
    const logs = await db.supplementLogs.where('itemId').equals(itemId).toArray();
    const linked = (await db.supplementSchedules.toArray()).filter((s) => s.itemId !== itemId && s.taper?.replacesItemId === itemId);
    for (const s of linked) await db.supplementSchedules.put({ ...s, taper: { ...s.taper!, replacesItemId: null } });
    await db.supplementLogs.bulkDelete(logs.map((l) => l.id!));
    await db.supplementSchedules.bulkDelete(schedules.map((s) => s.id!));
    await db.supplementItems.delete(itemId);
    return { item, schedules, logs, linked };
  });
  notify();
  return out;
}

/** Undo a delete: the item, schedules, logs (same ids) and the taper links come back. */
export async function restoreDeletedItem(db: HealthDB, d: DeletedItem): Promise<void> {
  await db.transaction('rw', db.supplementItems, db.supplementSchedules, db.supplementLogs, async () => {
    await db.supplementItems.put(d.item);
    if (d.schedules.length) await db.supplementSchedules.bulkPut(d.schedules);
    if (d.logs.length) await db.supplementLogs.bulkPut(d.logs);
    for (const s of d.linked) {
      const now = await db.supplementSchedules.get(s.id!);
      if (now?.taper && now.taper.replacesItemId == null) await db.supplementSchedules.put({ ...now, taper: { ...now.taper, replacesItemId: d.item.id! } });
    }
  });
  notify();
}
