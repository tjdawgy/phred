import Dexie, { type EntityTable } from 'dexie';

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
  rhr?: number | null; // bpm; null when COROS says "No data"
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
  stressAvg?: number | null; // "Stress: Avg 47"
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
}

export interface StrengthSummary {
  sets: StrengthSet[];
  totalSets: number;
  totalReps: number;
  totalRestSec: number | null;
  bodyParts: string[]; // e.g. ["Legs/Hips"]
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
  detailFields: Record<string, string> | null; // from getActivityDetail
  detailRawId: number | null;
  lapRaw: string | null; // queryActivityLapData response (strength only)
  lapRawId: number | null;
  strength?: StrengthSummary | null; // parsed from lapRaw

  source: Source;
  updatedAt: string;
}

export class HealthDB extends Dexie {
  imports!: EntityTable<ImportRecord, 'id'>;
  healthSamples!: EntityTable<HealthSample, 'id'>;
  settings!: EntityTable<SettingRecord, 'key'>;
  corosRaw!: EntityTable<CorosRaw, 'id'>;
  sleepNights!: EntityTable<SleepNight, 'date'>;
  dailyMetrics!: EntityTable<DailyMetrics, 'date'>;
  recoverySnapshots!: EntityTable<RecoverySnapshot, 'id'>;
  workouts!: EntityTable<Workout, 'labelId'>;

  constructor(name = 'health') {
    super(name);
    // Never edit a shipped version block: add a new version instead.
    this.version(1).stores({
      imports: '++id, importedAt',
      healthSamples: '++id, type, start, end, source, importId, &dedupeKey',
    });
    this.version(2).stores({
      settings: 'key',
    });
    this.version(3).stores({
      corosRaw: '++id, tool, fetchedAt',
      sleepNights: 'date',
      dailyMetrics: 'date',
      recoverySnapshots: '++id, syncedAt',
      workouts: 'labelId, date, sportType',
    });
  }
}

export const db = new HealthDB();
