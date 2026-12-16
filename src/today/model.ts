// Plain helpers for the Today screen (tested in today.test.ts).
import type { Checkin, HealthDB, Workout } from '../db';
import { getCheckin } from '../checkins/store';
import type { DayData } from '../readiness';
import { goalOn, loadGoals } from '../goals';
import { hasSleep, isNotWorn } from '../util/display';
import { daysAgo, isoDate } from '../util/time';

/** How far back Today reads (enough for 30 worn days of "usual" resting HR). */
export const HISTORY_DAYS = 90;

export interface TodayData {
  /** days[0] is today's wake-up date, then yesterday, … (newest first). */
  days: DayData[];
  lastWorkout: Workout | null;
  /** The Goals sleep target (minutes asleep) for today. */
  sleepTargetMin: number;
  /** Today's morning check-in (Readiness v1.1), if done. */
  morning: Checkin | null;
}

/** Reads everything Today needs from Dexie. No COROS calls. */
export async function loadToday(db: HealthDB, now = new Date()): Promise<TodayData> {
  const dates = Array.from({ length: HISTORY_DAYS + 1 }, (_, i) => isoDate(daysAgo(i, now)));
  const [sleeps, dailies, workouts, goals, morning] = await Promise.all([
    db.sleepNights.bulkGet(dates),
    db.dailyMetrics.bulkGet(dates),
    db.workouts.toArray(),
    loadGoals(db),
    getCheckin(db, dates[0], 'morning'),
  ]);
  workouts.sort((a, b) => (b.startTs ?? 0) - (a.startTs ?? 0) || b.date.localeCompare(a.date));
  return {
    days: dates.map((date, i) => ({ date, sleep: sleeps[i], daily: dailies[i] })),
    lastWorkout: workouts[0] ?? null,
    sleepTargetMin: goalOn(goals, 'sleep', dates[0]).targetMin,
    morning: morning ?? null,
  };
}

/**
 * The last `n` days, oldest → newest, for a sparkline. Not-worn days and
 * missing values are null (drawn as gaps).
 */
export function series(days: DayData[], n: number, pick: (d: DayData) => number | null | undefined): (number | null)[] {
  return days
    .slice(0, n)
    .reverse()
    .map((d) => (isNotWorn(d.daily, d.sleep) ? null : (pick(d) ?? null)));
}

export const asleepHours = (d: DayData) => (hasSleep(d.sleep) && d.sleep!.asleepMin ? d.sleep!.asleepMin / 60 : null);

export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** "Wednesday, December 16" */
export const longDate = (now = new Date()) => now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

/** "6:10 AM" from local "YYYY-MM-DDTHH:mm" or an ISO time. */
export function clockTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = value.match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Today, 6:10 AM" / "Yesterday, 6:10 AM" / "Mon, Dec 14, 6:10 AM". */
export function whenLabel(w: Pick<Workout, 'startTs' | 'date'>, now = new Date()): string {
  const start = w.startTs != null ? new Date(w.startTs * 1000) : null;
  const date = start ? isoDate(start) : w.date;
  const time = start ? start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
  let day: string;
  if (date === isoDate(now)) day = 'Today';
  else if (date === isoDate(daysAgo(1, now))) day = 'Yesterday';
  else {
    const [y, m, d] = date.split('-').map(Number);
    day = new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  return time ? `${day}, ${time}` : day;
}
