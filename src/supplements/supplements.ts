// Supplements & meds (D41–D45): what's due on a date, tapers, adherence,
// days of supply. Pure functions on plain rows, tested in supplements.test.ts.
// Dates are local "YYYY-MM-DD"; date math is done on the calendar (UTC), so
// daylight saving never shifts a day or a taper week.
import type { Dose, SupplementItem, SupplementKind, SupplementLog, SupplementSchedule, Taper } from '../db';
import { daysBetween } from '../logging/day';
import { addDays } from '../weight/weight';

export { addDays };

export const KIND_LABEL: Record<SupplementKind, string> = { supplement: 'Supplement', med: 'Med', rx: 'Rx' };
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
/** Refill alert default (D45): editable per item. */
export const DEFAULT_REFILL_ALERT_DAYS = 7;
/** How far ahead days-left looks before saying "lasts a long time". */
export const DAYS_LEFT_HORIZON = 366;

/** 0 = Sunday … 6 = Saturday, for a calendar date. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Everything the "what's due" math needs. */
export interface SupplementCtx {
  items: SupplementItem[];
  schedules: SupplementSchedule[];
}

/** Taken from `startDate`, until (not including) `stopDate`. */
export const isActiveOn = (item: Pick<SupplementItem, 'startDate' | 'stopDate'>, date: string) =>
  item.startDate <= date && (item.stopDate == null || date < item.stopDate);

/** The item's versions, oldest first. */
export const versionsOf = (schedules: SupplementSchedule[], itemId: number) =>
  schedules.filter((s) => s.itemId === itemId).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

/** The schedule in effect on a date: the latest version starting on or before it (none before the first). */
export function scheduleOn(schedules: SupplementSchedule[], itemId: number, date: string): SupplementSchedule | null {
  let found: SupplementSchedule | null = null;
  for (const s of versionsOf(schedules, itemId)) if (s.effectiveFrom <= date) found = s;
  return found;
}

/** The newest version (for editing and summaries). */
export function latestSchedule(schedules: SupplementSchedule[], itemId: number): SupplementSchedule | null {
  const v = versionsOf(schedules, itemId);
  return v.length ? v[v.length - 1] : null;
}

// ---- tapers (D44)
/** 0-based week of a date (uncapped), or null before the taper starts. */
export function taperWeekIndex(taper: Pick<Taper, 'startDate'>, date: string): number | null {
  const days = daysBetween(taper.startDate, date);
  return days < 0 ? null : Math.floor(days / 7);
}

/** The weekdays in effect on a date: that week's, or the last week's after the end. */
export function taperWeekdays(taper: Taper, date: string): number[] | null {
  const i = taperWeekIndex(taper, date);
  if (i == null || taper.weeks.length === 0) return null;
  return taper.weeks[Math.min(i, taper.weeks.length - 1)];
}

export const isTaperDay = (taper: Taper, date: string) => taperWeekdays(taper, date)?.includes(weekdayOf(date)) ?? false;

/** First date of the last week. */
export const lastWeekStart = (taper: Taper) => addDays(taper.startDate, 7 * Math.max(0, taper.weeks.length - 1));

/** Identifies a taper's shape, so "stop the replaced item?" is asked once per taper. */
export const taperKey = (taper: Taper) => `${taper.startDate}:${taper.weeks.length}`;

/** "Repeat this week": a copy of the current week goes right after it. Past weeks don't move. */
export function repeatWeek(taper: Taper, today: string): Taper {
  if (taper.weeks.length === 0) return taper;
  const i = Math.min(taperWeekIndex(taper, today) ?? 0, taper.weeks.length - 1);
  const weeks = taper.weeks.map((w) => [...w]);
  weeks.splice(i + 1, 0, [...weeks[i]]);
  return { ...taper, weeks };
}

const dosesOnWeekday = (doses: Dose[], wd: number) => doses.filter((d) => d.weekdays === 'daily' || d.weekdays.includes(wd));

/** The item's own doses on a date (start/stop, version, weekdays, taper days). Ignores replacement. */
export function ownDosesOn(ctx: SupplementCtx, item: SupplementItem, date: string): Dose[] {
  if (item.id == null || !isActiveOn(item, date)) return [];
  const s = scheduleOn(ctx.schedules, item.id, date);
  if (!s) return [];
  if (s.taper && !isTaperDay(s.taper, date)) return [];
  return dosesOnWeekday(s.doses, weekdayOf(date));
}

/** The active taper item (if any) that replaces `itemId` on this date because it's a taper day. */
export function replacedBy(ctx: SupplementCtx, itemId: number, date: string): SupplementItem | null {
  for (const other of ctx.items) {
    if (other.id == null || other.id === itemId || !isActiveOn(other, date)) continue;
    const s = scheduleOn(ctx.schedules, other.id, date);
    if (s?.taper?.replacesItemId === itemId && isTaperDay(s.taper, date)) return other;
  }
  return null;
}

/** An item's doses due on a date (nothing on days a taper replaces it). */
export function itemDosesOn(ctx: SupplementCtx, item: SupplementItem, date: string): Dose[] {
  const own = ownDosesOn(ctx, item, date);
  if (!own.length || replacedBy(ctx, item.id!, date)) return [];
  return own;
}

export interface DueDose {
  item: SupplementItem;
  dose: Dose;
}

const timeKey = (t: string) => t || '99:99'; // no time (as needed) sorts last

/** Every dose due on a date, in time order. */
export function dueOn(ctx: SupplementCtx, date: string): DueDose[] {
  const out: DueDose[] = [];
  for (const item of ctx.items) for (const dose of itemDosesOn(ctx, item, date)) out.push({ item, dose });
  return out.sort(
    (a, b) =>
      timeKey(a.dose.time).localeCompare(timeKey(b.dose.time)) ||
      a.dose.label.localeCompare(b.dose.label) ||
      a.item.name.localeCompare(b.item.name),
  );
}

// ---- the day view
export type DoseStatus = 'taken' | 'skipped' | 'missed' | 'pending';

export interface DoseRow extends DueDose {
  log: SupplementLog | null;
  status: DoseStatus;
  /** False for a logged dose shown only because it was logged (e.g. stopped later that day). */
  due: boolean;
}

export interface DoseGroup {
  label: string;
  time: string; // earliest dose time in the group ('' if none)
  rows: DoseRow[];
}

export const logKey = (date: string, itemId: number, doseId: string) => `${date}|${itemId}|${doseId}`;

function statusOf(log: SupplementLog | null, dose: Dose, date: string, today: string): DoseStatus {
  if (log) return log.status;
  if (date < today && !dose.asNeeded) return 'missed';
  return 'pending';
}

/** Finds a dose by id in any version (for logs whose dose isn't due any more). */
function findDose(ctx: SupplementCtx, itemId: number, doseId: string, date: string): Dose | null {
  const on = scheduleOn(ctx.schedules, itemId, date)?.doses.find((d) => d.id === doseId);
  if (on) return on;
  for (const s of versionsOf(ctx.schedules, itemId).reverse()) {
    const d = s.doses.find((x) => x.id === doseId);
    if (d) return d;
  }
  return null;
}

/** A date's doses grouped by label, groups in time order. Logged-but-not-due doses are included. */
export function doseGroups(ctx: SupplementCtx, logs: SupplementLog[], date: string, today: string): DoseGroup[] {
  const byKey = new Map(logs.filter((l) => l.date === date).map((l) => [logKey(l.date, l.itemId, l.doseId), l]));
  const rows: DoseRow[] = dueOn(ctx, date).map(({ item, dose }) => {
    const log = byKey.get(logKey(date, item.id!, dose.id)) ?? null;
    byKey.delete(logKey(date, item.id!, dose.id));
    return { item, dose, log, status: statusOf(log, dose, date, today), due: true };
  });
  for (const log of byKey.values()) {
    const item = ctx.items.find((i) => i.id === log.itemId);
    const dose = item && findDose(ctx, log.itemId, log.doseId, date);
    if (item && dose) rows.push({ item, dose, log, status: log.status, due: false });
  }
  const groups = new Map<string, DoseGroup>();
  for (const r of rows) {
    const label = r.dose.label.trim() || 'Doses';
    const key = label.toLowerCase();
    const g = groups.get(key) ?? { label, time: '', rows: [] };
    g.rows.push(r);
    if (r.dose.time && (!g.time || r.dose.time < g.time)) g.time = r.dose.time;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => timeKey(a.time).localeCompare(timeKey(b.time)) || a.label.localeCompare(b.label));
}

/** Rows "Take all" marks: not yet logged, not as-needed. */
export const takeAllRows = (g: DoseGroup) => g.rows.filter((r) => !r.log && !r.dose.asNeeded);

/** Amber: today, its time has passed, and a counted dose isn't logged yet. */
export function groupIsLate(g: DoseGroup, date: string, today: string, nowHHMM: string): boolean {
  return date === today && g.rows.some((r) => !r.log && !r.dose.asNeeded && r.due && r.dose.time !== '' && r.dose.time <= nowHHMM);
}

/** Today tile: "4 of 9 taken" and the next group still to take. */
export function daySummary(groups: DoseGroup[]): { taken: number; total: number; next: DoseGroup | null } {
  let taken = 0;
  let total = 0;
  let next: DoseGroup | null = null;
  for (const g of groups) {
    for (const r of g.rows) {
      if (r.dose.asNeeded || !r.due) continue;
      total++;
      if (r.status === 'taken') taken++;
      else if (!r.log && !next) next = g;
    }
  }
  return { taken, total, next };
}

// ---- adherence (D43)
export interface Adherence {
  taken: number;
  skipped: number;
  missed: number;
  /** taken ÷ (taken + skipped + missed), 0–1; null when nothing counted. */
  rate: number | null;
}

/**
 * Over [from, to] (inclusive): due, non-as-needed doses. Unlogged doses count
 * as missed only once their day has ended (before `today`). Optional `itemId`
 * limits it to one item.
 */
export function adherence(ctx: SupplementCtx, logs: SupplementLog[], from: string, to: string, today: string, itemId?: number): Adherence {
  const byKey = new Map(logs.map((l) => [logKey(l.date, l.itemId, l.doseId), l]));
  const items = itemId == null ? ctx.items : ctx.items.filter((i) => i.id === itemId);
  let taken = 0;
  let skipped = 0;
  let missed = 0;
  for (let date = from; date <= to; date = addDays(date, 1))
    for (const item of items)
      for (const dose of itemDosesOn(ctx, item, date)) {
        if (dose.asNeeded) continue;
        const log = byKey.get(logKey(date, item.id!, dose.id));
        if (log?.status === 'taken') taken++;
        else if (log?.status === 'skipped') skipped++;
        else if (date < today) missed++;
      }
  const n = taken + skipped + missed;
  return { taken, skipped, missed, rate: n ? taken / n : null };
}

/** Adherence over the last `days` days, ending today. */
export const recentAdherence = (ctx: SupplementCtx, logs: SupplementLog[], today: string, days: number, itemId?: number) =>
  adherence(ctx, logs, addDays(today, -(days - 1)), today, today, itemId);

export const pct = (a: Adherence) => (a.rate == null ? '—' : `${Math.round(a.rate * 100)}%`);

// ---- on hand and refills (D45)
/** On-hand change when a dose's log goes from `before` to `after` (Taken subtracts, un-marking adds back). */
export function onHandDelta(before: Pick<SupplementLog, 'status' | 'amount'> | null, after: { status: 'taken' | 'skipped'; amount: number } | null): number {
  return (before?.status === 'taken' ? before.amount : 0) - (after?.status === 'taken' ? after.amount : 0);
}

/**
 * Days of supply left from today on the current schedule (tapers and
 * replacement included, as-needed doses not): the number of days, starting
 * today, whose doses are fully covered. Today's doses already logged don't
 * count. 0 when nothing is left. null when nothing is scheduled for a year.
 */
export function daysLeft(ctx: SupplementCtx, logs: SupplementLog[], item: SupplementItem, today: string): number | null {
  if (item.onHand == null) return null;
  let supply = item.onHand;
  if (supply <= 0) return 0;
  const logged = new Set(logs.filter((l) => l.date === today && l.itemId === item.id).map((l) => l.doseId));
  let anyDose = false;
  for (let i = 0; i < DAYS_LEFT_HORIZON; i++) {
    const date = addDays(today, i);
    for (const dose of itemDosesOn(ctx, item, date)) {
      if (dose.asNeeded || (i === 0 && logged.has(dose.id))) continue;
      anyDose = true;
      if (supply < dose.amount - 1e-9) return i;
      supply -= dose.amount;
    }
  }
  return anyDose ? DAYS_LEFT_HORIZON : null;
}

export type RefillState = 'empty' | 'low' | null;

/** "empty" at 0 (ask "Refill or stop?"), "low" at ≤ refillAlertDays days left. */
export function refillState(item: SupplementItem, left: number | null): RefillState {
  if (item.onHand == null) return null;
  if (item.onHand <= 0) return 'empty';
  if (left != null && left <= item.refillAlertDays) return 'low';
  return null;
}

// ---- tapers in words
export interface TaperStatus {
  week: number; // 1-based, capped at the number of weeks
  total: number;
  continuing: boolean; // past the last week: its days continue
  started: boolean;
  taperDay: boolean;
}

export function taperStatus(taper: Taper, date: string): TaperStatus {
  const i = taperWeekIndex(taper, date);
  const total = taper.weeks.length;
  return {
    week: i == null ? 0 : Math.min(i + 1, total),
    total,
    continuing: i != null && i >= total,
    started: i != null,
    taperDay: isTaperDay(taper, date),
  };
}

/** "Week 3 of 7 · Betaine today", "Week 3 of 7 · Prilosec today", "Starts Dec 21". */
export function taperStatusText(taper: Taper, item: SupplementItem, replaced: SupplementItem | null, date: string): string {
  const s = taperStatus(taper, date);
  if (!s.started) return `Taper starts ${shortDate(taper.startDate)}`;
  const week = s.continuing ? `After week ${s.total}` : `Week ${s.week} of ${s.total}`;
  const what = s.taperDay ? `${item.name} today` : replaced && isActiveOn(replaced, date) ? `${replaced.name} today` : `No ${item.name} today`;
  return `${week} · ${what}`;
}

/** D44: ask once, when the last week has started, whether to stop the replaced item. */
export function shouldAskStopReplaced(ctx: SupplementCtx, item: SupplementItem, today: string): SupplementItem | null {
  if (item.id == null || !isActiveOn(item, today)) return null;
  const taper = scheduleOn(ctx.schedules, item.id, today)?.taper;
  if (!taper?.replacesItemId || today < lastWeekStart(taper) || item.taperAsked === taperKey(taper)) return null;
  const replaced = ctx.items.find((i) => i.id === taper.replacesItemId);
  return replaced && isActiveOn(replaced, today) ? replaced : null;
}

// ---- words
/** "Dec 21" (adds the year when asked). */
export function shortDate(date: string, withYear = false): string {
  const [y, m, d] = date.split('-').map(Number);
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (withYear) opts.year = 'numeric';
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', opts);
}

/** "08:00" → "8:00 AM". */
export function clockText(hhmm: string): string {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "every day", "Mon, Fri". */
export function weekdaysText(w: Dose['weekdays']): string {
  if (w === 'daily' || w.length === 7) return 'every day';
  if (w.length === 0) return 'no days';
  return [...w].sort((a, b) => a - b).map((d) => WEEKDAY_SHORT[d]).join(', ');
}

const NO_PLURAL = new Set(['mg', 'mcg', 'µg', 'g', 'ml', 'ml.', 'oz', 'iu', 'units', 'drops']);

/** "1 cap", "2 caps", "5 mL", "½" stays a number. */
export function amountText(amount: number, unit: string): string {
  const n = Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 100) / 100);
  const u = unit.trim();
  if (!u) return n;
  const plural = amount !== 1 && /^[a-z]+$/.test(u) && !u.endsWith('s') && !NO_PLURAL.has(u.toLowerCase());
  return `${n} ${plural ? (u.endsWith('y') ? `${u.slice(0, -1)}ies` : `${u}s`) : u}`;
}

/** One line per schedule, e.g. "With breakfast 8:00 AM: 1 cap, every day; taper from 2026-12-21 (7 weeks)". */
export function scheduleSummary(s: SupplementSchedule | null, unit: string): string {
  if (!s || s.doses.length === 0) return 'No doses';
  const doses = s.doses.map(
    (d) =>
      `${d.label || 'Dose'}${d.time ? ` ${clockText(d.time)}` : ''}: ${amountText(d.amount, unit)}, ${d.asNeeded ? 'as needed' : weekdaysText(d.weekdays)}`,
  );
  if (s.taper) doses.push(`taper from ${s.taper.startDate} (${s.taper.weeks.length} week${s.taper.weeks.length === 1 ? '' : 's'})`);
  return doses.join('; ');
}

/** A new dose id (stable across schedule versions). */
export const newDoseId = () => Math.random().toString(36).slice(2, 10);
