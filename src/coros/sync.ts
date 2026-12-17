// COROS sync: calls the allowlisted read-only tools one at a time, stores
// every raw response, parses it, and upserts by date or labelId.
import type { DailyMetrics, HealthDB, SleepNight, Workout } from '../db';
import { daysAgo, isoDate, isoWithOffset, localToIso, yyyymmdd } from '../util/time';
import { assertAllowedTool } from './allowlist';
import type { ToolText } from './mcp';
import {
  isStrengthWorkout,
  parseDailyFields,
  parseKeyValueText,
  parseRestingHr,
  parseSleepHrv,
  parseSleepOverview,
  parseDailyHealthData,
  parseSportRecords,
  parseStrengthLaps,
  stripHrvTimeSeries,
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

/**
 * Bump when the parsers change: on next launch, stored raw responses are
 * re-parsed (see reparseStored) so fixes apply without a full re-sync.
 */
export const PARSER_VERSION = 3;

/** Lap-data calls per sync at most (newest workouts first); the rest come on later syncs. */
export const LAPS_PER_SYNC = 20;

export const TOOL_ERROR = 'COROS returned an error';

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

/** The text we keep for a response (the HRV time series is never kept). */
export function textToStore(tool: string, text: string): string {
  return tool === 'querySleepHrv' ? stripHrvTimeSeries(text) : text;
}

async function mergeDaily(db: HealthDB, date: string, patch: Partial<DailyMetrics>) {
  const existing = await db.dailyMetrics.get(date);
  await db.dailyMetrics.put({ ...existing, ...patch, date, source: 'COROS', updatedAt: isoWithOffset() });
}

const EMPTY_SLEEP = {
  sleepScore: null,
  asleepMin: null,
  periodMin: null,
  deepPct: null,
  lightPct: null,
  remPct: null,
  awakePct: null,
  awakeMin: null,
  awakeCount: null,
  sleepStartLocal: null,
  sleepEndLocal: null,
  sleepStart: null,
  sleepEnd: null,
  napsMin: null,
} as const;

/**
 * Parse one stored response and save what it says. Used by the sync and by
 * reparseStored. `fetchedOn` is the day the response was fetched (for the
 * "last 2 days" sleep rule). Returns warnings and any workouts it saved.
 */
export async function applyResponse(
  db: HealthDB,
  tool: string,
  args: Record<string, unknown>,
  text: string,
  rawId: number,
  fetchedOn: Date,
): Promise<{ warnings: SyncWarning[]; workouts: Workout[] }> {
  const warnings: SyncWarning[] = [];
  const workouts: Workout[] = [];
  const add = (ws: ParseWarning[]) => ws.forEach((w) => warnings.push({ ...w, tool }));
  const now = isoWithOffset();

  switch (tool) {
    case 'querySleepOverview': {
      const parsed = parseSleepOverview(text);
      add(parsed.warnings);
      for (const rec of parsed.records) {
        const night: SleepNight = {
          ...rec,
          sleepStart: rec.sleepStartLocal ? localToIso(rec.sleepStartLocal) : null,
          sleepEnd: rec.sleepEndLocal ? localToIso(rec.sleepEndLocal) : null,
          noData: false,
          source: 'COROS',
          rawId,
          updatedAt: now,
        };
        await db.sleepNights.put(night);
      }
      // "Not available yet": for the last 2 days leave it unset so the next
      // sync can fill it in; older dates are marked as no data (unless we
      // already have real data for them).
      const recentFrom = isoDate(daysAgo(1, fetchedOn));
      for (const date of parsed.noData ?? []) {
        if (date >= recentFrom) continue;
        const existing = await db.sleepNights.get(date);
        if (existing && !existing.noData) continue;
        await db.sleepNights.put({ date, ...EMPTY_SLEEP, noData: true, source: 'COROS', rawId, updatedAt: now });
      }
      break;
    }
    case 'querySleepHrv': {
      const parsed = parseSleepHrv(text);
      add(parsed.warnings);
      for (const { date, ...hrv } of parsed.records) await mergeDaily(db, date, hrv);
      break;
    }
    case 'queryRestingHeartRate': {
      const parsed = parseRestingHr(text);
      add(parsed.warnings);
      for (const rec of parsed.records) await mergeDaily(db, rec.date, { rhr: rec.rhr });
      break;
    }
    case 'queryStressLevel': {
      const parsed = parseDailyFields(text, { valueIsStress: true });
      add(parsed.warnings);
      for (const rec of parsed.records) await mergeDaily(db, rec.date, { stress: rec.stress, stressFields: rec.fields });
      break;
    }
    case 'queryDailyHealthData': {
      const parsed = parseDailyHealthData(text);
      add(parsed.warnings);
      for (const { date, fields, ...rest } of parsed.records) await mergeDaily(db, date, { ...rest, dailyFields: fields });
      break;
    }
    case 'querySportRecords': {
      const parsed = parseSportRecords(text);
      add(parsed.warnings);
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
          updatedAt: now,
        };
        await db.workouts.put(merged);
        workouts.push(merged);
      }
      break;
    }
    case 'getActivityDetail':
      await db.workouts.update(String(args.labelId), { detailFields: parseKeyValueText(text), detailRawId: rawId });
      break;
    case 'queryActivityLapData': {
      // Every sport's lap data is kept raw; only strength laps are parsed (into sets) so far.
      const id = String(args.labelId);
      const w = await db.workouts.get(id);
      if (w?.isStrength) {
        const { summary, warnings: ws } = parseStrengthLaps(text);
        ws.forEach((x) => warnings.push({ ...x, tool, raw: `labelId ${id}: ${x.raw}` }));
        await db.workouts.update(id, { lapRaw: text, lapRawId: rawId, strength: summary });
      } else await db.workouts.update(id, { lapRaw: text, lapRawId: rawId });
      break;
    }
    // queryRecoveryStatus snapshots are saved by runSync only (re-parsing must not duplicate them).
  }
  return { warnings, workouts };
}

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
    const text = textToStore(tool, r.text);
    const rawId = (await db.corosRaw.add({ tool, args, fetchedAt: isoWithOffset(), rawText: text, isError: r.isError })) as number;
    return { text, isError: r.isError, rawId };
  };
  const toolError = (tool: string, text: string) => warnings.push({ tool, reason: TOOL_ERROR, raw: text });

  /** Fetch, then parse and save. Returns the saved workouts (for querySportRecords). */
  const fetchAndApply = async (tool: string, args: Record<string, unknown>) => {
    const r = await fetchRaw(tool, args);
    if (r.isError) {
      toolError(tool, r.text);
      return [];
    }
    const out = await applyResponse(db, tool, args, r.text, r.rawId, today);
    warnings.push(...out.warnings);
    return out.workouts;
  };

  /** Days-only tools: try the full window; if COROS refuses, try smaller ones. */
  const fetchDays = async (tool: string) => {
    const sizes = [...new Set(backfill ? [days, 30, RECENT_DAYS] : [RECENT_DAYS])];
    let last: Awaited<ReturnType<typeof fetchRaw>> | null = null;
    for (const d of sizes) {
      last = await fetchRaw(tool, { days: d });
      if (!last.isError) {
        const out = await applyResponse(db, tool, { days: d }, last.text, last.rawId, today);
        warnings.push(...out.warnings);
        return;
      }
    }
    toolError(tool, last!.text);
  };

  try {
    const chunks = dateChunks(days, 7, today);
    for (const [i, range] of chunks.entries()) {
      progress(`Sleep ${i + 1}/${chunks.length}`);
      await fetchAndApply('querySleepOverview', range);
    }
    for (const [i, range] of chunks.entries()) {
      progress(`HRV ${i + 1}/${chunks.length}`); // max 7 days per call
      await fetchAndApply('querySleepHrv', range);
    }
    progress('Resting heart rate');
    await fetchDays('queryRestingHeartRate');
    progress('Stress');
    await fetchDays('queryStressLevel');
    progress('Daily summary');
    await fetchDays('queryDailyHealthData');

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
    for (const [i, range] of chunks.entries()) {
      progress(`Workouts ${i + 1}/${chunks.length}`);
      for (const w of await fetchAndApply('querySportRecords', range)) {
        if (w.detailFields === null) needDetail.push(w);
      }
    }
    // Lap data for every workout still missing it (stored ones too, so older walks and
    // runs fill in), newest first, at most LAPS_PER_SYNC per sync.
    for (const w of (await db.workouts.toArray()).sort((a, b) => (b.startTs ?? 0) - (a.startTs ?? 0) || b.date.localeCompare(a.date)))
      if (w.lapRaw === null && w.sportType !== null && needLaps.length < LAPS_PER_SYNC) needLaps.push(w);
    for (const [i, w] of needDetail.entries()) {
      progress(`Workout details ${i + 1}/${needDetail.length}`);
      if (w.sportType === null) {
        warnings.push({ tool: 'getActivityDetail', date: w.date, reason: 'Workout has no SportType; detail skipped', raw: w.labelId });
        continue;
      }
      await fetchAndApply('getActivityDetail', { labelId: w.labelId, sportType: w.sportType });
    }
    // Lap data for THIS workout (its own labelId and sportType).
    for (const [i, w] of needLaps.entries()) {
      progress(`Workout laps ${i + 1}/${needLaps.length}`);
      await fetchAndApply('queryActivityLapData', { labelId: w.labelId, sportType: w.sportType });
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
  await setSetting(db, KEYS.parserVersion, PARSER_VERSION); // fresh data is already parsed with these parsers
  progress('Done');
  return state;
}

/**
 * Re-parse every stored raw response with the current parsers (oldest first,
 * so newer answers win), and rebuild the last sync's warnings from them.
 * Also removes any HRV time series from stored responses. No network calls.
 */
export async function reparseStored(db: HealthDB): Promise<SyncState> {
  const state = await getSyncState(db);
  const lastSyncFrom = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : Infinity;
  const warnings: SyncWarning[] = state.warnings.filter((w) => w.reason === TOOL_ERROR || /skipped/.test(w.reason));

  const rows = await db.corosRaw.orderBy('id').toArray();
  for (const row of rows) {
    const text = textToStore(row.tool, row.rawText);
    if (text !== row.rawText) await db.corosRaw.update(row.id!, { rawText: text });
    if (row.isError) continue;
    const fetched = new Date(row.fetchedAt);
    const out = await applyResponse(db, row.tool, row.args, text, row.id!, fetched);
    if (fetched.getTime() >= lastSyncFrom) warnings.push(...out.warnings);
  }

  const next: SyncState = { ...state, warnings };
  await setSetting(db, KEYS.sync, next);
  await setSetting(db, KEYS.parserVersion, PARSER_VERSION);
  return next;
}

/** On launch: re-parse stored responses once after a parser update. */
export async function reparseIfParsersChanged(db: HealthDB): Promise<boolean> {
  const version = (await getSetting<number>(db, KEYS.parserVersion)) ?? 1;
  if (version >= PARSER_VERSION) return false;
  if ((await db.corosRaw.count()) === 0) {
    await setSetting(db, KEYS.parserVersion, PARSER_VERSION);
    return false;
  }
  await reparseStored(db);
  return true;
}
