// Everything the water/caffeine cards and screens need, loaded from Dexie.
import { useEffect, useState } from 'react';
import { db, type CaffeineEntry, type CaffeineTarget, type DailyMetrics, type DrinkPreset, type SleepNight, type WaterEntry, type WaterTarget } from '../db';
import { daysAgo, isoDate } from '../util/time';
import { caffeineOn, caffeineTargets, ensureDefaults, getBottles, listDrinks, useLogsVersion, waterOn, waterTargets } from './store';

export const HISTORY = 14;

export interface LogsData {
  today: string;
  /** Newest first: today, yesterday, … (14 days). */
  dates: string[];
  water: WaterEntry[]; // all 14 days
  caffeine: CaffeineEntry[]; // all 14 days
  daily: Record<string, DailyMetrics | undefined>;
  /** Sleep nights for bedtime, newest first (today and the 59 days before). */
  nights: (SleepNight | undefined)[];
  drinks: DrinkPreset[];
  bottles: number[];
  waterTargets: WaterTarget[];
  caffeineTargets: CaffeineTarget[];
}

export async function loadLogs(now = new Date()): Promise<LogsData> {
  await ensureDefaults(db);
  const dates = Array.from({ length: HISTORY }, (_, i) => isoDate(daysAgo(i, now)));
  const nightDates = Array.from({ length: 60 }, (_, i) => isoDate(daysAgo(i, now)));
  const [water, caffeine, dailies, nights, drinks, bottles, wt, ct] = await Promise.all([
    waterOn(db, dates),
    caffeineOn(db, dates),
    db.dailyMetrics.bulkGet(dates),
    db.sleepNights.bulkGet(nightDates),
    listDrinks(db),
    getBottles(db),
    waterTargets(db),
    caffeineTargets(db),
  ]);
  return {
    today: dates[0],
    dates,
    water,
    caffeine,
    daily: Object.fromEntries(dates.map((d, i) => [d, dailies[i]])),
    nights,
    drinks,
    bottles,
    waterTargets: wt,
    caffeineTargets: ct,
  };
}

/** Reloads when logs change, or when `version` (sync) goes up. */
export function useLogs(version: number): LogsData | null {
  const logsVersion = useLogsVersion();
  const [data, setData] = useState<LogsData | null>(null);
  useEffect(() => {
    loadLogs().then(setData);
  }, [version, logsVersion]);
  return data;
}
