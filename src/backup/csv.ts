// CSV export for spreadsheets: US units, local times, ISO dates.
import type { ManualWorkout, Program, SavedMeal, TestResult, WorkoutSession, WorkoutSet } from '../db';
import { actualMinutes, doneTimed, timedText } from '../workouts/cardio';
import { setVolume } from '../workouts/program';
import { MEASURE_UNIT, testValueInput } from '../workouts/tests';
import type { CaffeineEntry, Checkin, DailyMetrics, Drink, Food, FoodLog, NutrientGoal, LabMarker, LabPanel, LabResult, SleepNight, SupplementItem, SupplementLog, SupplementSchedule, Tag, Target, WaterEntry, WeightEntry, Workout } from '../db';
import { ingredientsCsvText } from '../supplements/ingredients';
import { KIND_LABEL, latestSchedule, scheduleOn, scheduleSummary, versionsOf } from '../supplements/supplements';
import { MORNING_ITEMS, NIGHT_ITEMS } from '../checkins/checkins';
import { describeGoal, describeNutrientGoal } from '../goalText';
import { foodLabel, logLabel } from '../food/food';
import { itemValues, resolveItems } from '../food/meals';
import { LAB_CSV_HEADER } from '../labs/import';
import { byMarkerOrder } from '../labs/labs';
import { dayOf, hhmmOf } from '../logging/day';
import { displayName, waterFromDrink } from '../logging/store';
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
  nutrientGoals?: NutrientGoal[];
  drinks?: Drink[];
  checkins?: Checkin[];
  tags?: Tag[];
  weights?: WeightEntry[];
  supplementItems?: SupplementItem[];
  supplementSchedules?: SupplementSchedule[];
  supplementLogs?: SupplementLog[];
  foods?: Food[];
  foodLogs?: FoodLog[];
  labMarkers?: LabMarker[];
  labPanels?: LabPanel[];
  labResults?: LabResult[];
  workoutSessions?: WorkoutSession[];
  workoutSets?: WorkoutSet[];
  programs?: Program[];
  testResults?: TestResult[];
  manualWorkouts?: ManualWorkout[];
  savedMeals?: SavedMeal[];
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

/** `linked_food` (D65): the food entry logged with this drink, by the name it was logged with (blank = none). */
export function caffeineCsv(caffeine: CaffeineEntry[], foodLogs: FoodLog[] = []): string {
  const logs = new Map(foodLogs.map((l) => [l.id!, l]));
  return toCsv(
    ['date', 'time', 'drink', 'mg', 'fl_oz', 'counts_as_water', 'linked_food'],
    [...caffeine]
      .sort(byTime)
      .map((c) => [c.date, hhmmOf(c.time), displayName(c), c.mg, c.oz, c.countsAsWater, (c.foodLogId != null ? logs.get(c.foodLogId)?.foodName : null) ?? '']),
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

/** One row per goal version, in words; food (nutrient) goals after the others. */
export function goalsCsv(targets: Target[], nutrientGoals: NutrientGoal[] = []): string {
  return toCsv(
    ['goal', 'value', 'start_date'],
    [
      ...[...targets]
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.startDate.localeCompare(b.startDate))
        .map((t) => [...describeGoal(t), t.startDate]),
      ...[...nutrientGoals]
        .sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
        .sort((a, b) => a.goalId.localeCompare(b.goalId) || a.startDate.localeCompare(b.startDate))
        .map((g) => [...describeNutrientGoal(g), g.startDate]),
    ],
  );
}

/** Every item of both kinds, once: rested, energy, mood, soreness, stress, dayRating. */
const CHECKIN_COLUMNS = [...new Set([...MORNING_ITEMS, ...NIGHT_ITEMS].map((i) => i.id))];
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** One row per check-in: each item 1–5 (blank = skipped or not asked), tags by label, note, grateful (D75, night only). */
export function checkinsCsv(checkins: Checkin[], tags: Tag[]): string {
  const labels = new Map(tags.map((t) => [t.id, t.label]));
  const order = { morning: 0, night: 1 };
  return toCsv(
    ['date', 'kind', ...CHECKIN_COLUMNS.map(snake), 'tags', 'note', 'grateful'],
    [...checkins]
      .sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind])
      .map((c) => [
        c.date,
        c.kind,
        ...CHECKIN_COLUMNS.map((id) => c.answers[id] ?? null),
        c.tagIds.map((id) => labels.get(id) ?? id).join('; '),
        c.note,
        c.grateful ?? '',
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
    ['name', 'brand', 'kind', 'strength', 'ingredients', 'unit', 'start_date', 'stop_date', 'on_hand', 'refill_alert_days', 'schedule', 'notes', 'barcode'],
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
        i.barcode ?? '',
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

const n1 = (v: number | undefined) => (v == null ? null : Math.round(v * 10) / 10);
const n0 = (v: number | undefined) => (v == null ? null : Math.round(v));

/**
 * One row per food entry (the entry's own nutrient snapshot), oldest first. Blank = not known for that food.
 * `food` = the name when it was logged; `display_name` = the name shown in the app (D61).
 */
export function foodLogCsv(logs: FoodLog[], foods: Food[] = [], caffeine: CaffeineEntry[] = []): string {
  const byId = new Map(foods.map((f) => [f.id!, f]));
  const caf = new Map(caffeine.map((c) => [c.id!, c]));
  return toCsv(
    ['date', 'time', 'meal', 'food', 'display_name', 'amount', 'portion', 'grams', 'kcal', 'protein_g', 'carbs_g', 'fiber_g', 'sugars_g', 'added_sugars_g', 'fat_g', 'sat_fat_g', 'sodium_mg', 'linked_caffeine_mg', 'source'],
    [...logs]
      .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
      .map((l) => {
        const n = l.nutrients;
        return [
          l.date,
          hhmmOf(l.at),
          l.meal,
          l.foodName,
          logLabel(l, byId),
          Math.round(l.amount * 1000) / 1000,
          l.portionLabel,
          n1(l.grams ?? undefined),
          n0(n.energy_kcal),
          n1(n.protein),
          n1(n.carbs),
          n1(n.fiber),
          n1(n.sugars),
          n1(n.added_sugars),
          n1(n.fat),
          n1(n.sat_fat),
          n0(n.sodium),
          l.caffeineEntryId != null ? (caf.get(l.caffeineEntryId)?.mg ?? null) : null,
          l.source,
        ];
      }),
  );
}

/** One row per library food, with its main nutrients per basis (100 g or one serving). */
export function foodLibraryCsv(foods: Food[]): string {
  return toCsv(
    ['name', 'display_name', 'brand', 'kind', 'usda_fdc_id', 'usda_data_type', 'basis', 'serving_grams', 'portions', 'kcal', 'protein_g', 'carbs_g', 'fiber_g', 'sugars_g', 'added_sugars_g', 'fat_g', 'sat_fat_g', 'sodium_mg', 'uses', 'last_used', 'hidden'],
    [...foods]
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id ?? 0) - (b.id ?? 0))
      .map((f) => {
        const n = f.nutrients;
        return [
          f.name,
          foodLabel(f),
          f.brand,
          f.kind,
          f.fdcId,
          f.usdaDataType,
          f.basis === 'per100g' ? 'per 100 g' : 'per serving',
          n1(f.servingGrams ?? undefined),
          f.portions.map((p) => (p.grams != null && p.label !== 'g' && p.label !== 'oz' ? `${p.label} = ${n1(p.grams)} g` : p.label)).join('; '),
          n0(n.energy_kcal),
          n1(n.protein),
          n1(n.carbs),
          n1(n.fiber),
          n1(n.sugars),
          n1(n.added_sugars),
          n1(n.fat),
          n1(n.sat_fat),
          n0(n.sodium),
          f.useCount,
          f.lastUsedAt ? `${isoDate(new Date(f.lastUsedAt))} ${hhmmOf(f.lastUsedAt)}` : null,
          f.hidden,
        ];
      }),
  );
}

const numCell = (n: number | null) => (n == null ? null : String(n));

/**
 * One row per lab result, in the import format (D54), so an export can be
 * pasted back in: oldest panel first, markers in their order.
 */
export function labsCsv(markers: LabMarker[], panels: LabPanel[], results: LabResult[]): string {
  const byMarker = new Map(markers.map((m) => [m.id!, m]));
  const byPanel = new Map(panels.map((p) => [p.id!, p]));
  const rows = results
    .filter((r) => byMarker.has(r.markerId) && byPanel.has(r.panelId))
    .map((r) => ({ r, m: byMarker.get(r.markerId)!, p: byPanel.get(r.panelId)! }))
    .sort((a, b) => a.p.date.localeCompare(b.p.date) || a.p.lab.localeCompare(b.p.lab) || (a.p.id ?? 0) - (b.p.id ?? 0) || byMarkerOrder(a.m, b.m));
  return toCsv(
    [...LAB_CSV_HEADER],
    rows.map(({ r, m, p }) => [
      p.date,
      p.lab,
      p.orderedBy,
      p.fasting == null ? null : p.fasting,
      m.category,
      m.name,
      r.valueText || numCell(r.value),
      r.unit,
      numCell(r.refLow),
      numCell(r.refHigh),
      r.refText,
      numCell(r.optimalLow),
      numCell(r.optimalHigh),
      m.tracked,
    ]),
  );
}

const localTime = (iso: string | null) => (iso ? `${dayOf(iso)} ${hhmmOf(iso)}` : null);

/** One row per lifting session (D76): start/end, the program day, done sets and lb lifted. */
export function sessionsCsv(sessions: WorkoutSession[], sets: WorkoutSet[]): string {
  return toCsv(
    ['date', 'start', 'end', 'minutes', 'program', 'week', 'phase', 'day', 'status', 'sets_done', 'lb_lifted', 'skipped', 'notes', 'coros_ids', 'cardio', 'stretch'],
    [...sessions]
      .sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
      .map((s) => {
        const done = sets.filter((x) => x.sessionId === s.id && x.done);
        return [
          s.date,
          localTime(s.startedAt),
          localTime(s.endedAt),
          s.endedAt ? Math.round((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 60000) : null,
          s.programName,
          s.week,
          s.phase,
          s.dayName,
          s.status === 'active' ? 'in progress' : 'done',
          done.length,
          Math.round(done.reduce((t, x) => t + setVolume(x), 0)),
          s.items.filter((i) => i.skipped).map((i) => i.name).join('; '),
          s.items.filter((i) => i.note.trim()).map((i) => `${i.swapped && i.swapName ? i.swapName : i.name}: ${i.note.trim()}`).join('; '),
          (s.corosIds ?? []).join('; '),
          timedText(s, '; ', ['cardio']),
          timedText(s, '; ', ['stretch']),
        ];
      }),
  );
}

/** One row per logged (✓) set (D76), oldest first. lb_lifted per D77 (dumbbells ×2, per side ×2, bands and sec 0).
 * After a session's sets, one row per ticked cardio (D83) or stretch (D87) item: unit "min", minutes, machine (cardio), no lb. */
export function setsCsv(sessions: WorkoutSession[], sets: WorkoutSet[]): string {
  return toCsv(
    ['date', 'session_start', 'day', 'exercise', 'planned_exercise', 'set', 'weight_lb', 'reps', 'unit', 'reps_left', 'load', 'per_side', 'lb_lifted', 'logged_at', 'minutes', 'machine'],
    [...sessions]
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .flatMap((s) => [
        ...sets
          .filter((x) => x.done && x.sessionId === s.id)
          .sort((a, b) => (a.loggedAt ?? '').localeCompare(b.loggedAt ?? '') || a.idx - b.idx)
          .map((x) => {
            const item = s.items.find((i) => i.id === x.itemId);
            const sameItemSets = sets.filter((y) => y.sessionId === x.sessionId && y.itemId === x.itemId).sort((a, b) => a.idx - b.idx);
            return [
              s.date,
              localTime(s.startedAt),
              s.dayName,
              x.exercise,
              item && item.name !== x.exercise ? item.name : '',
              sameItemSets.indexOf(x) + 1,
              x.weightLb,
              x.reps,
              x.unit,
              x.repsLeft == null ? null : x.repsLeft >= 4 ? '4+' : x.repsLeft,
              x.load,
              x.perSide,
              Math.round(setVolume(x) * 10) / 10,
              localTime(x.loggedAt),
              null,
              '',
            ];
          }),
        ...doneTimed(s).map((i) => [s.date, localTime(s.startedAt), s.dayName, i.name, '', null, null, null, 'min', null, '', false, 0, null, actualMinutes(i), i.machine ?? '']),
      ]),
  );
}

/** One row per program test result (D80), oldest first. result = as shown ("225 lb", "7:36", "-1.5 in", "Yes"); value = the number stored (time in seconds, yes 1 / no 0). */
export function testsCsv(results: TestResult[], programs: Program[]): string {
  const names = new Map(programs.map((p) => [p.id!, p.name]));
  return toCsv(
    ['date', 'time', 'program', 'test', 'test_key', 'role', 'measure', 'result', 'value'],
    [...results]
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((r) => [r.date, localTime(r.at), names.get(r.programId) ?? '', r.name, r.testKey, r.role, r.measure, testValueInput(r.measure, r.value) + (r.measure === 'yesno' || r.measure === 'time' ? '' : ` ${MEASURE_UNIT[r.measure]}`), r.value]),
  );
}

/** One row per manual workout (D74), oldest first. */
export function manualWorkoutsCsv(rows: ManualWorkout[]): string {
  return toCsv(
    ['date', 'start', 'type', 'minutes', 'miles', 'effort', 'zone2_min_estimate', 'gym_day', 'notes'],
    [...rows].sort((a, b) => a.start.localeCompare(b.start)).map((m) => [m.date, localTime(m.start), m.type, m.durationMin, m.distanceMi, m.effort, m.zone2Min, m.gymDay, m.notes]),
  );
}

/** One row per item of each saved meal (D72), with that item's numbers from the food as it is now (blank for a missing food). */
export function savedMealsCsv(meals: SavedMeal[], foods: Food[]): string {
  return toCsv(
    ['meal', 'uses', 'last_used', 'item', 'food', 'kind', 'amount', 'portion', 'grams', 'kcal', 'protein_g', 'carbs_g', 'fiber_g', 'fat_g'],
    [...meals]
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id ?? 0) - (b.id ?? 0))
      .flatMap((m): Cell[][] => {
        const head = [m.name, m.useCount, m.lastUsedAt ? `${dayOf(m.lastUsedAt)} ${hhmmOf(m.lastUsedAt)}` : null];
        if (!m.items.length) return [[...head, ...Array<Cell>(11).fill(null)]];
        return resolveItems(m, foods).map((r, i) => {
          const v = itemValues(r);
          const n = v?.nutrients ?? {};
          return [
            ...head,
            i + 1,
            r.name,
            r.food ? r.item.kind : 'missing food',
            Math.round(r.item.amount * 1000) / 1000,
            r.portion.label,
            n1(v?.grams ?? undefined),
            n0(n.energy_kcal),
            n1(n.protein),
            n1(n.carbs),
            n1(n.fiber),
            n1(n.fat),
          ];
        });
      }),
  );
}

export interface CsvFile {
  name: string;
  text: string;
}

export function allCsvFiles(s: CsvSource): CsvFile[] {
  return [
    { name: 'water.csv', text: waterCsv(s.water, s.caffeine) },
    { name: 'caffeine.csv', text: caffeineCsv(s.caffeine, s.foodLogs ?? []) },
    { name: 'sleep.csv', text: sleepCsv(s.sleep) },
    { name: 'daily.csv', text: dailyCsv(s.daily, s.sleep) },
    { name: 'workouts.csv', text: workoutsCsv(s.workouts) },
    { name: 'goals.csv', text: goalsCsv(s.targets, s.nutrientGoals ?? []) },
    { name: 'checkins.csv', text: checkinsCsv(s.checkins ?? [], s.tags ?? []) },
    { name: 'weight.csv', text: weightCsv(s.weights ?? []) },
    { name: 'supplements.csv', text: supplementsCsv(s.supplementItems ?? [], s.supplementSchedules ?? []) },
    { name: 'supplement_log.csv', text: supplementLogCsv(s.supplementLogs ?? [], s.supplementItems ?? [], s.supplementSchedules ?? []) },
    { name: 'food_log.csv', text: foodLogCsv(s.foodLogs ?? [], s.foods ?? [], s.caffeine) },
    { name: 'food_library.csv', text: foodLibraryCsv(s.foods ?? []) },
    { name: 'labs.csv', text: labsCsv(s.labMarkers ?? [], s.labPanels ?? [], s.labResults ?? []) },
    { name: 'sessions.csv', text: sessionsCsv(s.workoutSessions ?? [], s.workoutSets ?? []) },
    { name: 'sets.csv', text: setsCsv(s.workoutSessions ?? [], s.workoutSets ?? []) },
    { name: 'tests.csv', text: testsCsv(s.testResults ?? [], s.programs ?? []) },
    { name: 'manual_workouts.csv', text: manualWorkoutsCsv(s.manualWorkouts ?? []) },
    { name: 'saved_meals.csv', text: savedMealsCsv(s.savedMeals ?? [], s.foods ?? []) },
  ];
}

export const csvDateTag = (now = new Date()) => isoDate(now);
