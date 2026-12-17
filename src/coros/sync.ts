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
  parseTrainingLoad,
  parseSportRecords,
  parseStrengthLaps,
  stripHrvTimeSeries,
  type ParseWarning,
} from './parsers';
import { KEYS, getSetting, setSetting, type CorosToolInfo, type CorosToolList } from './tokens';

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
export const PARSER_VERSION = 5;

/** Lap-data calls per sync at most (newest workouts first); the rest come on later syncs. */
export const LAPS_PER_SYNC = 20;

/** FIT files the sync loads by itself per day (COROS allows 50 a day; D63). */
export const FIT_AUTO_PER_DAY = 10;
/** Only workouts from the last this-many days load by themselves; older ones use the button. */
export const FIT_AUTO_DAYS = RECENT_DAYS;
export const FIT_DAY_KEY = 'fit.autoDay';
export const FIT_NOT_LOADED = 'FIT file not loaded automatically (the workout screen can try again)';

export const TOOL_ERROR = 'COROS returned an error';
export const NOT_OFFERED = "COROS doesn't offer this tool now; skipped";

/**
 * Errors that stop the whole sync: no internet, or the sign-in / token is bad (every
 * other call would fail the same way). Anything else (e.g. "MCP error -32602: Unknown
 * tool") is about one call: it becomes a warning and the sync goes on.
 */
export function stopsSync(err: unknown): boolean {
  if (isNetworkError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /not connected|sign[- ]?in|token|\b40[13]\b|unauthori[sz]ed|forbidden/i.test(msg);
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message || err.name : String(err));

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
    case 'queryEvoLab': {
      if (args.section !== 'trainingLoad') break; // recovery is saved as a snapshot by runSync
      const parsed = parseTrainingLoad(text);
      add(parsed.warnings);
      for (const { date, fields: _f, ...load } of parsed.records) await mergeDaily(db, date, load);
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
    case 'getActivityDetail': // the name before Dec 17 2026
    case 'queryActivityDetail':
      await db.workouts.update(String(args.labelId), { detailFields: parseKeyValueText(text), detailRawId: rawId });
      break;
    case 'queryActivitySummary':
      await db.workouts.update(String(args.labelId), { summaryFields: parseKeyValueText(text), summaryRawId: rawId });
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
    // Recovery snapshots (queryEvoLab recovery / queryRecoveryStatus) are saved by runSync only (re-parsing must not duplicate them).
  }
  return { warnings, workouts };
}

export interface SyncOptions {
  now?: Date;
  pauseMs?: number;
  onProgress?: (message: string) => void;
  /** The server's tools/list. When given, only tools it offers are called. */
  listTools?: () => Promise<CorosToolInfo[]>;
  /** Load one workout's FIT file (D63). Not given = no automatic FIT loading. */
  loadFit?: (w: Workout) => Promise<{ fit: unknown; log: string[] }>;
}

/**
 * Workouts whose FIT file the sync loads by itself: from the last FIT_AUTO_DAYS days, with a
 * sport type, no FIT data and never tried automatically; newest first, at most `room`.
 */
export function fitAutoQueue(workouts: Workout[], today: Date, room: number): Workout[] {
  if (room <= 0) return [];
  const from = isoDate(daysAgo(FIT_AUTO_DAYS - 1, today));
  return workouts
    .filter((w) => w.sportType !== null && !w.fit && !w.fitAutoAt && w.date >= from)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.startTs ?? 0) - (a.startTs ?? 0))
    .slice(0, room);
}

/**
 * One full sync. First sync backfills 90 days; later syncs re-read the last
 * 7 days to catch late updates. Throws on network/sign-in failure (after
 * saving the error); any other failed call (a COROS tool error, or an error
 * thrown for one call, e.g. an unknown tool) becomes a warning and the sync goes on.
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

  // Tools the server offers (null = unknown: then the current names are tried).
  let offered: Set<string> | null = null;
  // Tools that answered "unknown tool" during this sync: not called again.
  const gone = new Set<string>();
  const warnedMissing = new Set<string>();
  /** The first of these names the server offers (current name first, then older ones); null = none. */
  const use = (...names: string[]): string | null => {
    const name = names.find((n) => !gone.has(n) && (offered === null || offered.has(n))) ?? null;
    if (name === null && !warnedMissing.has(names[0])) {
      warnedMissing.add(names[0]);
      warnings.push({ tool: names[0], reason: NOT_OFFERED, raw: names.length > 1 ? `Also tried: ${names.slice(1).join(', ')}` : '' });
    }
    return name;
  };

  /** Call a tool (one at a time, with a pause) and keep the raw response. */
  const fetchRaw = async (tool: string, args: Record<string, unknown>) => {
    assertAllowedTool(tool);
    if (calls++ > 0 && pauseMs > 0) await sleep(pauseMs);
    let r: ToolText;
    let thrown = false;
    try {
      r = await call(tool, args);
    } catch (err) {
      if (stopsSync(err)) throw err;
      r = { text: messageOf(err), isError: true };
      thrown = true;
      if (/unknown tool/i.test(r.text)) gone.add(tool);
    }
    const text = textToStore(tool, r.text);
    const rawId = (await db.corosRaw.add({ tool, args, fetchedAt: isoWithOffset(), rawText: text, isError: r.isError })) as number;
    return { text, isError: r.isError, rawId, thrown };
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
  const fetchDays = async (tool: string | null, extra: Record<string, unknown> = {}) => {
    if (tool === null) return;
    const sizes = [...new Set(backfill ? [days, 30, RECENT_DAYS] : [RECENT_DAYS])];
    let last: Awaited<ReturnType<typeof fetchRaw>> | null = null;
    for (const d of sizes) {
      const args = { ...extra, days: d };
      last = await fetchRaw(tool, args);
      if (!last.isError) {
        const out = await applyResponse(db, tool, args, last.text, last.rawId, today);
        warnings.push(...out.warnings);
        return;
      }
      if (last.thrown) break; // the call itself failed: smaller windows won't help
    }
    toolError(tool, last!.text);
  };

  try {
    if (opts.listTools) {
      progress('COROS tools');
      try {
        const tools = await opts.listTools();
        offered = new Set(tools.map((t) => t.name));
        await setSetting(db, KEYS.tools, { at: isoWithOffset(), tools } satisfies CorosToolList);
      } catch (err) {
        if (stopsSync(err)) throw err;
        warnings.push({ tool: 'tools/list', reason: TOOL_ERROR, raw: messageOf(err) });
      }
    }

    const chunks = dateChunks(days, 7, today);
    const sleepTool = use('querySleepOverview');
    for (const [i, range] of chunks.entries()) {
      if (!sleepTool || gone.has(sleepTool)) break;
      progress(`Sleep ${i + 1}/${chunks.length}`);
      await fetchAndApply(sleepTool, range);
    }
    const hrvTool = use('querySleepHrv');
    for (const [i, range] of chunks.entries()) {
      if (!hrvTool || gone.has(hrvTool)) break;
      progress(`HRV ${i + 1}/${chunks.length}`); // max 7 days per call
      await fetchAndApply(hrvTool, range);
    }
    progress('Resting heart rate');
    await fetchDays(use('queryRestingHeartRate'));
    progress('Stress');
    await fetchDays(use('queryStressLevel'));
    progress('Daily summary');
    await fetchDays(use('queryDailyHealthData'));
    // Health checks (HR, HRV, stress, breathing, SpO2): kept raw until its format has been seen.
    progress('Health checks');
    const checkTool = use('queryHealthCheckTimeSeries');
    if (checkTool) {
      const r = await fetchRaw(checkTool, { days: RECENT_DAYS }); // max 7 days
      if (r.isError) toolError(checkTool, r.text);
    }

    // Account profile (queryUserInfo): kept raw only. The docs list height, weight, birthday and
    // gender; it's kept so the real reply can be checked for heart-rate zones.
    progress('Profile');
    const userTool = use('queryUserInfo');
    if (userTool) {
      const r = await fetchRaw(userTool, {});
      if (r.isError) toolError(userTool, r.text);
    }

    progress('Recovery');
    const recTool = use('queryEvoLab', 'queryRecoveryStatus');
    const rec = recTool ? await fetchRaw(recTool, recTool === 'queryEvoLab' ? { section: 'recovery' } : {}) : null;
    if (!rec || !recTool) {
      // not offered (already a warning)
    } else if (rec.isError) toolError(recTool, rec.text);
    else {
      await db.recoverySnapshots.add({
        syncedAt: isoWithOffset(),
        fields: parseKeyValueText(rec.text),
        rawText: rec.text,
        rawId: rec.rawId,
        source: 'COROS',
      });
    }

    // Training load: queryEvoLab is parsed per date (applyResponse); the older tool is kept raw only.
    progress('Training load');
    const loadTool = use('queryEvoLab', 'queryTrainingLoadAssessment');
    if (loadTool === 'queryEvoLab') await fetchDays(loadTool, { section: 'trainingLoad' });
    else if (loadTool) {
      const r = await fetchRaw(loadTool, {});
      if (r.isError) toolError(loadTool, r.text);
    }

    // Workouts: one record per labelId, updated on every sync.
    const needDetail: Workout[] = [];
    const needLaps: Workout[] = [];
    const needSummary: Workout[] = [];
    const sportTool = use('querySportRecords');
    for (const [i, range] of chunks.entries()) {
      if (!sportTool || gone.has(sportTool)) break;
      progress(`Workouts ${i + 1}/${chunks.length}`);
      for (const w of await fetchAndApply(sportTool, range)) {
        if (w.detailFields === null) needDetail.push(w);
      }
    }
    // Summary and lap data for every workout still missing them (stored ones too, so older
    // walks and runs fill in), newest first, at most LAPS_PER_SYNC of each per sync.
    for (const w of (await db.workouts.toArray()).sort((a, b) => (b.startTs ?? 0) - (a.startTs ?? 0) || b.date.localeCompare(a.date))) {
      if (w.sportType === null) continue;
      if (w.lapRaw === null && needLaps.length < LAPS_PER_SYNC) needLaps.push(w);
      if (w.summaryRawId == null && needSummary.length < LAPS_PER_SYNC) needSummary.push(w);
    }
    const detailTool = needDetail.length ? use('queryActivityDetail', 'getActivityDetail') : null;
    for (const [i, w] of needDetail.entries()) {
      if (!detailTool || gone.has(detailTool)) break;
      progress(`Workout details ${i + 1}/${needDetail.length}`);
      if (w.sportType === null) {
        warnings.push({ tool: detailTool, date: w.date, reason: 'Workout has no SportType; detail skipped', raw: w.labelId });
        continue;
      }
      await fetchAndApply(detailTool, { labelId: w.labelId, sportType: w.sportType });
    }
    const summaryTool = needSummary.length ? use('queryActivitySummary') : null;
    for (const [i, w] of needSummary.entries()) {
      if (!summaryTool || gone.has(summaryTool)) break;
      progress(`Workout summaries ${i + 1}/${needSummary.length}`);
      await fetchAndApply(summaryTool, { labelId: w.labelId, sportType: w.sportType });
    }
    // Lap data for THIS workout (its own labelId and sportType).
    const lapTool = needLaps.length ? use('queryActivityLapData') : null;
    for (const [i, w] of needLaps.entries()) {
      if (!lapTool || gone.has(lapTool)) break;
      progress(`Workout laps ${i + 1}/${needLaps.length}`);
      await fetchAndApply(lapTool, { labelId: w.labelId, sportType: w.sportType });
    }

    // FIT files for new workouts (D63): all sports, newest first, at most FIT_AUTO_PER_DAY a day.
    if (opts.loadFit && use('queryActivityFitFileDownloadUrls', 'downloadActivityFitFiles')) {
      const day = isoDate(today);
      const used = await getSetting<{ date: string; count: number }>(db, FIT_DAY_KEY);
      let count = used?.date === day ? used.count : 0;
      const queue = fitAutoQueue(await db.workouts.toArray(), today, FIT_AUTO_PER_DAY - count);
      for (const [i, w] of queue.entries()) {
        progress(`FIT files ${i + 1}/${queue.length}`);
        if (calls++ > 0 && pauseMs > 0) await sleep(pauseMs);
        await db.workouts.update(w.labelId, { fitAutoAt: isoWithOffset() });
        await setSetting(db, FIT_DAY_KEY, { date: day, count: ++count });
        const r = await opts.loadFit({ ...w, fitAutoAt: isoWithOffset() });
        if (!r.fit) warnings.push({ tool: 'FIT file', date: w.date, reason: FIT_NOT_LOADED, raw: `${w.sportName} ${w.date}\n${r.log.join('\n')}` });
      }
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
