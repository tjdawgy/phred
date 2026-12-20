// When an entry happened (D70): the date + time every add/edit sheet uses, its
// default, the "no future" rule and the words shown. Pure; tested in when.test.ts.
import { addDays } from '../weight/weight';
import { isoDate } from '../util/time';
import { atLocal } from './day';

/** Before this hour (local), a new entry defaults to yesterday 23:59 (same idea as D34's 4 AM rule). */
export const LATE_NIGHT_END_HOUR = 4;
/** The clock time a late-night entry defaults to on the day before. */
export const LATE_NIGHT_TIME = '23:59';

export interface When {
  date: string; // YYYY-MM-DD
  time: string; // "HH:mm"
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** A real YYYY-MM-DD date. */
export function isRealDate(s: string | undefined | null): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** The day a screen shows: a real past date, else today (no future days). */
export function viewDay(day: string | undefined | null, now = new Date()): string {
  const today = isoDate(now);
  return isRealDate(day) && day < today ? day : today;
}

/**
 * The date + time a new entry starts with: the day being viewed at the current
 * clock time. Between midnight and 4 AM, "today" (and yesterday) mean the night
 * that's still going: yesterday at 23:59, flagged `lateNight` when it moved off today.
 */
export function defaultWhen(day: string | undefined | null, now = new Date()): When & { lateNight: boolean } {
  const today = isoDate(now);
  const viewed = viewDay(day, now);
  const yesterday = addDays(today, -1);
  if (now.getHours() < LATE_NIGHT_END_HOUR && (viewed === today || viewed === yesterday))
    return { date: yesterday, time: LATE_NIGHT_TIME, lateNight: viewed === today };
  return { date: viewed, time: hhmm(now), lateNight: false };
}

/** Why a date + time can't be saved (not a real date/time, or in the future), or null when it's fine. */
export function whenProblem(w: When, now = new Date()): string | null {
  if (!isRealDate(w.date) || !/^\d{2}:\d{2}$/.test(w.time)) return 'Pick a date and time.';
  const today = isoDate(now);
  if (w.date > today) return "That's in the future.";
  if (w.date === today && w.time > hhmm(now)) return "That's later than now.";
  return null;
}

/** The ISO time (with that date's offset) of a date + time. */
export const whenIso = (w: When) => atLocal(w.date, w.time);

/** "Today", "Yesterday", or "Fri, Dec 18" ("Dec 18, 2025" in another year). */
export function dayText(date: string, today = isoDate(new Date())): string {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  return dt.toLocaleDateString('en-US', sameYear ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "9:05 AM" from "09:05". */
export function timeText(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Yesterday · 11:59 PM". */
export const whenText = (w: When, today = isoDate(new Date())) => `${dayText(w.date, today)} · ${timeText(w.time)}`;

/** " · Yesterday" / " · Fri, Dec 18" for a toast about another day; '' for today. */
export const onDay = (date: string, today = isoDate(new Date())) => (date === today ? '' : ` · ${dayText(date, today)}`);

/**
 * How far a scroll box (visible from viewTop to viewBottom) must scroll down so an element
 * (elTop..elBottom) is fully visible, plus a small margin; 0 when it already is. Never scrolls up,
 * and never further than would push the element's top out of view.
 */
export function revealBy(viewTop: number, viewBottom: number, elTop: number, elBottom: number, margin = 12): number {
  const need = elBottom + margin - viewBottom;
  if (need <= 0) return 0;
  return Math.max(0, Math.min(need, elTop - viewTop - margin));
}
