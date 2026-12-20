// Everything the water/caffeine cards and screens need, loaded from Dexie.
import { useEffect, useState } from 'react';
import { db, type CaffeineEntry, type DailyMetrics, type Drink, type SleepNight, type WaterEntry } from '../db';
import { GOALS_EVENT, loadGoals, type Goals } from '../goals';
import { daysAgo, isoDate } from '../util/time';
import { caffeineOn, listDrinks, recentWater, useLogsVersion, waterOn } from './store';
import { viewDay } from './when';

export const HISTORY = 14;

export interface LogsData {
  today: string;
  /** The day shown and added to (D70): today, or a past day picked on the Food tab. */
  day: string;
  /** Newest first: today, yesterday, … (14 days). */
  dates: string[];
  water: WaterEntry[]; // all 14 days, and `day`
  caffeine: CaffeineEntry[]; // all 14 days, and `day`
  /** Water entries from the last 30 days (Recent chips). */
  recentWater: WaterEntry[];
  daily: Record<string, DailyMetrics | undefined>;
  /** Sleep nights for bedtime, newest first (today and the 59 days before). */
  nights: (SleepNight | undefined)[];
  drinks: Drink[];
  goals: Goals;
}

export async function loadLogs(now = new Date(), day?: string): Promise<LogsData> {
  const dates = Array.from({ length: HISTORY }, (_, i) => isoDate(daysAgo(i, now)));
  const nightDates = Array.from({ length: 60 }, (_, i) => isoDate(daysAgo(i, now)));
  const shown = viewDay(day, now);
  const loaded = dates.includes(shown) ? dates : [...dates, shown];
  const [goals, water, caffeine, recent, dailies, nights, drinks] = await Promise.all([
    loadGoals(db),
    waterOn(db, loaded),
    caffeineOn(db, loaded),
    recentWater(db, now),
    db.dailyMetrics.bulkGet(loaded),
    db.sleepNights.bulkGet(nightDates),
    listDrinks(db),
  ]);
  return {
    today: dates[0],
    day: shown,
    dates,
    water,
    caffeine,
    recentWater: recent,
    daily: Object.fromEntries(loaded.map((d, i) => [d, dailies[i]])),
    nights,
    drinks,
    goals,
  };
}

/** Reloads when logs or goals change, or when `version` (sync) goes up. `day`: the day shown (D70; default today). */
export function useLogs(version: number, day?: string): LogsData | null {
  const logsVersion = useLogsVersion();
  const [goalsVersion, setGoalsVersion] = useState(0);
  const [data, setData] = useState<LogsData | null>(null);
  useEffect(() => {
    const on = () => setGoalsVersion((v) => v + 1);
    window.addEventListener(GOALS_EVENT, on);
    return () => window.removeEventListener(GOALS_EVENT, on);
  }, []);
  useEffect(() => {
    let live = true;
    loadLogs(new Date(), day).then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [version, logsVersion, goalsVersion, day]);
  return data;
}
