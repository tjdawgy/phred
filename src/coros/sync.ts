// COROS sync: calls the allowlisted read-only tools one at a time, stores
// every raw response, parses it, and upserts by date or labelId.
import type { DailyMetrics, HealthDB, Workout } from '../db';
import { daysAgo, isoWithOffset, yyyymmdd } from '../util/time';
import { assertAllowedTool } from './allowlist';
import type { ToolText } from './mcp';
import {
  isStrengthWorkout,
  parseDailyFields,
  parseKeyValueText,
  parseRestingHr,
  parseSleepHrv,
  parseSleepOverview,
  parseSportRecords,
  type ParseWarning,
} from './parsers';
import { KEYS, getSetting, setSetting } from './tokens';

export type ToolCaller = (tool: string, args: Record<string, unknown>) => Promise<ToolText>;

export type SyncWarning = ParseWarning & { tool: string };

export interface SyncState {
  lastSyncAt: string | null; // last successful sync
  lastAttemptAt: string | null;
  lastError: string | null;
  backfillDone: boolean;
  warnings: SyncWarning[];
}

export const BACKFILL_DAYS = 90;
export const RECENT_DAYS = 7;
const AUTO_SYNC_AFTER_MS = 60 * 60 * 1000;

const EMPTY_STATE: SyncState = { lastSyncAt: null, lastAttemptAt: null, lastError: null, backfillDone: false, warnings: [] };

export async function getSyncState(db: HealthDB): Promise<SyncState> {
  return { ...EMPTY_STATE, ...((await getSetting<SyncState>(db, KEYS.sync)) ?? {}) };
}

/** Auto-sync when online and the last good sync was over an hour ago (or never). */
export function shouldAutoSync(state: SyncState, now: number, online: boolean): boolean {
  if (!online) return false;
  if (!state.lastSyncAt) return true;
  return now - Date.parse(state.lastSyncAt) > AUTO_SYNC_AFTER_MS;
}

/** True for errors that mean "no internet" rather than a COROS problem. */
export function isNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /load failed|failed to fetch|networkerror|network connection|couldn't connect|internet/i.test(msg);
}

/** Date ranges (yyyyMMdd) covering the last `days` days, oldest first, `size` days each. */
export function dateChunks(days: number, size: number, today: Date): { startDate: string; endDate: string }[] {
  const out: { startDate: string; endDate: string }[] = [];
  for (let end = 0; end < days; end += size) {
    const start = Math.min(end + size - 1, days - 1);
    out.push({ startDate: yyyymmdd(daysAgo(start, today)), endDate: yyyymmdd(daysAgo(end, today)) });
  }
  return out.reverse();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const tsToIso = (sec: number | null) => (sec === null ? null : isoWithOffset(new Date(sec * 1000)));

export interface SyncOptions {
  now?: Date;
  pauseMs?: number;
  onProgress?: (message: string) => void;
}

/**
 * One full sync. First sync backfills 90 days; later syncs re-read the last
 * 7 days to catch late updates. Throws on network/sign-in failure (after
 * saving the error); COROS tool errors become warnings and the sync goes on.
 */
export async function runSync(db: HealthDB, call: ToolCaller, opts: SyncOptions = {}): Promise<SyncState> {
  const today = opts.now ?? new Date();
  const pauseMs = opts.pauseMs ?? 400;
  const progress = opts.onProgress ?? (() => {});
  const prev = await getSyncState(db);
  const backfill = !prev.backfillDone;
  const days = backfill ? BACKFILL_DAYS : RECENT_DAYS;
  const warnings: SyncWarning[] = [];
  const attemptAt = isoWithOffset(today);
  let calls = 0;

  /** Call a tool (one at a time, with a pause) and keep the raw response. */
  const fetchRaw = async (tool: string, args: Record<string, unknown>) => {
    assertAllowedTool(tool);
    if (calls++ > 0 && pauseMs > 0) await sleep(pauseMs);
    const r = await call(tool, args);
    const rawId = (await db.corosRaw.add({ tool, args, fetchedAt: isoWithOffset(), rawText: r.text, isError: r.isError })) as number;
    return { ...r, rawId };
  };
  const toolError = (tool: string, text: string) => warnings.push({ tool, reason: 'COROS returned an error', raw: text });
  const addWarnings = (tool: string, ws: ParseWarning[]) => ws.forEach((w) => warnings.push({ ...w, tool }));

  const mergeDaily = async (date: string, patch: Partial<DailyMetrics>) => {
    const existing = await db.dailyMetrics.get(date);
    await db.dailyMetrics.put({ ...existing, ...patch, date, source: 'COROS', updatedAt: isoWithOffset() });
  };

  /** Days-only tools: try the full window; if COROS refuses, try smaller ones. */
  const fetchDays = async (tool: string) => {
    const sizes = [...new Set(backfill ? [days, 30, RECENT_DAYS] : [RECENT_DAYS])];
    let r: Awaited<ReturnType<typeof fetchRaw>> | null = null;
    for (const d of sizes) {
      r = await fetchRaw(tool, { days: d });
      if (!r.isError) return r;
    }
    toolError(tool, r!.text);
    return null;
  };

  try {
    // Sleep, by wake-up date.
    const sleepChunks = dateChunks(days, 7, today);
    for (const [i, range] of sleepChunks.entries()) {
      progress(`Sleep ${i + 1}/${sleepChunks.length}`);
      const r = await fetchRaw('querySleepOverview', range);
      if (r.isError) {
        toolError('querySleepOverview', r.text);
        continue;
      }
      const parsed = parseSleepOverview(r.text);
      addWarnings('querySleepOverview', parsed.warnings);
      for (const rec of parsed.records) {
        await db.sleepNights.put({ ...rec, source: 'COROS', rawId: r.rawId, updatedAt: isoWithOffset() });
      }
    }

    // HRV daily assessment (max 7 days per call).
    const hrvChunks = dateChunks(days, 7, today);
    for (const [i, range] of hrvChunks.entries()) {
      progress(`HRV ${i + 1}/${hrvChunks.length}`);
      const r = await fetchRaw('querySleepHrv', range);
      if (r.isError) {
        toolError('querySleepHrv', r.text);
        continue;
      }
      const parsed = parseSleepHrv(r.text);
      addWarnings('querySleepHrv', parsed.warnings);
      for (const { date, ...hrv } of parsed.records) await mergeDaily(date, hrv);
    }

    progress('Resting heart rate');
    const rhr = await fetchDays('queryRestingHeartRate');
    if (rhr) {
      const parsed = parseRestingHr(rhr.text);
      addWarnings('queryRestingHeartRate', parsed.warnings);
      for (const rec of parsed.records) await mergeDaily(rec.date, { rhr: rec.rhr });
    }

    progress('Stress');
    const stress = await fetchDays('queryStressLevel');
    if (stress) {
      const parsed = parseDailyFields(stress.text, { valueIsStress: true });
      addWarnings('queryStressLevel', parsed.warnings);
      for (const rec of parsed.records) await mergeDaily(rec.date, { stress: rec.stress, stressFields: rec.fields });
    }

    progress('Daily summary');
    const daily = await fetchDays('queryDailyHealthData');
    if (daily) {
      const parsed = parseDailyFields(daily.text);
      addWarnings('queryDailyHealthData', parsed.warnings);
      for (const rec of parsed.records) {
        await mergeDaily(rec.date, { steps: rec.steps, calories: rec.calories, dailyFields: rec.fields });
      }
    }

    progress('Recovery');
    const rec = await fetchRaw('queryRecoveryStatus', {});
    if (rec.isError) toolError('queryRecoveryStatus', rec.text);
    else {
      await db.recoverySnapshots.add({
        syncedAt: isoWithOffset(),
        fields: parseKeyValueText(rec.text),
        rawText: rec.text,
        rawId: rec.rawId,
        source: 'COROS',
      });
    }

    // Workouts: one record per labelId, updated on every sync.
    const needDetail: Workout[] = [];
    const needLaps: Workout[] = [];
    const workoutChunks = dateChunks(days, 7, today);
    for (const [i, range] of workoutChunks.entries()) {
      progress(`Workouts ${i + 1}/${workoutChunks.length}`);
      const r = await fetchRaw('querySportRecords', range);
      if (r.isError) {
        toolError('querySportRecords', r.text);
        continue;
      }
      const parsed = parseSportRecords(r.text);
      addWarnings('querySportRecords', parsed.warnings);
      for (const w of parsed.records) {
        const existing = await db.workouts.get(w.labelId);
        const merged: Workout = {
          detailFields: null,
          detailRawId: null,
          lapRaw: null,
          lapRawId: null,
          ...existing,
          ...w,
          start: tsToIso(w.startTs),
          end: tsToIso(w.endTs),
          isStrength: isStrengthWorkout(w),
          source: 'COROS',
          updatedAt: isoWithOffset(),
        };
        await db.workouts.put(merged);
        if (merged.detailFields === null) needDetail.push(merged);
        if (merged.isStrength && merged.lapRaw === null) needLaps.push(merged);
      }
    }

    for (const [i, w] of needDetail.entries()) {
      progress(`Workout details ${i + 1}/${needDetail.length}`);
      if (w.sportType === null) {
        warnings.push({ tool: 'getActivityDetail', date: w.date, reason: 'Workout has no SportType; detail skipped', raw: w.labelId });
        continue;
      }
      const r = await fetchRaw('getActivityDetail', { labelId: w.labelId, sportType: w.sportType });
      if (r.isError) toolError('getActivityDetail', r.text);
      else await db.workouts.update(w.labelId, { detailFields: parseKeyValueText(r.text), detailRawId: r.rawId });
    }

    // Strength: lap/set data for THIS workout (its own labelId and sportType).
    for (const [i, w] of needLaps.entries()) {
      progress(`Strength sets ${i + 1}/${needLaps.length}`);
      if (w.sportType === null) continue;
      const r = await fetchRaw('queryActivityLapData', { labelId: w.labelId, sportType: w.sportType });
      if (r.isError) toolError('queryActivityLapData', r.text);
      else await db.workouts.update(w.labelId, { lapRaw: r.text, lapRawId: r.rawId });
    }
  } catch (err) {
    await setSetting(db, KEYS.sync, {
      ...prev,
      lastAttemptAt: attemptAt,
      lastError: err instanceof Error ? err.message : String(err),
    } satisfies SyncState);
    throw err;
  }

  const state: SyncState = {
    lastSyncAt: isoWithOffset(),
    lastAttemptAt: attemptAt,
    lastError: null,
    backfillDone: true,
    warnings,
  };
  await setSetting(db, KEYS.sync, state);
  progress('Done');
  return state;
}
