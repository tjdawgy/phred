import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, backupToJson, createBackup, hasManualData, migrateBackup, parseBackup, previewRows, restoreRows, type BackupFile } from '../backup/backup';
import { allCsvFiles, goalsCsv, weightCsv } from '../backup/csv';
import { DB_VERSION, HealthDB, STORES, type WeightEntry } from '../db';
import { goalOn, INITIAL_GOALS, loadGoals, saveGoal } from '../goals';
import { deleteWeight, listWeights, restoreWeight, saveWeight, updateWeight } from '../weight/store';
import {
  addDays,
  dailySeries,
  goalProgress,
  needsConfirm,
  parseWeight,
  rateIsFast,
  resolveWeightGoal,
  signed1,
  TREND_ALPHA,
  trendOn,
  trendPoints,
  weeklyRate,
} from '../weight/weight';

// Tests run in America/Denver (vite.config.ts).
const w = (date: string, lb: number) => ({ date, lb });
const lines = (csv: string) => csv.replace(/^﻿/, '').trimEnd().split('\r\n');

describe('weight entry', () => {
  it('lb to one decimal; comma or dot', () => {
    expect(parseWeight('184.25')).toBe(184.3);
    expect(parseWeight('184,2')).toBe(184.2);
    expect(parseWeight(' 190 ')).toBe(190);
    for (const bad of ['', 'abc', '-3', '0', '0.01', '1.2.3']) expect(parseWeight(bad), bad).toBeNull();
  });

  it('outside 80–500 lb asks to confirm (the edges do not)', () => {
    expect(needsConfirm(79.9)).toBe(true);
    expect(needsConfirm(80)).toBe(false);
    expect(needsConfirm(500)).toBe(false);
    expect(needsConfirm(500.1)).toBe(true);
  });
});

describe('weight trend (D39)', () => {
  it('first trend = first weight', () => {
    expect(trendPoints([w('2026-12-15', 200)])).toEqual([{ date: '2026-12-15', lb: 200, trend: 200 }]);
    expect(trendPoints([])).toEqual([]);
  });

  it('daily entries: α = 0.25', () => {
    expect(TREND_ALPHA).toBe(0.25);
    const t = trendPoints([w('2026-12-15', 200), w('2026-12-16', 198), w('2026-12-17', 199)]).map((p) => p.trend);
    expect(t[1]).toBeCloseTo(199.5, 10);
    expect(t[2]).toBeCloseTo(199.375, 10);
  });

  it('order of input does not matter', () => {
    const a = trendPoints([w('2026-12-17', 199), w('2026-12-15', 200), w('2026-12-16', 198)]);
    expect(a.map((p) => p.date)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17']);
    expect(a[2].trend).toBeCloseTo(199.375, 10);
  });

  it('gaps of several days: α = 1 − 0.75^days', () => {
    const t = trendPoints([w('2026-12-01', 200), w('2026-12-04', 196)]);
    expect(t[1].trend).toBeCloseTo(200 - 4 * (1 - 0.75 ** 3), 10); // 197.6875
    expect(t[1].trend).toBeCloseTo(197.6875, 10);
    // A 3-day gap equals three daily steps at the same weight.
    const daily = trendPoints([w('2026-12-01', 200), w('2026-12-02', 196), w('2026-12-03', 196), w('2026-12-04', 196)]);
    expect(daily[3].trend).toBeCloseTo(t[1].trend, 10);
  });

  it('editing a past entry recomputes every later trend', () => {
    const before = trendPoints([w('2026-12-01', 200), w('2026-12-02', 198), w('2026-12-03', 198)]);
    const after = trendPoints([w('2026-12-01', 200), w('2026-12-02', 202), w('2026-12-03', 198)]);
    expect(after[0].trend).toBe(before[0].trend);
    expect(after[1].trend).toBeCloseTo(200.5, 10);
    expect(after[2].trend).toBeCloseTo(200.5 + 0.25 * (198 - 200.5), 10);
    expect(after[2].trend).not.toBeCloseTo(before[2].trend, 5);
  });

  it('a deleted entry: the next one uses the longer gap', () => {
    const all = [w('2026-12-01', 200), w('2026-12-02', 198), w('2026-12-03', 197)];
    const without = trendPoints(all.filter((e) => e.date !== '2026-12-02'));
    expect(without[1].trend).toBeCloseTo(200 + (1 - 0.75 ** 2) * (197 - 200), 10);
  });

  it('trend on any day: interpolated between weigh-ins, carried after the last, none before the first', () => {
    const p = trendPoints([w('2026-12-01', 200), w('2026-12-04', 196)]);
    expect(trendOn(p, '2026-11-30')).toBeNull();
    expect(trendOn(p, '2026-12-01')).toBe(200);
    expect(trendOn(p, '2026-12-02')).toBeCloseTo(200 + (p[1].trend - 200) / 3, 10);
    expect(trendOn(p, '2026-12-04')).toBe(p[1].trend);
    expect(trendOn(p, '2026-12-20')).toBe(p[1].trend);
  });

  it('weekly rate = trend today − trend 7 days ago, across gaps', () => {
    const p = trendPoints([w('2026-12-01', 200), w('2026-12-04', 197), w('2026-12-08', 196)]);
    const t2 = 200 + (1 - 0.75 ** 3) * (197 - 200);
    const t3 = t2 + (1 - 0.75 ** 4) * (196 - t2);
    expect(weeklyRate(p, '2026-12-08')).toBeCloseTo(t3 - 200, 10);
    // Today has no weigh-in (carried) and 7 days ago is between two (interpolated).
    expect(weeklyRate(p, '2026-12-10')).toBeCloseTo(t3 - (200 + ((t2 - 200) * 2) / 3), 10);
    // Less than 7 days of trend: no rate yet.
    expect(weeklyRate(p, '2026-12-07')).toBeNull();
    expect(weeklyRate([], '2026-12-07')).toBeNull();
  });

  it('amber only when losing faster than 1% of body weight a week (exactly 1% is not)', () => {
    expect(rateIsFast(-2, 200)).toBe(false); // exactly 1%
    expect(rateIsFast(-2.01, 200)).toBe(true);
    expect(rateIsFast(-1, 200)).toBe(false);
    expect(rateIsFast(5, 200)).toBe(false); // gains are never flagged
    expect(rateIsFast(null, 200)).toBe(false);
  });

  it('daily series for the sparkline: trend each day, scale weights on their days', () => {
    const p = trendPoints([w('2026-12-14', 200), w('2026-12-16', 198)]);
    const s = dailySeries(p, '2026-12-17', 5);
    expect(s.scale).toEqual([null, 200, null, 198, null]);
    expect(s.trend[0]).toBeNull();
    expect(s.trend[1]).toBe(200);
    expect(s.trend[4]).toBe(s.trend[3]);
  });

  it('rate text', () => {
    expect(signed1(-0.84)).toBe('−0.8');
    expect(signed1(0.26)).toBe('+0.3');
    expect(signed1(-0.04)).toBe('0.0');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-10', -7)).toBe('2026-03-03');
  });
});

describe('weight goal (D40)', () => {
  const goal = INITIAL_GOALS.weight;

  it('until there is a weigh-in there is no goal', () => {
    expect(resolveWeightGoal(goal, [])).toBeNull();
    expect(resolveWeightGoal(goal, [w('2026-12-10', 210)])).toBeNull(); // before the start date
  });

  it('defaults: start = first weigh-in on or after 2026-12-15, target = start × 0.95', () => {
    expect(goal.fromDate).toBe('2026-12-15');
    const g = resolveWeightGoal(goal, [w('2026-12-10', 210), w('2026-12-17', 199), w('2026-12-15', 192)])!;
    expect(g).toEqual({ startLb: 192, targetLb: 182.4, startIsDefault: true, targetIsDefault: true });
  });

  it('typed values win', () => {
    expect(resolveWeightGoal({ fromDate: '2026-12-15', startLb: 200, targetLb: null }, [])).toMatchObject({ startLb: 200, targetLb: 190 });
    expect(resolveWeightGoal({ fromDate: '2026-12-15', startLb: null, targetLb: 180 }, [w('2026-12-15', 192)])).toMatchObject({
      startLb: 192,
      targetLb: 180,
      targetIsDefault: false,
    });
  });

  it('progress: how far the trend has moved toward the target', () => {
    const g = { startLb: 192, targetLb: 182.4, startIsDefault: true, targetIsDefault: true };
    const p = goalProgress(g, 187.8)!;
    expect(p.done).toBeCloseTo(4.2, 10);
    expect(p.total).toBeCloseTo(9.6, 10);
    expect(goalProgress(g, 193)!.done).toBeCloseTo(-1, 10);
    expect(goalProgress({ ...g, startLb: 150, targetLb: 160 }, 152)!.done).toBeCloseTo(2, 10); // a gain goal
    expect(goalProgress(g, null)).toBeNull();
  });

  it('is versioned like the other goals', async () => {
    const db = new HealthDB(`wg-${Math.random()}`);
    const first = await loadGoals(db);
    expect(first.weight).toHaveLength(1);
    expect(first.weight[0]).toMatchObject({ startLb: null, targetLb: null, startDate: '2026-12-15' });
    await saveGoal(db, { kind: 'weight', fromDate: '2026-12-15', startLb: 195, targetLb: 180, source: 'manual' }, '2027-01-10');
    await saveGoal(db, { kind: 'weight', fromDate: '2026-12-15', startLb: 195, targetLb: 182, source: 'manual' }, '2027-01-10'); // same day: updates
    const goals = await loadGoals(db);
    expect(goals.weight).toHaveLength(2);
    expect(goalOn(goals, 'weight', '2027-01-09').targetLb).toBeNull();
    expect(goalOn(goals, 'weight', '2027-01-10').targetLb).toBe(182);
  });
});

describe('stored weigh-ins', () => {
  const now = new Date(2026, 11, 16, 7, 5); // Dec 16, 7:05 AM in Denver

  it('one per date: saving again replaces it (createdAt kept)', async () => {
    const db = new HealthDB(`ws-${Math.random()}`);
    const id = await saveWeight(db, '2026-12-16', 184.25, now);
    const first = (await db.weights.get(id))!;
    expect(first).toMatchObject({ date: '2026-12-16', lb: 184.3, time: '2026-12-16T07:05:00-07:00', source: 'manual' });
    const id2 = await saveWeight(db, '2026-12-16', 183.9, new Date(2026, 11, 16, 8, 0));
    expect(id2).toBe(id);
    const rows = await listWeights(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ lb: 183.9, createdAt: first.createdAt });
    // The database itself refuses a second row for a date.
    await expect(db.weights.add({ ...rows[0], id: undefined })).rejects.toThrow();
  });

  it('any date can be added; its time is that date at the current clock time', async () => {
    const db = new HealthDB(`ws2-${Math.random()}`);
    const id = await saveWeight(db, '2026-12-10', 190, now);
    expect((await db.weights.get(id))!.time).toBe('2026-12-10T07:05:00-07:00');
  });

  it('editing onto a date that has a weigh-in replaces it; delete and undo', async () => {
    const db = new HealthDB(`ws3-${Math.random()}`);
    const a = await saveWeight(db, '2026-12-14', 190, now);
    const b = await saveWeight(db, '2026-12-15', 189, now);
    await updateWeight(db, a, '2026-12-15', 188.5, now);
    expect((await listWeights(db)).map((r) => [r.date, r.lb])).toEqual([['2026-12-15', 188.5]]);
    expect(await db.weights.get(b)).toBeUndefined();

    const removed = (await deleteWeight(db, a))!;
    expect(await db.weights.count()).toBe(0);
    await restoreWeight(db, removed);
    expect(await listWeights(db)).toEqual([removed]);
  });

  it('weigh-ins count as hand-logged data for the backup reminder', async () => {
    const db = new HealthDB(`ws4-${Math.random()}`);
    expect(await hasManualData(db)).toBe(false);
    await saveWeight(db, '2026-12-16', 184, now);
    expect(await hasManualData(db)).toBe(true);
  });
});

describe('migration from version 6', () => {
  it('adds an empty weights table and the weight goal, keeping existing data', async () => {
    const name = `mig7-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 6; v++) old.version(v).stores(STORES[v]);
    await old.open();
    await old.table('waterEntries').add({ time: '2026-12-16T09:00:00-07:00', date: '2026-12-16', oz: 16, source: 'manual' });
    await old.table('targets').add({ ...INITIAL_GOALS.sleep, startDate: '2026-12-15', targetMin: 480 });
    await old.table('checkins').add({ date: '2026-12-16', kind: 'morning', answers: { rested: 4 }, tagIds: [], note: '', source: 'manual', createdAt: 'x', updatedAt: 'x' });
    old.close();

    const db = new HealthDB(name);
    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    expect(DB_VERSION).toBeGreaterThanOrEqual(7);
    expect(await db.waterEntries.count()).toBe(1);
    expect(await db.checkins.count()).toBe(1);
    expect(await db.weights.count()).toBe(0);
    const weightGoals = await db.targets.where('kind').equals('weight').toArray();
    expect(weightGoals).toHaveLength(1);
    expect(weightGoals[0]).toMatchObject({ startDate: '2026-12-15', fromDate: '2026-12-15', startLb: null, targetLb: null });
    expect(((await db.targets.where('kind').equals('sleep').first()) as { targetMin: number }).targetMin).toBe(480);
  });
});

describe('backup with weigh-ins', () => {
  it('round trip: backup → wipe → restore keeps every weigh-in', async () => {
    const db = new HealthDB(`bk7-${Math.random()}`);
    await saveWeight(db, '2026-12-15', 192, new Date(2026, 11, 15, 7));
    await saveWeight(db, '2026-12-16', 191.4, new Date(2026, 11, 16, 7));
    await loadGoals(db);
    const before = await db.weights.toArray();

    const file = parseBackup(backupToJson(await createBackup(db)));
    expect(file.tables.weights).toHaveLength(2);
    const rows = await migrateBackup(file);
    expect(previewRows(rows).find((p) => p.table === 'weights')).toMatchObject({ label: 'Weigh-ins', count: 2, from: '2026-12-15', to: '2026-12-16' });

    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    await restoreRows(db, rows, file.exportedAt);
    expect(await db.weights.toArray()).toEqual(before);
  });

  it('an old (version 6) backup without weigh-ins restores with none, and gets the weight goal', async () => {
    const v6: BackupFile = {
      format: BACKUP_FORMAT,
      schemaVersion: 6,
      appVersion: '0.1.0',
      exportedAt: '2026-12-16T16:00:00.000Z',
      tables: { waterEntries: [{ id: 1, time: '2026-12-15T09:00:00-07:00', date: '2026-12-15', oz: 16, source: 'manual' }] },
    };
    expect(() => parseBackup(JSON.stringify({ ...v6, tables: { weights: [] } }))).toThrow(/unknown table "weights"/);

    const db = new HealthDB(`old7-${Math.random()}`);
    await saveWeight(db, '2026-12-16', 184); // replaced by the restore
    const file = parseBackup(JSON.stringify(v6));
    await restoreRows(db, await migrateBackup(file), file.exportedAt);
    expect(await db.waterEntries.count()).toBe(1);
    expect(await db.weights.count()).toBe(0);
    expect((await loadGoals(db)).weight).toHaveLength(1);
  });
});

describe('weight.csv', () => {
  const row = (date: string, lb: number, id: number): WeightEntry => ({
    id,
    date,
    lb,
    time: `${date}T07:00:00-07:00`,
    source: 'manual',
    createdAt: '',
    updatedAt: '',
  });

  it('date, lb, trend (oldest first, one decimal)', () => {
    const csv = weightCsv([row('2026-12-16', 198, 2), row('2026-12-15', 200, 1), row('2026-12-18', 197, 3)]);
    // 12-16: 200 + .25·(−2) = 199.5; 12-18 (2 days): 199.5 + .4375·(−2.5) = 198.40625
    expect(lines(csv)).toEqual(['date,lb,trend', '2026-12-15,200.0,200.0', '2026-12-16,198.0,199.5', '2026-12-18,197.0,198.4']);
  });

  it('is part of the CSV export, and the weight goal is in goals.csv', () => {
    const files = allCsvFiles({ water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [], weights: [row('2026-12-15', 200, 1)] });
    expect(files.map((f) => f.name)).toContain('weight.csv');
    expect(lines(files.find((f) => f.name === 'weight.csv')!.text)).toHaveLength(2);
    const goals = goalsCsv([
      { ...INITIAL_GOALS.weight, id: 1, startDate: '2026-12-15' },
      { ...INITIAL_GOALS.weight, id: 2, startDate: '2027-01-10', startLb: 195, targetLb: 180 },
    ]);
    expect(lines(goals).slice(1)).toEqual([
      'Weight,Start first weigh-in on or after 2026-12-15; target start × 0.95,2026-12-15',
      'Weight,Start 195 lb; target 180 lb,2027-01-10',
    ]);
  });
});
