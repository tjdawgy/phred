import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB } from '../db';
import { ALLOWED_COROS_TOOLS } from '../coros/allowlist';
import { FIT_AUTO_PER_DAY, FIT_DAY_KEY, FIT_NOT_LOADED, LAPS_PER_SYNC, NOT_OFFERED, fitAutoQueue, PARSER_VERSION, TOOL_ERROR, dateChunks, getSyncState, isNetworkError, reparseIfParsersChanged, reparseStored, runSync, shouldAutoSync, stopsSync, type ToolCaller } from '../coros/sync';
import { KEYS, getSetting, setSetting } from '../coros/tokens';
import { HRV_TWO_SECTIONS } from './fixtures';

const TODAY = new Date(2026, 11, 15, 9, 0); // Dec 15 2026, local

const SPORT = (strengthCalories = 202) =>
  [
    'Sport Records (2 records)',
    '1. Walk — 2026-12-15',
    '   Duration: 43:33 | Distance: 2.85 km',
    '   LabelId: 900000000000000001 | SportType: 900',
    '2. Strength — 2026-12-14',
    '   Time Window: startTimestamp=1797290027 | endTimestamp=1797292992',
    `   Duration: 49:26 | Sets: 14\n | Avg HR: 123 bpm | Calories: ${strengthCalories} kcal`,
    '   LabelId: 482457443641622531 | SportType: 402',
  ].join('\n');

/** What the real server throws for a tool it doesn't have (seen Dec 17 2026). */
const UNKNOWN_TOOL = 'MCP error -32602: Unknown tool: invalid_tool_name';

type FakeTool = (args: Record<string, unknown>) => { text: string; isError?: boolean };

/** A fake COROS that records every call. An override of null removes a tool (calling it throws "Unknown tool"). */
function fakeCoros(overrides: Partial<Record<string, FakeTool | null>> = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  let sportText = SPORT();
  const responses: Record<string, FakeTool | null> = {
    querySleepOverview: (a) =>
      a.endDate === '20261215'
        ? { text: '2026-12-15\nSleep Score: 75\nMain Sleep (asleep): 7h 41min' }
        : { text: 'Sleep Overview\n(no data)' },
    querySleepHrv: (a) =>
      a.endDate === '20261215' ? { text: '2026-12-15:\n  HRV Avg: 27 ms — Below normal\n  Baseline: 38 ms' } : { text: '' },
    queryRestingHeartRate: () => ({ text: '2026-12-15: 69 bpm\n2026-12-14: No data' }),
    queryStressLevel: () => ({ text: '2026-12-15: 28 (Low)' }),
    queryDailyHealthData: () => ({ text: 'Daily Health Data — Last 7 days\n\n--- 20261215 ---\nSteps: 8,412 | Calories: 2,210 kcal | Exercise: 58 min\nStress: Avg 28' }),
    queryHealthCheckTimeSeries: () => ({ text: 'Health checks — Last 7 days' }),
    queryEvoLab: (a) => (a.section === 'recovery' ? { text: 'Recovery Status\nRecovery: 85%' } : { text: `Training Load — Last ${a.days} days` }),
    querySportRecords: (a) => (a.endDate === '20261215' ? { text: sportText } : { text: '(0 records)' }),
    queryActivitySummary: (a) => ({ text: `Activity Summary\nLabelId: ${a.labelId}` }),
    queryActivityDetail: (a) => ({ text: `Sport(${a.sportType}) Activity Details\nTraining Load: 45` }),
    queryActivityLapData: (a) => ({ text: JSON.stringify({ lapGroups: [], labelId: a.labelId }) }),
    ...overrides,
  };
  const call: ToolCaller = async (tool, args) => {
    calls.push({ tool, args });
    const fn = responses[tool];
    if (!fn) throw new Error(UNKNOWN_TOOL);
    const r = fn(args);
    return { text: r.text, isError: r.isError ?? false };
  };
  return { call, calls, setSport: (t: string) => (sportText = t) };
}

let db: HealthDB;
let n = 0;
beforeEach(async () => {
  db = new HealthDB(`sync-${n++}`);
  await db.open();
});

const count = (calls: { tool: string }[], tool: string) => calls.filter((c) => c.tool === tool).length;

describe('runSync', () => {
  it('first sync backfills 90 days in 7-day chunks and stores everything', async () => {
    const coros = fakeCoros();
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });

    expect(count(coros.calls, 'querySleepHrv')).toBe(13); // 90 days / 7
    expect(count(coros.calls, 'querySleepOverview')).toBe(13);
    expect(coros.calls.find((c) => c.tool === 'queryRestingHeartRate')!.args).toEqual({ days: 90 });
    for (const c of coros.calls.filter((c) => c.tool === 'querySleepHrv')) {
      const days = (Date.parse(String(c.args.endDate).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')) -
        Date.parse(String(c.args.startDate).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'))) / 864e5 + 1;
      expect(days).toBeLessThanOrEqual(7);
    }

    expect(await db.sleepNights.get('2026-12-15')).toMatchObject({ sleepScore: 75, asleepMin: 461, source: 'COROS' });
    expect(await db.dailyMetrics.get('2026-12-15')).toMatchObject({
      rhr: 69,
      hrvAvg: 27,
      hrvStatus: 'Below',
      hrvBaseline: 38,
      stress: 28,
      steps: 8412,
      calories: 2210,
      source: 'COROS',
    });
    expect((await db.dailyMetrics.get('2026-12-14'))?.rhr).toBeNull();
    expect(await db.recoverySnapshots.count()).toBe(1);
    expect(await db.workouts.count()).toBe(2);
    expect(await db.corosRaw.count()).toBe(coros.calls.length);
    expect(state.backfillDone).toBe(true);
    expect(state.lastSyncAt).not.toBeNull();
  });

  it('fetches detail and laps once per new workout, each with ITS OWN ids; only strength laps become sets', async () => {
    const coros = fakeCoros();
    await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });

    expect(coros.calls.filter((c) => c.tool === 'queryActivityDetail').map((c) => c.args)).toEqual([
      { labelId: '900000000000000001', sportType: 900 },
      { labelId: '482457443641622531', sportType: 402 },
    ]);
    // Newest first (the walk has no timestamp, so it sorts by date after the timed strength workout).
    expect(coros.calls.filter((c) => c.tool === 'queryActivityLapData').map((c) => c.args)).toEqual([
      { labelId: '482457443641622531', sportType: 402 },
      { labelId: '900000000000000001', sportType: 900 },
    ]);
    const strength = await db.workouts.get('482457443641622531');
    expect(strength).toMatchObject({ isStrength: true, sets: 14, detailFields: { 'Training Load': '45' } });
    expect(strength?.lapRaw).toContain('482457443641622531');
    const walk = await db.workouts.get('900000000000000001');
    expect(walk?.lapRaw).toContain('900000000000000001'); // kept raw
    expect(walk?.strength ?? null).toBeNull(); // not parsed as sets

    // Already fetched → not fetched again.
    const again = fakeCoros();
    await runSync(db, again.call, { now: TODAY, pauseMs: 0 });
    expect(again.calls.filter((c) => c.tool === 'queryActivityLapData')).toEqual([]);
  });

  it('fills lap data for stored workouts outside the sync window, newest first, at most LAPS_PER_SYNC per sync', async () => {
    for (let i = 0; i < LAPS_PER_SYNC + 5; i++)
      await db.workouts.put({ labelId: `7000${String(i).padStart(4, '0')}`, date: '2026-10-01', sportName: 'Walk', sportType: 900, location: null, startTs: 1790000000 + i * 1000, endTs: null, start: null, end: null, durationSec: 600, distanceKm: 1, sets: null, avgHr: null, calories: null, listFields: {}, isStrength: false, detailFields: {}, detailRawId: 1, lapRaw: null, lapRawId: null, source: 'COROS', updatedAt: 'x' });
    const coros = fakeCoros();
    await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    const laps = coros.calls.filter((c) => c.tool === 'queryActivityLapData').map((c) => String(c.args.labelId));
    expect(laps).toHaveLength(LAPS_PER_SYNC);
    expect(laps.slice(0, 2)).toEqual(['482457443641622531', '70000024']); // timed, newest first
    const second = fakeCoros();
    await runSync(db, second.call, { now: TODAY, pauseMs: 0 });
    expect(second.calls.filter((c) => c.tool === 'queryActivityLapData')).toHaveLength(LAPS_PER_SYNC + 5 + 2 - LAPS_PER_SYNC);
  });

  it('later syncs read only the last 7 days, update workouts, and never duplicate', async () => {
    const coros = fakeCoros();
    await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    coros.calls.length = 0;
    coros.setSport(SPORT(210)); // COROS updated the calories

    await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(count(coros.calls, 'querySleepHrv')).toBe(1);
    expect(coros.calls.find((c) => c.tool === 'querySleepHrv')!.args).toEqual({ startDate: '20261209', endDate: '20261215' });
    expect(coros.calls.find((c) => c.tool === 'queryRestingHeartRate')!.args).toEqual({ days: 7 });
    expect(count(coros.calls, 'queryActivityDetail')).toBe(0);
    expect(count(coros.calls, 'queryActivitySummary')).toBe(0);
    expect(count(coros.calls, 'queryActivityLapData')).toBe(0);
    expect(await db.workouts.count()).toBe(2);
    expect(await db.sleepNights.count()).toBe(1);
    const w = await db.workouts.get('482457443641622531');
    expect(w?.calories).toBe(210);
    expect(w?.detailFields).toEqual({ 'Training Load': '45' }); // kept
  });

  it('falls back to a smaller window when a days-only tool refuses 90', async () => {
    const coros = fakeCoros({
      queryRestingHeartRate: (a) => (a.days === 90 ? { text: 'days must be <= 30', isError: true } : { text: '2026-12-15: 69 bpm' }),
    });
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(coros.calls.filter((c) => c.tool === 'queryRestingHeartRate').map((c) => c.args)).toEqual([{ days: 90 }, { days: 30 }]);
    expect(state.warnings.filter((w) => w.tool === 'queryRestingHeartRate')).toEqual([]);
  });

  it('keeps going after a tool error and reports it as a warning', async () => {
    const coros = fakeCoros({ queryEvoLab: () => ({ text: 'temporarily unavailable', isError: true }) });
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(state.warnings).toContainEqual({ tool: 'queryEvoLab', reason: 'COROS returned an error', raw: 'temporarily unavailable' });
    expect(await db.workouts.count()).toBe(2);
  });

  it('saves the error and stays in backfill mode when the connection fails', async () => {
    const call: ToolCaller = async () => {
      throw new TypeError('Load failed');
    };
    await expect(runSync(db, call, { now: TODAY, pauseMs: 0 })).rejects.toThrow('Load failed');
    const s = await getSyncState(db);
    expect(s.lastError).toBe('Load failed');
    expect(s.backfillDone).toBe(false);
    expect(s.lastSyncAt).toBeNull();
  });

  it('never calls a tool outside the allowlist', async () => {
    const coros = fakeCoros();
    await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    const used = new Set(coros.calls.map((c) => c.tool));
    for (const t of used) expect(ALLOWED_COROS_TOOLS.has(t)).toBe(true);
  });

  it('one tool answering "Unknown tool" never stops the sync: it becomes a warning and everything else is saved', async () => {
    const coros = fakeCoros({ queryRestingHeartRate: null, queryActivityDetail: null });
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });

    expect(state.lastError).toBeNull();
    expect(state.lastSyncAt).not.toBeNull();
    expect(state.warnings).toContainEqual({ tool: 'queryRestingHeartRate', reason: TOOL_ERROR, raw: UNKNOWN_TOOL });
    expect(count(coros.calls, 'queryRestingHeartRate')).toBe(1); // no smaller-window retries
    expect(count(coros.calls, 'queryActivityDetail')).toBe(1); // not tried again for the second workout
    // Everything after it still ran.
    expect(await db.dailyMetrics.get('2026-12-15')).toMatchObject({ steps: 8412, stress: 28, hrvAvg: 27 });
    expect(await db.recoverySnapshots.count()).toBe(1);
    expect(await db.workouts.count()).toBe(2);
    expect(count(coros.calls, 'queryActivitySummary')).toBe(2);
    expect(count(coros.calls, 'queryActivityLapData')).toBe(2);
    expect((await db.corosRaw.where('tool').equals('queryRestingHeartRate').first())?.isError).toBe(true);
  });

  it('still stops on a sign-in failure (every call would fail the same way)', async () => {
    const call: ToolCaller = async () => {
      throw new Error('Token refresh failed: invalid_grant');
    };
    await expect(runSync(db, call, { now: TODAY, pauseMs: 0 })).rejects.toThrow('Token refresh failed');
    expect((await getSyncState(db)).lastError).toBe('Token refresh failed: invalid_grant');
    expect(stopsSync(new Error(UNKNOWN_TOOL))).toBe(false);
    expect(stopsSync(new Error('Error POSTing to endpoint (HTTP 401): ')) ).toBe(true);
    expect(stopsSync(new TypeError('Load failed'))).toBe(true);
  });

  it('calls only what tools/list offers, and saves the list', async () => {
    const coros = fakeCoros({ queryRestingHeartRate: null, queryStressLevel: null });
    const offered = ['querySleepOverview', 'querySleepHrv', 'queryDailyHealthData', 'queryHealthCheckTimeSeries', 'querySportRecords', 'queryActivitySummary', 'queryActivityDetail', 'queryActivityLapData', 'queryEvoLab', 'saveWeight'];
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0, listTools: async () => offered.map((name) => ({ name, readOnly: name === 'saveWeight' ? false : true })) });

    expect(count(coros.calls, 'queryRestingHeartRate')).toBe(0);
    expect(count(coros.calls, 'queryStressLevel')).toBe(0);
    expect(state.warnings.filter((w) => w.reason === NOT_OFFERED).map((w) => w.tool)).toEqual(['queryRestingHeartRate', 'queryStressLevel', 'queryUserInfo']);
    expect(coros.calls.filter((c) => c.tool === 'queryEvoLab').map((c) => c.args)).toEqual([{ section: 'recovery' }, { section: 'trainingLoad', days: 90 }]);
    expect(count(coros.calls, 'saveWeight')).toBe(0);
    expect(await getSetting(db, KEYS.tools)).toMatchObject({ tools: expect.arrayContaining([{ name: 'queryEvoLab', readOnly: true }]) });
    expect(state.lastError).toBeNull();
  });

  it('uses the older names while the server still offers only those', async () => {
    const coros = fakeCoros({
      queryActivityDetail: null,
      queryActivitySummary: null,
      queryEvoLab: null,
      getActivityDetail: (a) => ({ text: `Sport(${a.sportType}) Activity Details\nTraining Load: 45` }),
      queryRecoveryStatus: () => ({ text: 'Recovery Status\nRecovery: 85%' }),
    });
    const old = ['querySleepOverview', 'querySleepHrv', 'queryRestingHeartRate', 'queryStressLevel', 'queryDailyHealthData', 'queryRecoveryStatus', 'querySportRecords', 'getActivityDetail', 'queryActivityLapData'];
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0, listTools: async () => old.map((name) => ({ name, readOnly: null })) });
    expect(count(coros.calls, 'getActivityDetail')).toBe(2);
    expect(count(coros.calls, 'queryRecoveryStatus')).toBe(1);
    expect(count(coros.calls, 'queryEvoLab')).toBe(0);
    expect((await db.workouts.get('482457443641622531'))?.detailFields).toEqual({ 'Training Load': '45' });
    expect(state.warnings.filter((w) => w.reason === NOT_OFFERED).map((w) => w.tool)).toEqual(['queryHealthCheckTimeSeries', 'queryUserInfo', 'queryEvoLab', 'queryActivitySummary']);
  });

  it('a failing tools/list is only a warning (the current names are tried)', async () => {
    const coros = fakeCoros();
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0, listTools: async () => { throw new Error('MCP error -32601: Method not found'); } });
    expect(state.warnings).toContainEqual({ tool: 'tools/list', reason: TOOL_ERROR, raw: 'MCP error -32601: Method not found' });
    expect(count(coros.calls, 'queryActivityDetail')).toBe(2);
    expect(state.lastError).toBeNull();
  });
});

describe('sync helpers', () => {
  it('splits a window into chunks, oldest first', () => {
    expect(dateChunks(10, 7, TODAY)).toEqual([
      { startDate: '20261206', endDate: '20261208' },
      { startDate: '20261209', endDate: '20261215' },
    ]);
    expect(dateChunks(7, 7, TODAY)).toEqual([{ startDate: '20261209', endDate: '20261215' }]);
  });

  it('auto-syncs only online and after an hour', () => {
    const base = { lastAttemptAt: null, lastError: null, backfillDone: true, warnings: [] };
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(shouldAutoSync({ ...base, lastSyncAt: null }, now, true)).toBe(true);
    expect(shouldAutoSync({ ...base, lastSyncAt: '2026-12-15T09:30:00Z' }, now, true)).toBe(false);
    expect(shouldAutoSync({ ...base, lastSyncAt: '2026-12-15T08:59:00Z' }, now, true)).toBe(true);
    expect(shouldAutoSync({ ...base, lastSyncAt: null }, now, false)).toBe(false);
  });

  it('recognizes offline errors', () => {
    expect(isNetworkError(new TypeError('Load failed'))).toBe(true);
    expect(isNetworkError(new Error('Token refresh failed: HTTP 400'))).toBe(false);
  });
});

describe('real-format handling in the sync', () => {
  it('sleep "not available yet": leaves the last 2 days unset, marks older days as no data, keeps real data', async () => {
    await db.sleepNights.put({ date: '2026-12-01', sleepScore: 80, asleepMin: 400 } as never);
    const NA = 'Sleep detail for this day is not available yet.';
    const coros = fakeCoros({
      querySleepOverview: (a) =>
        a.endDate === '20261215'
          ? { text: `2026-12-15\n${NA}\n\n2026-12-14\n${NA}\n\n2026-12-13\n${NA}` }
          : a.endDate === '20261201'
            ? { text: `2026-12-01\n${NA}` }
            : { text: '' },
    });
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(state.warnings.filter((w) => w.tool === 'querySleepOverview')).toEqual([]);
    expect(await db.sleepNights.get('2026-12-15')).toBeUndefined();
    expect(await db.sleepNights.get('2026-12-14')).toBeUndefined();
    expect(await db.sleepNights.get('2026-12-13')).toMatchObject({ noData: true, sleepScore: null });
    expect(await db.sleepNights.get('2026-12-01')).toMatchObject({ sleepScore: 80 }); // not overwritten
  });

  it('HRV with a time series: no warnings, and the series is not stored', async () => {
    const coros = fakeCoros({
      querySleepHrv: (a) => (a.endDate === '20261215' ? { text: JSON.stringify(HRV_TWO_SECTIONS) } : { text: '' }),
    });
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(state.warnings.filter((w) => w.tool === 'querySleepHrv')).toEqual([]);
    expect(await db.dailyMetrics.get('2026-12-15')).toMatchObject({ hrvAvg: 27, hrvStatus: 'Below' });
    const raws = await db.corosRaw.where('tool').equals('querySleepHrv').toArray();
    expect(raws.some((r) => /timestamp=/.test(r.rawText))).toBe(false);
  });

  it('stores sleep times with the offset for that date', async () => {
    const coros = fakeCoros({
      querySleepOverview: (a) =>
        a.endDate === '20261215' ? { text: '2026-12-15\nSleep Score: 75\nMain Sleep Window: 2026-12-14 23:25 - 2026-12-15 07:27' } : { text: '' },
    });
    await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(await db.sleepNights.get('2026-12-15')).toMatchObject({
      sleepStartLocal: '2026-12-14T23:25',
      sleepStart: '2026-12-14T23:25:00-07:00',
      sleepEnd: '2026-12-15T07:27:00-07:00',
    });
  });
});

describe('reparseStored', () => {
  it('re-reads stored responses, clears fixed warnings, strips the time series, adds no duplicates', async () => {
    // Responses stored by the old parsers, plus the warnings they produced.
    const at = '2026-12-15T09:00:00-07:00';
    const raw = (tool: string, args: Record<string, unknown>, rawText: string) =>
      db.corosRaw.add({ tool, args, fetchedAt: '2026-12-15T09:00:05-07:00', rawText, isError: false });
    await raw('querySleepHrv', { startDate: '20261209', endDate: '20261215' }, JSON.stringify(HRV_TWO_SECTIONS));
    await raw('querySleepOverview', { startDate: '20261009', endDate: '20261017' }, '2026-10-17\nSleep detail for this day is not available yet.');
    await raw('queryRecoveryStatus', {}, 'Recovery: 85%');
    await db.recoverySnapshots.add({ syncedAt: at, fields: {}, rawText: 'Recovery: 85%', rawId: 3, source: 'COROS' });
    await setSetting(db, KEYS.sync, {
      lastSyncAt: at,
      lastAttemptAt: at,
      lastError: null,
      backfillDone: true,
      warnings: [
        ...Array.from({ length: 6 }, () => ({ tool: 'querySleepHrv', reason: "Couldn't read this HRV entry", raw: 'x' })),
        { tool: 'queryRecoveryStatus', reason: 'COROS returned an error', raw: 'busy' },
      ],
    });

    expect(await reparseIfParsersChanged(db)).toBe(true);
    const s = await getSyncState(db);
    expect(s.warnings).toEqual([{ tool: 'queryRecoveryStatus', reason: 'COROS returned an error', raw: 'busy' }]);
    expect(await db.dailyMetrics.get('2026-12-15')).toMatchObject({ hrvAvg: 27, hrvStatus: 'Below' });
    expect(await db.sleepNights.get('2026-10-17')).toMatchObject({ noData: true });
    expect((await db.corosRaw.get(1))?.rawText).not.toMatch(/timestamp=/);
    expect(await db.recoverySnapshots.count()).toBe(1);
    expect(await getSetting(db, KEYS.parserVersion)).toBe(PARSER_VERSION);

    expect(await reparseIfParsersChanged(db)).toBe(false); // only once
  });

  it('keeps the newest answer when the same date was stored twice', async () => {
    const add = (fetchedAt: string, rawText: string) =>
      db.corosRaw.add({ tool: 'queryRestingHeartRate', args: { days: 7 }, fetchedAt, rawText, isError: false });
    await add('2026-12-14T09:00:00-07:00', '2026-12-14: 70 bpm');
    await add('2026-12-15T09:00:00-07:00', '2026-12-14: 72 bpm');
    await reparseStored(db);
    expect((await db.dailyMetrics.get('2026-12-14'))?.rhr).toBe(72);
  });
});


describe('final real formats in the sync', () => {
  it('stores daily health fields and parsed strength sets, and re-parses old data on launch', async () => {
    const { DAILY_HEALTH, STRENGTH_LAPS } = await import('./fixtures');
    const coros = fakeCoros({
      queryDailyHealthData: () => ({ text: JSON.stringify(DAILY_HEALTH) }),
      queryActivityLapData: () => ({ text: JSON.stringify(JSON.stringify(STRENGTH_LAPS)) }),
    });
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(state.warnings.filter((w) => w.tool === 'queryDailyHealthData' || w.tool === 'queryActivityLapData')).toEqual([]);
    expect(await db.dailyMetrics.get('2026-12-14')).toMatchObject({ steps: 14591, exerciseMin: 147, stressAvg: 47, sleepHrAvg: 72 });
    expect((await db.workouts.get('482457443641622531'))?.strength).toMatchObject({ totalSets: 14, totalReps: 42 });

    // A phone parsed with the old parsers: version 2, strength not parsed yet.
    await db.workouts.update('482457443641622531', { strength: null });
    await setSetting(db, KEYS.parserVersion, 2);
    expect(await reparseIfParsersChanged(db)).toBe(true);
    expect((await db.workouts.get('482457443641622531'))?.strength?.sets).toHaveLength(14);
  });
});

describe('automatic FIT loading (D63)', () => {
  const offeredAll = (extra: string[] = []) => async () =>
    ['querySleepOverview', 'querySleepHrv', 'queryDailyHealthData', 'querySportRecords', 'queryActivitySummary', 'queryActivityDetail', 'queryActivityLapData', 'queryEvoLab', ...extra].map((name) => ({ name, readOnly: true }));
  const FIT_TOOLS = ['queryActivityFitFileDownloadUrls', 'downloadActivityFitFiles'];

  function fitSpy(ok = true) {
    const loaded: string[] = [];
    const loadFit = async (w: { labelId: string }) => {
      loaded.push(w.labelId);
      if (ok) await db.workouts.update(w.labelId, { fit: { sampleCount: 1 } as never });
      return { fit: ok ? {} : null, log: ok ? ['Done'] : ['The download failed: HTTP 403.'] };
    };
    return { loaded, loadFit };
  }

  it('loads new workouts newest first, once each, and counts them for the day', async () => {
    const spy = fitSpy();
    await runSync(db, fakeCoros().call, { now: TODAY, pauseMs: 0, listTools: offeredAll(FIT_TOOLS), loadFit: spy.loadFit });
    expect(spy.loaded).toEqual(['900000000000000001', '482457443641622531']); // walk (Dec 15), then strength (Dec 14)
    expect((await db.workouts.get('900000000000000001'))?.fitAutoAt).toBeTruthy();
    expect(await getSetting(db, FIT_DAY_KEY)).toEqual({ date: '2026-12-15', count: 2 });

    await runSync(db, fakeCoros().call, { now: TODAY, pauseMs: 0, listTools: offeredAll(FIT_TOOLS), loadFit: spy.loadFit });
    expect(spy.loaded).toHaveLength(2); // already loaded: not again
  });

  it('a failed load is a warning and is not retried automatically', async () => {
    const spy = fitSpy(false);
    const state = await runSync(db, fakeCoros().call, { now: TODAY, pauseMs: 0, listTools: offeredAll(FIT_TOOLS), loadFit: spy.loadFit });
    expect(state.warnings.filter((w) => w.reason === FIT_NOT_LOADED)).toHaveLength(2);
    expect(state.lastError).toBeNull();
    await runSync(db, fakeCoros().call, { now: TODAY, pauseMs: 0, listTools: offeredAll(FIT_TOOLS), loadFit: spy.loadFit });
    expect(spy.loaded).toHaveLength(2);
  });

  it('stops at the daily cap; the next day starts again', async () => {
    await setSetting(db, FIT_DAY_KEY, { date: '2026-12-15', count: FIT_AUTO_PER_DAY - 1 });
    const spy = fitSpy();
    await runSync(db, fakeCoros().call, { now: TODAY, pauseMs: 0, listTools: offeredAll(FIT_TOOLS), loadFit: spy.loadFit });
    expect(spy.loaded).toEqual(['900000000000000001']);
    expect(await getSetting(db, FIT_DAY_KEY)).toEqual({ date: '2026-12-15', count: FIT_AUTO_PER_DAY });
    const tomorrow = new Date(2026, 11, 16, 9, 0);
    await runSync(db, fakeCoros().call, { now: tomorrow, pauseMs: 0, listTools: offeredAll(FIT_TOOLS), loadFit: spy.loadFit });
    expect(spy.loaded).toEqual(['900000000000000001', '482457443641622531']);
    expect(await getSetting(db, FIT_DAY_KEY)).toEqual({ date: '2026-12-16', count: 1 });
  });

  it('skips when COROS offers no FIT tool', async () => {
    const spy = fitSpy();
    await runSync(db, fakeCoros().call, { now: TODAY, pauseMs: 0, listTools: offeredAll(), loadFit: spy.loadFit });
    expect(spy.loaded).toEqual([]);
  });

  it('only workouts from the last 7 days, with a sport type, not loaded or tried', () => {
    const w = (labelId: string, date: string, more: object = {}) => ({ labelId, date, sportType: 900, startTs: Date.parse(date) / 1000, ...more }) as never;
    const q = fitAutoQueue(
      [
        w('old', '2026-12-08'),
        w('edge', '2026-12-09'),
        w('new', '2026-12-15'),
        w('loaded', '2026-12-14', { fit: {} }),
        w('tried', '2026-12-14', { fitAutoAt: 'x' }),
        w('nosport', '2026-12-14', { sportType: null }),
      ],
      TODAY,
      10,
    );
    expect(q.map((x: { labelId: string }) => x.labelId)).toEqual(['new', 'edge']);
    expect(fitAutoQueue([w('new', '2026-12-15')], TODAY, 0)).toEqual([]);
  });
});
