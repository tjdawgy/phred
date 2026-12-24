import Dexie, { type EntityTable, type Transaction } from 'dexie';
import type { Load, PlanRow, RepUnit, SessionItem, TestMeasure } from './workouts/program';
import type { ConsistencyGoal } from './workouts/tests';
import { migrateToV10, migrateToV12, migrateToV13, migrateToV14, migrateToV15, migrateToV5, migrateToV6, migrateToV7, migrateToV9 } from './migrations';

// ---- Version 1 (shelved Apple Health Shortcut import; tables kept so existing data isn't lost)
export interface ImportRecord {
  id?: number;
  importedAt: string;
  rawText: string;
  lineCount: number;
  addedCount: number;
  duplicateCount: number;
  errorCount: number;
}

export interface HealthSample {
  id?: number;
  type: string;
  start: string;
  end: string | null;
  value: number | string | null;
  unit: string;
  source: string;
  extra: string[];
  importId: number;
  dedupeKey: string;
}

// ---- Version 2
/** Small key/value store for app settings (e.g. COROS sign-in tokens). */
export interface SettingRecord {
  key: string;
  value: unknown;
}

// ---- Version 3: COROS sync. Units are metric, as COROS sends them.
export type Source = 'COROS';

/** Every COROS tool response, exactly as received. */
export interface CorosRaw {
  id?: number;
  tool: string;
  args: Record<string, unknown>;
  fetchedAt: string; // ISO 8601 with offset
  rawText: string;
  isError: boolean;
}

/** One night of sleep, dated by the wake-up day. */
export interface SleepNight {
  date: string; // YYYY-MM-DD (wake-up date)
  sleepScore: number | null;
  asleepMin: number | null;
  periodMin: number | null;
  deepPct: number | null;
  lightPct: number | null;
  remPct: number | null;
  awakePct: number | null;
  awakeMin: number | null;
  awakeCount: number | null;
  /** "YYYY-MM-DDTHH:mm" in the COROS account's local time (COROS gives no offset). */
  sleepStartLocal: string | null;
  sleepEndLocal: string | null;
  /** The same times as ISO 8601 with the phone's offset for that date. */
  sleepStart?: string | null;
  sleepEnd?: string | null;
  napsMin: number | null;
  /** True when COROS said there's no sleep data for this (older) date. */
  noData?: boolean;
  source: Source;
  rawId: number;
  updatedAt: string;
}

/** Known: Above, Normal, Below, Low. Any other word COROS sends is stored as-is. */
export type HrvStatus = 'Below' | 'Normal' | 'Above' | 'Low' | (string & {});

/** One row per date. Fields are filled in by different COROS tools. */
export interface DailyMetrics {
  date: string; // YYYY-MM-DD
  rhr?: number | null; // bpm; null when COROS says "No data" (queryDailyHealthData "Test RHR", before: queryRestingHeartRate)
  hrvAvg?: number | null; // ms
  hrvStatus?: HrvStatus | null;
  hrvLow?: number | null;
  hrvHigh?: number | null;
  hrvBaseline?: number | null;
  stress?: number | null; // from queryStressLevel
  steps?: number | null;
  calories?: number | null; // kcal
  // From queryDailyHealthData:
  exerciseMin?: number | null;
  stressAvg?: number | null; // "Average Stress: 33" (before Dec 2026: "Stress: Avg 47")
  hrAvg?: number | null; // bpm, the whole day ("Heart Rate: Avg … | Min … | Max …")
  hrMin?: number | null;
  hrMax?: number | null;
  // From queryEvoLab {section: 'trainingLoad'} (no index, no version bump):
  loadComment?: string | null; // "Optimized", "Maintaining", …
  loadShort?: number | null; // Short-Term Load
  loadLong?: number | null; // Long-Term Load
  loadRatio?: number | null; // Load Ratio
  sleepHrAvg?: number | null; // bpm, from its Sleep Summary
  sleepHrMin?: number | null;
  sleepHrMax?: number | null;
  stressFields?: Record<string, string>;
  dailyFields?: Record<string, string>;
  source: Source;
  updatedAt: string;
}

export interface RecoverySnapshot {
  id?: number;
  syncedAt: string;
  fields: Record<string, string>;
  rawText: string;
  rawId: number;
  source: Source;
}

/** One work set of a strength workout (from queryActivityLapData). */
export interface StrengthSet {
  exercise: string | null; // exerciseNameKey, e.g. "Legs/Hips"
  reps: number;
  seconds: number | null;
  avgHr: number | null;
  maxHr: number | null;
  weight?: number; // only when entered on the watch (> 0), COROS units
  /** The rest lap right after this set (seconds), when there is one. */
  restAfterSec?: number | null;
  /** 1-based exercise group (COROS's summary laps), when the lap data has them. */
  group?: number;
}

/** One exercise group: COROS's summary lap for it (sets, reps, work time) and its Rest lap. */
export interface StrengthGroup {
  exercise: string | null; // body-part label, e.g. "Legs/Hips"
  sets: number;
  reps: number;
  workSec: number | null;
  restSec: number | null;
  avgHr: number | null;
  maxHr: number | null;
}

export interface StrengthSummary {
  sets: StrengthSet[];
  totalSets: number;
  totalReps: number;
  totalRestSec: number | null;
  bodyParts: string[]; // e.g. ["Legs/Hips"]
  groups?: StrengthGroup[];
}

/** One workout per COROS labelId. */
export interface Workout {
  labelId: string; // kept as text: too big for a JS number
  date: string; // YYYY-MM-DD
  sportName: string;
  sportType: number | null;
  location: string | null;
  startTs: number | null; // Unix seconds
  endTs: number | null;
  start: string | null; // ISO 8601 with offset (from startTs)
  end: string | null;
  durationSec: number | null;
  distanceKm: number | null;
  sets: number | null;
  avgHr: number | null;
  calories: number | null; // kcal
  /** Every "Key: value" from the activity list, as text. */
  listFields: Record<string, string>;
  isStrength: boolean;
  detailFields: Record<string, string> | null; // from queryActivityDetail (getActivityDetail before Dec 17 2026)
  detailRawId: number | null;
  summaryFields?: Record<string, string> | null; // from queryActivitySummary
  summaryRawId?: number | null;
  lapRaw: string | null; // queryActivityLapData response (every sport)
  lapRawId: number | null;
  strength?: StrengthSummary | null; // parsed from lapRaw
  /** Chart data from the workout's FIT file (loaded on demand; no index, no version bump). */
  fit?: import('./training/fitLoad').WorkoutFit | null;
  /** What happened the last time the FIT file was asked for, in words. */
  fitLog?: string[] | null;
  /** When the sync last tried to load the FIT file by itself (once per workout; D63). */
  fitAutoAt?: string | null;

  source: Source;
  updatedAt: string;
}

// ---- Version 4: manual water and caffeine logging (source "manual")
export type ManualSource = 'manual';

export interface WaterEntry {
  id?: number;
  time: string; // ISO 8601 with offset
  date: string; // local YYYY-MM-DD of `time` (a day = local midnight to midnight)
  oz: number; // US fl oz
  source: ManualSource;
}

export interface CaffeineEntry {
  id?: number;
  time: string; // ISO 8601 with offset
  date: string; // local YYYY-MM-DD of `time`
  mg: number;
  drinkId: number | null; // the saved drink it came from, if any
  drinkName: string; // copied at logging time (editing a drink doesn't rewrite history)
  oz: number | null; // fl oz, if known
  countsAsWater: boolean; // adds `oz` to that day's water total
  /** The food entry logged with it from a linked drink (D65, version 13); null = none. */
  foodLogId?: number | null;
  source: ManualSource;
}

/** Version 4 only (seeded quick-add drinks). Replaced by `drinks` in version 5; kept empty. */
export interface DrinkPreset {
  id?: number;
  name: string;
  mg: number;
  oz: number | null;
  countsAsWater: boolean;
  order: number;
  note?: string;
  source: ManualSource;
}

// ---- Version 5: the drinks library builds itself from what's logged.
export interface Drink {
  id?: number;
  key: string; // lowercased, trimmed name (unique)
  name: string;
  mg: number; // default mg: from the last log, or edited in the list
  oz: number | null;
  countsAsWater: boolean;
  lastUsedAt: string; // ISO time of the latest entry ('' if never logged)
  uses: number;
  /** Nutrition (D65, version 13): logging this drink also logs this food; null = not linked. */
  foodLink?: DrinkFoodLink | null;
  /** The can's barcode in canonical form (D85; no index, no version bump); missing/null = none. */
  barcode?: string | null;
  /** From the "New drink" review (D85), when known. */
  brand?: string | null;
  source: ManualSource;
}

/**
 * A drink's food (D65): `amount` × the food's portion `portionLabel` is one
 * serving, which has `mg` caffeine. A log of X mg logs X / mg servings.
 */
export interface DrinkFoodLink {
  foodId: number;
  portionLabel: string;
  amount: number;
  mg: number;
  /** The portion as it was when linked (no index, no version bump): used when the food's portions no longer have `portionLabel`. */
  portion?: Portion;
}

/** Goals are stored as versions: each applies from `startDate` on. */
interface GoalVersion {
  id?: number;
  startDate: string;
  source: ManualSource;
}

export interface WaterTarget extends GoalVersion {
  kind: 'water';
  mode: 'fixed' | 'ramp';
  fixedOz: number; // "Fixed" mode
  rampStart: string; // "Ramp" mode: the ramp starts the week of this date…
  startOz: number; // …at this amount,
  stepOz: number; // goes up this much each week
  stepDay: number; // on this weekday (0 = Sunday … 6 = Saturday)
  goalOz: number; // until it reaches this
  activeBonusOz: number;
  activeMinutes: number; // COROS exercise minutes that make an "active day"
}

export interface CaffeineTarget extends GoalVersion {
  kind: 'caffeine';
  capMg: number;
  cutoff: string; // "HH:mm" local; caffeine at or after this is "late"
}

export interface SleepTarget extends GoalVersion {
  kind: 'sleep';
  targetMin: number; // minutes asleep
}

/**
 * Weight goal (D40). Blank values use the defaults: start weight = the first
 * weigh-in on or after `fromDate`; target = start × 0.95 (see src/weight/weight.ts).
 */
export interface WeightTarget extends GoalVersion {
  kind: 'weight';
  fromDate: string; // the goal is measured from this date (YYYY-MM-DD)
  startLb: number | null; // null = the first weigh-in on or after fromDate
  targetLb: number | null; // null = start × 0.95
}

/**
 * Food targets (D51), versions 10–11 only. Since version 12 (D58) they are
 * nutrient goals (`nutrientGoals`); migrateToV12 moves them and removes these rows.
 */
export interface FoodTarget extends GoalVersion {
  kind: 'food';
  mealCarbsG: number; // ≤ per meal
  dayCarbsG: number; // ≤ per day
  fiberG: number; // goal per day
}

/** Eating window (D52). Versions give the on/off dates; `end` is after `start` (same day). */
export interface EatingWindowTarget extends GoalVersion {
  kind: 'eatingWindow';
  enabled: boolean;
  start: string; // "HH:mm" local
  end: string; // "HH:mm" local
}

export type Target = WaterTarget | CaffeineTarget | SleepTarget | WeightTarget | FoodTarget | EatingWindowTarget;

// ---- Version 6: morning and night check-ins with quick tags.
export type CheckinKind = 'morning' | 'night';

/** One check-in per kind per date. Editing replaces it. */
export interface Checkin {
  id?: number;
  date: string; // local YYYY-MM-DD (a night check-in before 4 AM belongs to the day before)
  kind: CheckinKind;
  /** Item id → 1–5, or null when skipped. Items: see src/checkins/checkins.ts. */
  answers: Record<string, number | null>;
  tagIds: string[];
  note: string;
  /** Night only (D75): "Grateful for…", trimmed; '' = skipped. Missing on older rows = ''. No index, no version bump. */
  grateful?: string;
  source: ManualSource;
  createdAt: string; // ISO 8601 with offset
  updatedAt: string;
}

/** Quick tags. Never deleted (only renamed or hidden), so history keeps its labels. */
export interface Tag {
  id: string; // starter tags have fixed ids, e.g. 'late-caffeine'
  label: string;
  hidden: boolean;
  createdAt: string;
}

// ---- Version 7: weight (D38). One weigh-in per date.
export interface WeightEntry {
  id?: number;
  date: string; // local YYYY-MM-DD
  lb: number; // one decimal
  time: string; // ISO 8601 with the local offset
  source: ManualSource;
  createdAt: string; // ISO 8601 with offset
  updatedAt: string;
}

// ---- Version 8: supplements & meds (D41–D45). Nothing seeded.
export type SupplementKind = 'supplement' | 'med' | 'rx';

export interface SupplementItem {
  id?: number;
  name: string;
  brand: string;
  kind: SupplementKind;
  strength: string; // free text, e.g. "1,000 mg"
  unit: string; // cap, tab, scoop…
  startDate: string; // YYYY-MM-DD (may be in the future)
  /** First date it is no longer taken (Stop sets it to today). Never deleted. */
  stopDate: string | null;
  onHand: number | null; // null = not counted
  refillAlertDays: number;
  notes: string;
  /** What one unit (one cap/tab) contains (D47). [] = none entered. Added in version 9. */
  ingredients: Ingredient[];
  /** Key of the taper whose "last week started: stop the replaced item?" question was answered (D44). */
  taperAsked?: string | null;
  /** The product's barcode (D66, version 14), canonical digits (src/barcode/barcode.ts); null = none. */
  barcode?: string | null;
  source: ManualSource;
  createdAt: string; // ISO 8601 with offset
  updatedAt: string;
}

// ---- Version 9: ingredients per item (D47).
/** 'kcal' and 'mcg DFE' since version 12 (D59): calories, and folate as dietary folate equivalents. */
export type IngredientUnit = 'IU' | 'mcg' | 'mg' | 'g' | 'CFU' | 'kcal' | 'mcg DFE' | 'other';

/** One ingredient, per one unit of the item. */
export interface Ingredient {
  id: string;
  /** Stable nutrient key from the fixed list (src/supplements/ingredients.ts), or null for "Other". */
  key: string | null;
  name: string; // the list's display name, or the typed name for "Other"
  amount: number;
  unit: IngredientUnit;
}

export interface Dose {
  id: string; // stays the same across schedule versions, so logs keep pointing at it
  label: string; // e.g. "With breakfast"
  time: string; // "HH:MM" local ('' allowed for as-needed)
  amount: number; // in the item's unit
  weekdays: 'daily' | number[]; // 0 = Sunday … 6 = Saturday
  asNeeded: boolean; // shown, never counted as missed
}

export interface Taper {
  startDate: string; // week 1 starts here
  weeks: number[][]; // weekdays per week; after the last week, the last set continues
  replacesItemId: number | null; // on taper days that item isn't due
}

/** A schedule version: in effect from `effectiveFrom` until the next version. */
export interface SupplementSchedule {
  id?: number;
  itemId: number;
  effectiveFrom: string; // YYYY-MM-DD
  doses: Dose[];
  taper: Taper | null;
  source: ManualSource;
  createdAt: string;
}

/** One per date × item × dose. No log = pending today, missed once the day is over. */
export interface SupplementLog {
  id?: number;
  date: string; // YYYY-MM-DD the dose was due
  itemId: number;
  doseId: string;
  status: 'taken' | 'skipped';
  amount: number; // the dose amount when it was logged (taken subtracts it from on-hand)
  at: string; // ISO 8601 with offset
  source: ManualSource;
}

// ---- Version 10: food (D49, D50). The library builds itself from what's logged.
export type FoodKind = 'usda' | 'custom' | 'estimate';
export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';

/**
 * A way to measure a food. `grams` when known. For per-serving foods,
 * `servings` says how many servings it is (the serving itself is 1).
 */
export interface Portion {
  label: string; // "1 cup slices", "1 container", "g", "oz"
  grams: number | null;
  servings?: number;
}

/** Nutrient key → amount (units: see src/food/nutrients.ts). Unknown nutrients are left out, never 0. */
export type Nutrients = Record<string, number>;

export interface Food {
  id?: number;
  name: string;
  brand: string | null;
  kind: FoodKind;
  fdcId: number | null;
  usdaDataType: string | null; // 'Foundation' | 'SR Legacy' | 'Survey (FNDDS)' | 'Branded' | …
  /** What `nutrients` are for: 100 g, or one serving (portions with `servings: 1`). */
  basis: 'per100g' | 'perServing';
  /** Grams in one serving (perServing foods), when known. */
  servingGrams: number | null;
  nutrients: Nutrients;
  portions: Portion[];
  /** Short name shown everywhere instead of `name` (D61); `name` stays on the detail. No index, optional. */
  displayName?: string | null;
  /** Canonical barcode (src/barcode/barcode.ts), indexed since v15 (D68): a rescan finds the food offline. */
  barcode: string | null;
  /** Hidden from search and Recent (a used food can't be deleted). */
  hidden: boolean;
  lastUsedAt: string; // ISO; '' if never logged
  useCount: number;
  /** Where its numbers came from: USDA, Open Food Facts (a barcode lookup, D67), or typed / read from a label. */
  source: 'USDA' | 'Open Food Facts' | 'Claude estimate' | ManualSource;
  createdAt: string;
  updatedAt: string;
}

/** One logged food. `nutrients` is a snapshot of this entry's totals: editing the library food never changes it. */
export interface FoodLog {
  id?: number;
  date: string; // local YYYY-MM-DD of `at`
  at: string; // ISO 8601 with offset
  meal: Meal;
  foodId: number | null; // null: a quick estimate not saved to the library
  foodName: string; // copied at logging time
  /** "Rename" of an entry with no library food (D61). Entries of a library food show the food's display name. */
  displayName?: string | null;
  kind: FoodKind;
  amount: number;
  portionLabel: string;
  grams: number | null;
  /** How many basis units (100 g, or servings) this entry is; editing the amount scales the snapshot by it. */
  factor: number;
  nutrients: Nutrients;
  /** The caffeine log this entry was logged with (a linked drink, D65, version 13); null = none. Its snapshot has no caffeine. */
  caffeineEntryId?: number | null;
  /** 'Claude estimate': added with "Paste from Claude" (D88). */
  source: ManualSource | 'Claude estimate';
  createdAt: string;
  updatedAt: string;
}

/**
 * One item of a saved meal (D72). `food`: a library food; its nutrients are read when the meal is
 * logged. `estimate`: carries its own numbers. A food deleted from the library leaves
 * `foodId: null` and `lostFoodId` ("Missing food"; Undo of the delete links it again).
 */
export interface SavedMealItem {
  id: string;
  kind: 'food' | 'estimate';
  foodId: number | null;
  lostFoodId?: number;
  name: string; // copied when added (shown for a missing food)
  amount: number;
  portion: Portion;
  /** Estimates only: nutrients in ONE portion. */
  nutrients: Nutrients | null;
}

// ---- Version 19: saved meals (D72).
export interface SavedMeal {
  id?: number;
  name: string;
  items: SavedMealItem[];
  useCount: number;
  lastUsedAt: string; // ISO; '' if never logged
  source: ManualSource;
  createdAt: string;
  updatedAt: string;
}

// ---- Version 11: labs (D53–D56). The marker list builds itself from what's entered.
export interface LabMarker {
  id?: number;
  key: string; // slug of the name (unique), e.g. "ldl_c"
  name: string;
  category: string; // e.g. "Lipids" ('' = Other)
  unit: string; // the usual unit (each result keeps its own)
  tracked: boolean; // starred: shown first on the Labs screen
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** One blood draw. Rows with the same date + lab form one panel. */
export interface LabPanel {
  id?: number;
  date: string; // draw date YYYY-MM-DD
  lab: string;
  orderedBy: string;
  fasting: boolean | null;
  notes: string;
  source: 'import' | ManualSource;
  createdAt: string;
  updatedAt: string;
}

/** One marker in one panel (unique on panelId + markerId). */
export interface LabResult {
  id?: number;
  panelId: number;
  markerId: number;
  value: number | null; // null for text results ("Negative")
  valueText: string; // as printed, e.g. "<0.5", "Negative", "5.2"
  comparator: '<' | '>' | null; // "<0.5" → value 0.5, comparator '<'
  unit: string;
  refLow: number | null;
  refHigh: number | null;
  refText: string; // as printed, e.g. "<100", "3.5-5.0"
  optimalLow: number | null;
  optimalHigh: number | null;
  source: 'import' | ManualSource;
  createdAt: string;
  updatedAt: string;
}

export type PrepLeadTime = '2w' | '72h' | '24h' | 'morning';

export interface PrepItem {
  id: string;
  text: string;
  leadTime: PrepLeadTime;
  /** The draw date it was checked off for (checks reset when the date changes). */
  doneFor: string | null;
}

/** Next labs (D56): one row, id 'main'. Missing = the defaults. */
export interface LabSettings {
  id: string;
  /** null = latest panel + 6 months. */
  nextDrawDate: string | null;
  prepItems: PrepItem[];
  updatedAt: string;
}

// ---- Version 12: flexible nutrient goals (D58) and provider-approved upper limits (D60).
export type GoalPeriod = 'meal' | 'day';
export type GoalType = 'max' | 'min' | 'range';

/**
 * One version of a nutrient goal. A goal is all rows with the same `goalId`;
 * the version in effect on a date is the latest with startDate ≤ date
 * (nothing before the first). `ended` = deleted from that date on.
 * Values are in the nutrient's food unit (src/food/nutrients.ts).
 */
export interface NutrientGoal {
  id?: number;
  goalId: string;
  startDate: string; // YYYY-MM-DD
  key: string; // nutrient key, e.g. 'carbs'
  period: GoalPeriod;
  type: GoalType;
  min: number | null; // 'min' and 'range'
  max: number | null; // 'max' and 'range'
  ended: boolean;
  source: ManualSource;
  createdAt: string;
}

/** A nutrient whose upper-limit warning the provider approved (D60). Deleting the row undoes it. */
export interface ProviderApproval {
  key: string; // nutrient key
  since: string; // YYYY-MM-DD
  createdAt: string;
}

// ---- Version 16: training program and lifting log (D73, D76–D78)
export type ProgramStatus = 'active' | 'retired';

/** An imported training program (D73). One is active at a time. Re-importing replaces `rows`; logged history is linked by exercise name. */
export interface Program {
  id?: number;
  name: string;
  /** Week 1 starts on this date (YYYY-MM-DD). */
  startDate: string;
  status: ProgramStatus;
  rows: PlanRow[];
  /** The CSV as pasted (the last import). */
  csv: string;
  retiredAt: string | null;
  source: 'import';
  createdAt: string;
  updatedAt: string;
  /** Consistency goals (D80; no index, no version bump). Missing = DEFAULT_CONSISTENCY. */
  consistency?: ConsistencyGoal;
}

/**
 * A program test result (D80, version 17): one per program × test_key × role (entering it again
 * replaces it). Kept apart from sets, so it never counts toward lb lifted.
 */
export interface TestResult {
  id?: number;
  programId: number;
  /** test_key, lowercased. */
  testKey: string;
  role: 'baseline' | 'retest';
  /** The test's name when entered. */
  name: string;
  measure: TestMeasure;
  /** lb / reps / m / in as typed (in may be negative); time in seconds; yes = 1, no = 0. */
  value: number;
  date: string; // YYYY-MM-DD, local day of `at`
  at: string; // ISO with offset
  /** The lifting session it was entered in; null = Training tab or the goals page. */
  sessionId: number | null;
  source: 'manual';
  createdAt: string;
  updatedAt: string;
}

/** One lifting session (D76). `startedAt` / `endedAt` (Start / Finish taps) let v1b link it to a COROS workout. */
export interface WorkoutSession {
  id?: number;
  date: string; // local day of startedAt
  status: 'active' | 'done';
  startedAt: string; // ISO with offset
  endedAt: string | null;
  programId: number | null;
  programName: string;
  week: number;
  phase: string;
  dayName: string;
  weekday: number;
  /** The week's notes shown at the top ("Find your weights"). */
  weekNotes: string[];
  items: SessionItem[];
  /** COROS workouts (labelIds) linked to this session (D81; no index, no version bump; missing = none). A COROS workout links to at most one session. */
  corosIds?: string[];
  source: 'manual';
  createdAt: string;
  updatedAt: string;
}

/** A workout entered by hand, without the watch (D74, version 18). */
export interface ManualWorkout {
  id?: number;
  date: string; // local day of `start`
  start: string; // ISO with offset
  /** Basketball, Walk, … or a type typed under Other. */
  type: string;
  durationMin: number;
  distanceMi: number | null;
  /** 1–10; null = not given. */
  effort: number | null;
  notes: string;
  /** Zone 2 minutes (estimate), typed by hand; null = none. */
  zone2Min: number | null;
  /** Counts toward the consistency gym days (D80). */
  gymDay: boolean;
  source: 'manual';
  createdAt: string;
  updatedAt: string;
}

/** A link suggestion answered "Not this one" (D81, version 18): never suggested again. */
export interface LinkDismissal {
  id?: number;
  sessionId: number;
  labelId: string;
  at: string;
}

/** One set row (D76). Saved as it's typed; only `done` sets count (history, volume, sets.csv). */
export interface WorkoutSet {
  id?: number;
  sessionId: number;
  date: string; // the session's date
  itemId: string;
  /** The name it's logged under (a swap's own name). */
  exercise: string;
  exerciseKey: string;
  idx: number; // order within the item
  weightLb: number | null;
  reps: number | null;
  /** Reps left (0–4; 4 = "4+"); null = not given. */
  repsLeft: number | null;
  unit: RepUnit;
  load: Load | null;
  perSide: boolean;
  done: boolean;
  loggedAt: string | null;
  source: 'manual';
}

/**
 * The schema of each version (only what changed). Never edit a shipped version:
 * add a new one. Backups use this to rebuild an older database and migrate it.
 */
export const STORES: Record<number, Record<string, string | null>> = {
  1: {
    imports: '++id, importedAt',
    healthSamples: '++id, type, start, end, source, importId, &dedupeKey',
  },
  2: { settings: 'key' },
  3: {
    corosRaw: '++id, tool, fetchedAt',
    sleepNights: 'date',
    dailyMetrics: 'date',
    recoverySnapshots: '++id, syncedAt',
    workouts: 'labelId, date, sportType',
  },
  4: {
    waterEntries: '++id, date, time',
    caffeineEntries: '++id, date, time',
    drinkPresets: '++id, order',
    targets: '++id, kind, startDate',
  },
  // v5: drinks library from logged entries; flexible goals (see src/migrations.ts).
  5: { drinks: '++id, &key, lastUsedAt', caffeineEntries: '++id, date, time, drinkId' },
  // v6: check-ins and tags (starter tags seeded by migrateToV6 / ensureTags).
  6: { checkins: '++id, &[date+kind], date', tags: 'id' },
  // v7: weigh-ins, one per date (the weight goal's first version is added by migrateToV7).
  7: { weights: '++id, &date' },
  // v8: supplements & meds (D41–D45). New empty tables, nothing to move.
  8: {
    supplementItems: '++id, name',
    supplementSchedules: '++id, &[itemId+effectiveFrom], itemId',
    supplementLogs: '++id, &[date+itemId+doseId], date, itemId',
  },
  // v9: ingredients per item (D47). Same indexes; migrateToV9 gives every item ingredients: [].
  9: { supplementItems: '++id, name' },
  // v10: food library and food logs (D49, D50). migrateToV10 adds the food and eating-window goals.
  10: { foods: '++id, name, fdcId, lastUsedAt', foodLogs: '++id, date, at, foodId' },
  // v11: labs (D53–D56). New empty tables, nothing to move.
  11: {
    labMarkers: '++id, &key, category',
    labPanels: '++id, date',
    labResults: '++id, &[panelId+markerId], panelId, markerId',
    labSettings: 'id',
  },
  // v12: nutrient goals (D58; migrateToV12 moves the food targets) and provider-approved marks (D60).
  12: { nutrientGoals: '++id, goalId, startDate, key', providerApprovals: 'key' },
  // v13: drinks linked to foods (D65). migrateToV13 gives drinks foodLink: null and entries their partner ids (null).
  13: { caffeineEntries: '++id, date, time, drinkId, foodLogId' },
  // v14: barcodes on supplement items (D66, D67). migrateToV14 gives existing items barcode: null.
  14: { supplementItems: '++id, name, barcode' },
  // v15: barcodes on foods (D66, D68). migrateToV15 rewrites each food's barcode in canonical form (or null).
  15: { foods: '++id, name, fdcId, lastUsedAt, barcode' },
  // v16: training program and lifting log (D73, D76–D78). New empty tables, nothing to move.
  16: {
    programs: '++id, status',
    workoutSessions: '++id, date, status',
    workoutSets: '++id, sessionId, exerciseKey, date',
  },
  // v17: program test results (D80). New empty table, nothing to move.
  17: { testResults: '++id, &[programId+testKey+role], programId, date' },
  // v18: manual workouts (D74) and dismissed COROS link suggestions (D81). New empty tables, nothing to move.
  18: { manualWorkouts: '++id, date', linkDismissals: '++id, &[sessionId+labelId], sessionId' },
  // v19: saved meals (D72). New empty table, nothing to move.
  19: { savedMeals: '++id' },
};

/** Data-moving upgrades, by the version they upgrade to. */
const UPGRADES: Record<number, (tx: Transaction) => Promise<void>> = { 5: migrateToV5, 6: migrateToV6, 7: migrateToV7, 9: migrateToV9, 10: migrateToV10, 12: migrateToV12, 13: migrateToV13, 14: migrateToV14, 15: migrateToV15 };

/** The current database version. */
export const DB_VERSION = Math.max(...Object.keys(STORES).map(Number));

export class HealthDB extends Dexie {
  imports!: EntityTable<ImportRecord, 'id'>;
  healthSamples!: EntityTable<HealthSample, 'id'>;
  settings!: EntityTable<SettingRecord, 'key'>;
  corosRaw!: EntityTable<CorosRaw, 'id'>;
  sleepNights!: EntityTable<SleepNight, 'date'>;
  dailyMetrics!: EntityTable<DailyMetrics, 'date'>;
  recoverySnapshots!: EntityTable<RecoverySnapshot, 'id'>;
  workouts!: EntityTable<Workout, 'labelId'>;
  waterEntries!: EntityTable<WaterEntry, 'id'>;
  caffeineEntries!: EntityTable<CaffeineEntry, 'id'>;
  drinkPresets!: EntityTable<DrinkPreset, 'id'>;
  drinks!: EntityTable<Drink, 'id'>;
  targets!: EntityTable<Target, 'id'>;
  checkins!: EntityTable<Checkin, 'id'>;
  tags!: EntityTable<Tag, 'id'>;
  weights!: EntityTable<WeightEntry, 'id'>;
  supplementItems!: EntityTable<SupplementItem, 'id'>;
  supplementSchedules!: EntityTable<SupplementSchedule, 'id'>;
  supplementLogs!: EntityTable<SupplementLog, 'id'>;
  foods!: EntityTable<Food, 'id'>;
  foodLogs!: EntityTable<FoodLog, 'id'>;
  labMarkers!: EntityTable<LabMarker, 'id'>;
  labPanels!: EntityTable<LabPanel, 'id'>;
  labResults!: EntityTable<LabResult, 'id'>;
  labSettings!: EntityTable<LabSettings, 'id'>;
  nutrientGoals!: EntityTable<NutrientGoal, 'id'>;
  providerApprovals!: EntityTable<ProviderApproval, 'key'>;
  programs!: EntityTable<Program, 'id'>;
  workoutSessions!: EntityTable<WorkoutSession, 'id'>;
  workoutSets!: EntityTable<WorkoutSet, 'id'>;
  testResults!: EntityTable<TestResult, 'id'>;
  manualWorkouts!: EntityTable<ManualWorkout, 'id'>;
  linkDismissals!: EntityTable<LinkDismissal, 'id'>;
  savedMeals!: EntityTable<SavedMeal, 'id'>;

  constructor(name = 'health') {
    super(name);
    for (const v of Object.keys(STORES).map(Number)) {
      const version = this.version(v).stores(STORES[v]);
      if (UPGRADES[v]) version.upgrade(UPGRADES[v]);
    }
  }
}

export const db = new HealthDB();
