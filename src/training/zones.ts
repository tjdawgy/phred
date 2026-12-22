// Heart-rate zones (pure + the max-HR setting). COROS's MCP doesn't document zones (queryUserInfo
// returns profile data: height, weight, birthday, gender), so zones come from the max HR entered in
// Settings, as the standard 5 zones: 50–60–70–80–90% of max HR. Time in zones comes from each
// workout's FIT heart rate (`fit.hrSeconds`), so any max HR applies to every loaded workout.
import { useEffect, useState } from 'react';
import type { HealthDB, Workout } from '../db';
import { getSetting, setSetting, deleteSetting } from '../coros/tokens';
import { addDays } from '../weight/weight';
import { weekOf, workoutDate } from './training';

/** Lower bound of zones 1–5 as a share of max HR (formula constant). */
export const ZONE_PCTS = [0.5, 0.6, 0.7, 0.8, 0.9] as const;
export const MAX_HR_KEY = 'heart.maxHr';
export const MAX_HR_MIN = 100;
export const MAX_HR_MAX = 230;

export interface Zone {
  zone: number; // 1–5
  low: number; // bpm, inclusive
  high: number | null; // bpm, exclusive (zone 5: none)
}

/** Zones 1–5 in whole bpm: zone n = [round(pct_n × max), round(pct_n+1 × max)). */
export function zoneBounds(maxHr: number): Zone[] {
  const lows = ZONE_PCTS.map((p) => Math.round(p * maxHr));
  return lows.map((low, i) => ({ zone: i + 1, low, high: i + 1 < lows.length ? lows[i + 1] : null }));
}

/** "116–129 bpm" (high shown inclusive), "≥ 167 bpm". */
export const zoneRangeText = (z: Zone) => (z.high === null ? `≥ ${z.low} bpm` : `${z.low}–${z.high - 1} bpm`);

export interface ZoneTimes {
  /** Seconds below zone 1. */
  below: number;
  /** Seconds in zones 1–5. */
  zones: number[];
  /** All seconds with a heart rate. */
  total: number;
}

/** Seconds per zone from a bpm → seconds histogram. */
export function timeInZones(hist: Record<number, number>, maxHr: number): ZoneTimes {
  const zs = zoneBounds(maxHr);
  const out: ZoneTimes = { below: 0, zones: zs.map(() => 0), total: 0 };
  for (const [k, sec] of Object.entries(hist)) {
    const bpm = Number(k);
    out.total += sec;
    const i = zs.findIndex((z) => bpm >= z.low && (z.high === null || bpm < z.high));
    if (i >= 0) out.zones[i] += sec;
    else out.below += sec;
  }
  return out;
}

export interface WeekZone2 {
  weekStart: string;
  /** Zone 2 minutes from workouts with FIT heart rate (null when none had it). */
  minutes: number | null;
  /** Non-strength workouts that week, and how many had FIT heart rate loaded. */
  workouts: number;
  withHr: number;
  /** Zone 2 minutes entered by hand on manual workouts (D74), included in `minutes`. */
  manualMin: number;
}

/** A manual workout's Zone 2 estimate (D74). */
export interface ManualZone2 {
  date: string;
  minutes: number;
}

/**
 * Zone 2 minutes per Monday-start week, the last `weeks` weeks ending with today's (oldest first).
 * Strength workouts are left out (HR while lifting is low trust, D23).
 */
export function weeklyZone2(workouts: Workout[], today: string, maxHr: number, weeks = 8, manual: ManualZone2[] = []): WeekZone2[] {
  const thisWeek = weekOf(today);
  const [y, m, d] = thisWeek.split('-').map(Number);
  const out: WeekZone2[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    out.push({ weekStart: new Date(Date.UTC(y, m - 1, d - 7 * i)).toISOString().slice(0, 10), minutes: null, workouts: 0, withHr: 0, manualMin: 0 });
  }
  const by = new Map(out.map((w) => [w.weekStart, w]));
  for (const m of manual) {
    const wk = by.get(weekOf(m.date));
    if (!wk) continue;
    wk.manualMin += m.minutes;
    wk.minutes = (wk.minutes ?? 0) + m.minutes;
  }
  for (const w of workouts) {
    if (w.isStrength) continue;
    const wk = by.get(weekOf(workoutDate(w)));
    if (!wk) continue;
    wk.workouts++;
    const hist = w.fit?.hrSeconds;
    if (!hist) continue;
    wk.withHr++;
    wk.minutes = (wk.minutes ?? 0) + timeInZones(hist, maxHr).zones[1] / 60;
  }
  for (const w of out) if (w.minutes !== null) w.minutes = Math.round(w.minutes);
  return out;
}

/**
 * Zone 2 minutes of the workouts dated from..to (inclusive), with the same rules as the weekly card:
 * strength left out, only workouts with FIT heart rate count (D80 uses it per program week).
 */
export function zone2Between(workouts: Workout[], from: string, to: string, maxHr: number, manual: ManualZone2[] = []): { minutes: number | null; workouts: number; withHr: number; manualMin: number } {
  let sec: number | null = null;
  let manualMin = 0;
  for (const m of manual) if (m.date >= from && m.date <= to) manualMin += m.minutes;
  if (manualMin > 0) sec = manualMin * 60;
  let count = 0;
  let withHr = 0;
  for (const w of workouts) {
    if (w.isStrength) continue;
    const d = workoutDate(w);
    if (d < from || d > to) continue;
    count++;
    const hist = w.fit?.hrSeconds;
    if (!hist) continue;
    withHr++;
    sec = (sec ?? 0) + timeInZones(hist, maxHr).zones[1];
  }
  return { minutes: sec == null ? null : Math.round(sec / 60), workouts: count, withHr, manualMin };
}

export interface WeekZones {
  from: string; // Monday
  to: string; // Sunday
  /** Whole minutes in zones 1–5 from FIT heart rate, strength included. */
  fit: number[];
  /** Zone 2 minutes entered by hand (D74), not in `fit`. */
  manualMin: number;
  /** COROS workouts that week (strength included), and how many had FIT heart rate. */
  workouts: number;
  withHr: number;
  /** Zone 2 toward the goal: cardio only plus hand-entered, exactly the Zone 2 card's number (null = none). */
  goalMin: number | null;
}

/** Minutes per zone for the Monday–Sunday week holding `date` (D84). Every workout with FIT heart rate counts. */
export function weekZones(workouts: Workout[], date: string, maxHr: number, manual: ManualZone2[] = []): WeekZones {
  const from = weekOf(date);
  const to = addDays(from, 6);
  const sec = ZONE_PCTS.map(() => 0);
  let count = 0;
  let withHr = 0;
  for (const w of workouts) {
    const d = workoutDate(w);
    if (d < from || d > to) continue;
    count++;
    const hist = w.fit?.hrSeconds;
    if (!hist) continue;
    withHr++;
    timeInZones(hist, maxHr).zones.forEach((s, i) => (sec[i] += s));
  }
  const goal = zone2Between(workouts, from, to, maxHr, manual);
  return { from, to, fit: sec.map((s) => Math.round(s / 60)), manualMin: goal.manualMin, workouts: count, withHr, goalMin: goal.minutes };
}

/** A typed max HR → bpm, or an error in words. */
export function parseMaxHr(text: string): { value: number } | { error: string } {
  const t = text.trim();
  if (!/^\d{2,3}$/.test(t)) return { error: 'Type your max heart rate as a whole number of bpm.' };
  const v = Number(t);
  if (v < MAX_HR_MIN || v > MAX_HR_MAX) return { error: `Max heart rate should be between ${MAX_HR_MIN} and ${MAX_HR_MAX} bpm.` };
  return { value: v };
}

// ---------------------------------------------------------------- setting

const EVENT = 'phred-maxhr';

export const getMaxHr = (db: HealthDB) => getSetting<number>(db, MAX_HR_KEY);

export async function saveMaxHr(db: HealthDB, value: number | null): Promise<void> {
  if (value === null) await deleteSetting(db, MAX_HR_KEY);
  else await setSetting(db, MAX_HR_KEY, value);
  window.dispatchEvent(new Event(EVENT));
}

/** The max HR from Settings (null = not set; undefined while loading). */
export function useMaxHr(db: HealthDB): number | null | undefined {
  const [v, setV] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    const load = () => getMaxHr(db).then(setV);
    load();
    window.addEventListener(EVENT, load);
    return () => window.removeEventListener(EVENT, load);
  }, [db]);
  return v;
}
