import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB } from '../db';
import { dateChunks, getSyncState, isNetworkError, runSync, shouldAutoSync, type ToolCaller } from '../coros/sync';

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

/** A fake COROS that records every call. */
function fakeCoros(overrides: Partial<Record<string, (args: Record<string, unknown>) => { text: string; isError?: boolean }>> = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  let sportText = SPORT();
  const responses: Record<string, (args: Record<string, unknown>) => { text: string; isError?: boolean }> = {
    querySleepOverview: (a) =>
      a.endDate === '20261215'
        ? { text: '2026-12-15\nSleep Score: 75\nMain Sleep (asleep): 7h 41min' }
        : { text: 'Sleep Overview\n(no data)' },
    querySleepHrv: (a) =>
      a.endDate === '20261215' ? { text: '2026-12-15:\n  HRV Avg: 27 ms — Below normal\n  Baseline: 38 ms' } : { text: '' },
    queryRestingHeartRate: () => ({ text: '2026-12-15: 69 bpm\n2026-12-14: No data' }),
    queryStressLevel: () => ({ text: '2026-12-15: 28 (Low)' }),
    queryDailyHealthData: () => ({ text: '2026-12-15\nSteps: 8,412\nCalories: 2,210 kcal' }),
    queryRecoveryStatus: () => ({ text: 'Recovery Status\nRecovery: 85%' }),
    querySportRecords: (a) => (a.endDate === '20261215' ? { text: sportText } : { text: '(0 records)' }),
    getActivityDetail: (a) => ({ text: `Sport(${a.sportType}) Activity Details\nTraining Load: 45` }),
    queryActivityLapData: (a) => ({ text: JSON.stringify({ lapGroups: [], labelId: a.labelId }) }),
    ...overrides,
  };
  const call: ToolCaller = async (tool, args) => {
    calls.push({ tool, args });
    const r = responses[tool](args);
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

  it('fetches detail once per new workout, and laps for the strength workout with ITS OWN ids', async () => {
    const coros = fakeCoros();
    await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });

    expect(coros.calls.filter((c) => c.tool === 'getActivityDetail').map((c) => c.args)).toEqual([
      { labelId: '900000000000000001', sportType: 900 },
      { labelId: '482457443641622531', sportType: 402 },
    ]);
    expect(coros.calls.filter((c) => c.tool === 'queryActivityLapData').map((c) => c.args)).toEqual([
      { labelId: '482457443641622531', sportType: 402 },
    ]);
    const strength = await db.workouts.get('482457443641622531');
    expect(strength).toMatchObject({ isStrength: true, sets: 14, detailFields: { 'Training Load': '45' } });
    expect(strength?.lapRaw).toContain('482457443641622531');
    expect((await db.workouts.get('900000000000000001'))?.lapRaw).toBeNull();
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
    expect(count(coros.calls, 'getActivityDetail')).toBe(0);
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
    const coros = fakeCoros({ queryRecoveryStatus: () => ({ text: 'temporarily unavailable', isError: true }) });
    const state = await runSync(db, coros.call, { now: TODAY, pauseMs: 0 });
    expect(state.warnings).toContainEqual({ tool: 'queryRecoveryStatus', reason: 'COROS returned an error', raw: 'temporarily unavailable' });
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
    for (const t of used) {
      expect(['querySleepOverview', 'querySleepHrv', 'queryRestingHeartRate', 'queryStressLevel', 'queryDailyHealthData', 'queryRecoveryStatus', 'querySportRecords', 'getActivityDetail', 'queryActivityLapData']).toContain(t);
    }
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
