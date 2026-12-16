// CSV export for spreadsheets: US units, local times, ISO dates.
import type { CaffeineEntry, Checkin, DailyMetrics, Drink, SleepNight, SupplementItem, SupplementLog, SupplementSchedule, Tag, Target, WaterEntry, WeightEntry, Workout } from '../db';
import { ingredientsCsvText } from '../supplements/ingredients';
import { KIND_LABEL, latestSchedule, scheduleOn, scheduleSummary, versionsOf } from '../supplements/supplements';
import { MORNING_ITEMS, NIGHT_ITEMS } from '../checkins/checkins';
import { WEEKDAYS } from '../goals';
import { hhmmOf } from '../logging/day';
import { displayName, waterFromDrink } from '../logging/store';
import { hoursMinutes } from '../readiness';
import { hasSleep, isNotWorn } from '../util/display';
import { isoDate } from '../util/time';
import { kmToMiles } from '../util/units';
import { round1, trendPoints } from '../weight/weight';

type Cell = string | number | boolean | null | undefined;

/** One CSV field: quoted when it holds a comma, quote or line break. */
export function csvField(v: Cell): string {
  if (v == null) return '';
  const s = typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole CSV file. The BOM lets Excel read it as UTF-8; Numbers and Sheets ignore it. */
export function toCsv(header: string[], rows: Cell[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}

const round = (n: number | null | undefined, digits = 1) => (n == null ? null : Math.round(n * 10 ** digits) / 10 ** digits);
/** "YYYY-MM-DDTHH:mm" (local) → "YYYY-MM-DD HH:mm". */
const localStamp = (s: string | null | undefined) => (s ? s.replace('T', ' ').slice(0, 16) : null);
const byTime = <T extends { time: string }>(a: T, b: T) => new Date(a.time).getTime() - new Date(b.time).getTime();

export interface CsvSource {
  water: WaterEntry[];
  caffeine: CaffeineEntry[];
  sleep: SleepNight[];
  daily: DailyMetrics[];
  workouts: Workout[];
  targets: Target[];
  drinks?: Drink[];
  checkins?: Checkin[];
  tags?: Tag[];
  weights?: WeightEntry[];
  supplementItems?: SupplementItem[];
  supplementSchedules?: SupplementSchedule[];
  supplementLogs?: SupplementLog[];
}

export function waterCsv(water: WaterEntry[], caffeine: CaffeineEntry[]): string {
  const rows = [
    ...water.map((w) => ({ time: w.time, date: w.date, oz: w.oz, from: '' })),
    ...caffeine.filter((c) => waterFromDrink(c) > 0).map((c) => ({ time: c.time, date: c.date, oz: waterFromDrink(c), from: displayName(c) })),
  ].sort(byTime);
  return toCsv(
    ['date', 'time', 'fl_oz', 'from_drink'],
    rows.map((r) => [r.date, hhmmOf(r.time), r.oz, r.from]),
  );
}

export function caffeineCsv(caffeine: CaffeineEntry[]): string {
  return toCsv(
    ['date', 'time', 'drink', 'mg', 'fl_oz', 'counts_as_water'],
    [...caffeine].sort(byTime).map((c) => [c.date, hhmmOf(c.time), displayName(c), c.mg, c.oz, c.countsAsWater]),
  );
}

export function sleepCsv(sleep: SleepNight[]): string {
  return toCsv(
    ['date', 'sleep_score', 'asleep_min', 'deep_pct', 'light_pct', 'rem_pct', 'awake_pct', 'bedtime', 'wake'],
    [...sleep]
      .filter((n) => hasSleep(n))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((n) => [n.date, n.sleepScore, n.asleepMin, n.deepPct, n.lightPct, n.remPct, n.awakePct, localStamp(n.sleepStartLocal), localStamp(n.sleepEndLocal)]),
  );
}

export function dailyCsv(daily: DailyMetrics[], sleep: SleepNight[]): string {
  const nights = new Map(sleep.map((n) => [n.date, n]));
  return toCsv(
    ['date', 'resting_hr_bpm', 'hrv_avg_ms', 'hrv_status', 'hrv_baseline_ms', 'stress_avg', 'steps', 'exercise_min', 'not_worn'],
    [...daily]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => [
        d.date,
        d.rhr,
        d.hrvAvg,
        d.hrvStatus,
        d.hrvBaseline,
        d.stressAvg ?? d.stress,
        d.steps,
        d.exerciseMin,
        isNotWorn(d, nights.get(d.date)),
      ]),
  );
}

export function workoutsCsv(workouts: Workout[]): string {
  return toCsv(
    ['date', 'start_time', 'sport', 'duration_min', 'avg_hr_bpm', 'calories_kcal', 'distance_mi', 'sets', 'reps'],
    [...workouts]
      .sort((a, b) => (a.startTs ?? 0) - (b.startTs ?? 0) || a.date.localeCompare(b.date))
      .map((w) => [
        w.date,
        w.startTs != null ? hhmmOf(new Date(w.startTs * 1000).toISOString()) : null,
        w.sportName,
        round(w.durationSec != null ? w.durationSec / 60 : null),
        w.avgHr,
        w.calories,
        w.distanceKm != null && w.distanceKm > 0 ? round(kmToMiles(w.distanceKm), 2) : null,
        w.strength?.totalSets ?? w.sets,
        w.strength?.totalReps,
      ]),
  );
}

/** One row per goal version, in words. */
export function goalsCsv(targets: Target[]): string {
  const describe = (t: Target): [string, string] => {
    if (t.kind === 'water') {
      const base =
        t.mode === 'fixed'
          ? `${t.fixedOz} fl oz a day`
          : `Ramp: ${t.startOz} fl oz from the week of ${t.rampStart}, +${t.stepOz} fl oz each ${WEEKDAYS[t.stepDay]}, up to ${t.goalOz} fl oz`;
      return ['Water', `${base}; +${t.activeBonusOz} fl oz on days with ${t.activeMinutes}+ exercise min`];
    }
    if (t.kind === 'caffeine') return ['Caffeine', `${t.capMg} mg a day; late at or after ${t.cutoff}`];
    if (t.kind === 'weight')
      return [
        'Weight',
        `Start ${t.startLb != null ? `${t.startLb} lb` : `first weigh-in on or after ${t.fromDate}`}; target ${t.targetLb != null ? `${t.targetLb} lb` : 'start × 0.95'}`,
      ];
    return ['Sleep', `${hoursMinutes(t.targetMin)} asleep (${t.targetMin} min)`];
  };
  return toCsv(
    ['goal', 'value', 'start_date'],
    [...targets]
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.startDate.localeCompare(b.startDate))
      .map((t) => [...describe(t), t.startDate]),
  );
}

/** Every item of both kinds, once: rested, energy, mood, soreness, stress, dayRating. */
const CHECKIN_COLUMNS = [...new Set([...MORNING_ITEMS, ...NIGHT_ITEMS].map((i) => i.id))];
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** One row per check-in: each item 1–5 (blank = skipped or not asked), tags by label. */
export function checkinsCsv(checkins: Checkin[], tags: Tag[]): string {
  const labels = new Map(tags.map((t) => [t.id, t.label]));
  const order = { morning: 0, night: 1 };
  return toCsv(
    ['date', 'kind', ...CHECKIN_COLUMNS.map(snake), 'tags', 'note'],
    [...checkins]
      .sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind])
      .map((c) => [
        c.date,
        c.kind,
        ...CHECKIN_COLUMNS.map((id) => c.answers[id] ?? null),
        c.tagIds.map((id) => labels.get(id) ?? id).join('; '),
        c.note,
      ]),
  );
}

/** One row per weigh-in: scale weight and the trend (D39) on that date. */
export function weightCsv(weights: WeightEntry[]): string {
  return toCsv(
    ['date', 'lb', 'trend'],
    trendPoints(weights).map((p) => [p.date, p.lb.toFixed(1), round1(p.trend).toFixed(1)]),
  );
}

/** One row per item, with the schedule in effect today (or its newest) in words. */
export function supplementsCsv(items: SupplementItem[], schedules: SupplementSchedule[], today = isoDate(new Date())): string {
  return toCsv(
    ['name', 'brand', 'kind', 'strength', 'ingredients', 'unit', 'start_date', 'stop_date', 'on_hand', 'refill_alert_days', 'schedule', 'notes'],
    [...items]
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id ?? 0) - (b.id ?? 0))
      .map((i) => [
        i.name,
        i.brand,
        KIND_LABEL[i.kind] ?? i.kind,
        i.strength,
        ingredientsCsvText(i.ingredients),
        i.unit,
        i.startDate,
        i.stopDate,
        i.onHand,
        i.refillAlertDays,
        scheduleSummary(scheduleOn(schedules, i.id!, today) ?? latestSchedule(schedules, i.id!), i.unit),
        i.notes,
      ]),
  );
}

/** One row per Taken / Skipped log (missed doses have no row). */
export function supplementLogCsv(logs: SupplementLog[], items: SupplementItem[], schedules: SupplementSchedule[]): string {
  const names = new Map(items.map((i) => [i.id, i.name]));
  const doseLabel = (l: SupplementLog) => {
    const on = scheduleOn(schedules, l.itemId, l.date)?.doses.find((d) => d.id === l.doseId);
    if (on) return on.label;
    for (const s of versionsOf(schedules, l.itemId).reverse()) {
      const d = s.doses.find((x) => x.id === l.doseId);
      if (d) return d.label;
    }
    return '';
  };
  return toCsv(
    ['date', 'item', 'dose', 'status', 'time'],
    [...logs]
      .sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at))
      .map((l) => [l.date, names.get(l.itemId) ?? '', doseLabel(l), l.status, `${isoDate(new Date(l.at))} ${hhmmOf(l.at)}`]),
  );
}

export interface CsvFile {
  name: string;
  text: string;
}

export function allCsvFiles(s: CsvSource): CsvFile[] {
  return [
    { name: 'water.csv', text: waterCsv(s.water, s.caffeine) },
    { name: 'caffeine.csv', text: caffeineCsv(s.caffeine) },
    { name: 'sleep.csv', text: sleepCsv(s.sleep) },
    { name: 'daily.csv', text: dailyCsv(s.daily, s.sleep) },
    { name: 'workouts.csv', text: workoutsCsv(s.workouts) },
    { name: 'goals.csv', text: goalsCsv(s.targets) },
    { name: 'checkins.csv', text: checkinsCsv(s.checkins ?? [], s.tags ?? []) },
    { name: 'weight.csv', text: weightCsv(s.weights ?? []) },
    { name: 'supplements.csv', text: supplementsCsv(s.supplementItems ?? [], s.supplementSchedules ?? []) },
    { name: 'supplement_log.csv', text: supplementLogCsv(s.supplementLogs ?? [], s.supplementItems ?? [], s.supplementSchedules ?? []) },
  ];
}

export const csvDateTag = (now = new Date()) => isoDate(now);
