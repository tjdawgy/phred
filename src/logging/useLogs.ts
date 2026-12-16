// Everything the water/caffeine cards and screens need, loaded from Dexie.
import { useEffect, useState } from 'react';
import { db, type CaffeineEntry, type DailyMetrics, type Drink, type SleepNight, type WaterEntry } from '../db';
import { GOALS_EVENT, loadGoals, type Goals } from '../goals';
import { daysAgo, isoDate } from '../util/time';
import { caffeineOn, listDrinks, recentWater, useLogsVersion, waterOn } from './store';

export const HISTORY = 14;

export interface LogsData {
  today: string;
  /** Newest first: today, yesterday, … (14 days). */
  dates: string[];
  water: WaterEntry[]; // all 14 days
  caffeine: CaffeineEntry[]; // all 14 days
  /** Water entries from the last 30 days (Recent chips). */
  recentWater: WaterEntry[];
  daily: Record<string, DailyMetrics | undefined>;
  /** Sleep nights for bedtime, newest first (today and the 59 days before). */
  nights: (SleepNight | undefined)[];
  drinks: Drink[];
  goals: Goals;
}

export async function loadLogs(now = new Date()): Promise<LogsData> {
  const dates = Array.from({ length: HISTORY }, (_, i) => isoDate(daysAgo(i, now)));
  const nightDates = Array.from({ length: 60 }, (_, i) => isoDate(daysAgo(i, now)));
  const [goals, water, caffeine, recent, dailies, nights, drinks] = await Promise.all([
    loadGoals(db),
    waterOn(db, dates),
    caffeineOn(db, dates),
    recentWater(db, now),
    db.dailyMetrics.bulkGet(dates),
    db.sleepNights.bulkGet(nightDates),
    listDrinks(db),
  ]);
  return {
    today: dates[0],
    dates,
    water,
    caffeine,
    recentWater: recent,
    daily: Object.fromEntries(dates.map((d, i) => [d, dailies[i]])),
    nights,
    drinks,
    goals,
  };
}

/** Reloads when logs or goals change, or when `version` (sync) goes up. */
export function useLogs(version: number): LogsData | null {
  const logsVersion = useLogsVersion();
  const [goalsVersion, setGoalsVersion] = useState(0);
  const [data, setData] = useState<LogsData | null>(null);
  useEffect(() => {
    const on = () => setGoalsVersion((v) => v + 1);
    window.addEventListener(GOALS_EVENT, on);
    return () => window.removeEventListener(GOALS_EVENT, on);
  }, []);
  useEffect(() => {
    loadLogs().then(setData);
  }, [version, logsVersion, goalsVersion]);
  return data;
}
