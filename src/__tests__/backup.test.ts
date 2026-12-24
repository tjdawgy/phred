import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_VERSION, HealthDB, type CaffeineEntry, type DailyMetrics, type SleepNight, type Target, type WaterEntry, type Workout } from '../db';
import {
  BACKUP_FORMAT,
  BackupError,
  backupFileName,
  backupIsDue,
  backupToJson,
  createBackup,
  hasManualData,
  LAST_BACKUP_KEY,
  migrateBackup,
  parseBackup,
  previewRows,
  restoreRows,
  type BackupFile,
} from '../backup/backup';
import { allCsvFiles, caffeineCsv, csvField, dailyCsv, foodLibraryCsv, foodLogCsv, goalsCsv, sleepCsv, waterCsv, workoutsCsv } from '../backup/csv';
import { logEstimate, logFood, setUsdaKey, USDA_KEY_SETTING } from '../food/store';
import { KEYS } from '../coros/tokens';
import { INITIAL_GOALS, loadGoals } from '../goals';
import { addCaffeine, addWater } from '../logging/store';
import { lastBackupText } from '../screens/BackupSection';

// Tests run in America/Denver (vite.config.ts).
const SECRETS = ['SECRET-ACCESS-TOKEN-123', 'SECRET-REFRESH-456', 'VERIFIER-789', 'client-id-abc'];

async function seed(db: HealthDB) {
  await db.settings.bulkPut([
    { key: KEYS.tokens, value: { accessToken: SECRETS[0], refreshToken: SECRETS[1], expiresAt: 1 } },
    { key: KEYS.pending, value: { state: 's', verifier: SECRETS[2] } },
    { key: KEYS.client, value: { client_id: SECRETS[3] } },
    { key: KEYS.server, value: { issuer: 'https://mcpus.coros.com' } },
    { key: KEYS.parserVersion, value: 3 },
  ]);
  await db.corosRaw.add({ tool: 'querySleepOverview', args: { a: 1 }, fetchedAt: '2026-10-01T08:00:00.000Z', rawText: 'Sleep, "raw"\ntext', isError: false } as never);
  await db.sleepNights.put({ date: '2026-12-15', sleepScore: 84, asleepMin: 461, periodMin: 500, deepPct: 18, lightPct: 55, remPct: 20, awakePct: 7, awakeMin: 20, awakeCount: 2, sleepStartLocal: '2026-12-14T22:41', sleepEndLocal: '2026-12-15T06:12', napsMin: null, source: 'COROS', rawId: 1, updatedAt: 'x' } as SleepNight);
  await db.dailyMetrics.bulkPut([
    { date: '2026-12-15', rhr: 60, hrvAvg: 38, hrvStatus: 'Normal', hrvBaseline: 38, steps: 9000, exerciseMin: 50, stressAvg: 31, source: 'COROS', updatedAt: 'x' },
    { date: '2026-12-14', rhr: null, steps: 300, source: 'COROS', updatedAt: 'x' },
  ] as DailyMetrics[]);
  await db.workouts.put({ labelId: '476123456789012345678', date: '2026-12-15', sportName: 'Strength, upper', sportType: 402, location: null, startTs: Date.UTC(2026, 11, 15, 13, 10) / 1000, endTs: null, start: null, end: null, durationSec: 2913, distanceKm: null, sets: null, avgHr: 112, calories: 300, listFields: {}, isStrength: true, detailFields: null, detailRawId: null, lapRaw: '{}', lapRawId: null, strength: { sets: [], totalSets: 14, totalReps: 160, totalRestSec: 750, bodyParts: [] }, source: 'COROS', updatedAt: 'x' } as Workout);
  await addWater(db, 16, '2026-12-15T09:00:00-07:00');
  await addCaffeine(db, { drinkName: 'Coffee, black', mg: 95, oz: 8, countsAsWater: true, time: '2026-12-15T07:30:00-07:00' });
  await loadGoals(db); // first goal versions
}

async function dump(db: HealthDB) {
  const out: Record<string, unknown[]> = {};
  for (const t of db.tables) out[t.name] = await t.toArray();
  return out;
}

async function restoreText(db: HealthDB, text: string) {
  const file = parseBackup(text);
  await restoreRows(db, await migrateBackup(file), file.exportedAt);
}

describe('backup and restore', () => {
  let db: HealthDB;
  beforeEach(async () => {
    db = new HealthDB(`bk-${Math.random()}`);
    await seed(db);
  });

  it('file name and header', async () => {
    const b = await createBackup(db, new Date(2026, 11, 16, 9));
    expect(backupFileName(new Date(2026, 11, 16, 9))).toBe('phred-backup-2026-12-16.json');
    expect(b).toMatchObject({ format: BACKUP_FORMAT, schemaVersion: DB_VERSION, appVersion: expect.any(String) });
    expect(b.exportedAt).toBe(new Date(2026, 11, 16, 9).toISOString());
    expect(Object.keys(b.tables).sort()).toEqual(db.tables.map((t) => t.name).sort());
  });

  it('COROS sign-in data never appears in the backup file', async () => {
    const json = backupToJson(await createBackup(db));
    for (const secret of SECRETS) expect(json).not.toContain(secret);
    for (const key of [KEYS.tokens, KEYS.pending, KEYS.client, KEYS.server]) expect(json).not.toContain(`"${key}"`);
    expect(json).toContain(KEYS.parserVersion); // other settings are kept
  });

  it('round trip: export → wipe → restore gives identical data', async () => {
    const before = await dump(db);
    const json = backupToJson(await createBackup(db));
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    expect(await db.waterEntries.count()).toBe(0);

    await restoreText(db, json);
    const after = await dump(db);
    for (const name of Object.keys(before)) {
      if (name === 'settings') continue;
      expect(after[name], name).toEqual(before[name]);
    }
    // Settings: identical except COROS sign-in (never restored) and the backup date.
    const strip = (rows: unknown[]) =>
      (rows as { key: string }[]).filter((r) => ![KEYS.tokens, KEYS.pending, KEYS.client, KEYS.server, LAST_BACKUP_KEY].includes(r.key as never));
    expect(strip(after.settings)).toEqual(strip(before.settings));
    expect(await db.settings.get(KEYS.tokens)).toBeUndefined(); // COROS shows "Not connected"
    expect((await db.settings.get(LAST_BACKUP_KEY))?.value).toBe(JSON.parse(json).exportedAt);
  });

  it('restore replaces everything (no merge) and never brings tokens back', async () => {
    const json = backupToJson(await createBackup(db));
    await addWater(db, 99, '2026-12-16T10:00:00-07:00'); // logged after the backup
    const crafted = JSON.parse(json) as BackupFile;
    crafted.tables.settings.push({ key: KEYS.tokens, value: { accessToken: 'INJECTED' } });
    await restoreText(db, JSON.stringify(crafted));
    expect((await db.waterEntries.toArray()).map((w) => w.oz)).toEqual([16]);
    expect(await db.settings.get(KEYS.tokens)).toBeUndefined();
  });

  it('restore asks the next sync to backfill again', async () => {
    await db.settings.put({ key: KEYS.sync, value: { lastSyncAt: 'x', lastError: 'old', backfillDone: true, warnings: [] } });
    await restoreText(db, backupToJson(await createBackup(db)));
    expect((await db.settings.get(KEYS.sync))?.value).toMatchObject({ backfillDone: false, lastError: null, lastSyncAt: 'x' });
  });

  it('a failed restore leaves the original data untouched', async () => {
    const before = await dump(db);
    const file = await createBackup(db);
    const rows = await migrateBackup(file);
    rows.waterEntries = [{ time: '2026-12-01T09:00:00-07:00', date: '2026-12-01', oz: 1, source: 'manual' }];
    rows.workouts = [rows.workouts[0], rows.workouts[0]]; // duplicate key → the transaction fails
    await expect(restoreRows(db, rows, file.exportedAt)).rejects.toThrow();
    expect(await dump(db)).toEqual(before);
  });

  it('a damaged file fails before anything is touched', async () => {
    const before = await dump(db);
    const crafted = JSON.parse(backupToJson(await createBackup(db))) as BackupFile;
    crafted.tables.sleepNights.push({ sleepScore: 1 }); // no key
    await expect(restoreText(db, JSON.stringify(crafted))).rejects.toBeInstanceOf(BackupError);
    expect(await dump(db)).toEqual(before);
  });

  it('preview: counts and date ranges', async () => {
    const preview = previewRows(await migrateBackup(await createBackup(db)));
    const byTable = Object.fromEntries(preview.map((p) => [p.table, p]));
    expect(byTable.dailyMetrics).toMatchObject({ count: 2, from: '2026-12-14', to: '2026-12-15' });
    expect(byTable.waterEntries).toMatchObject({ label: 'Water entries', count: 1, from: '2026-12-15', to: '2026-12-15' });
    expect(byTable.caffeineEntries.count).toBe(1);
    expect(byTable.drinks).toMatchObject({ count: 1, from: null });
    expect(byTable.targets.count).toBe(5); // water, caffeine, sleep, weight, eating window
    expect(byTable.nutrientGoals.count).toBe(3); // Plan v1's carbs per meal, carbs per day, fiber (D58)
    expect(byTable.corosRaw).toMatchObject({ count: 1, from: '2026-10-01' });
  });
});

describe('checking backup files', () => {
  const base = { format: BACKUP_FORMAT as typeof BACKUP_FORMAT, schemaVersion: DB_VERSION, appVersion: '0.1.0', exportedAt: '2026-12-16T16:00:00.000Z', tables: {} };

  it('refuses a newer version: "Update Phred first"', () => {
    expect(() => parseBackup(JSON.stringify({ ...base, schemaVersion: DB_VERSION + 1 }))).toThrow(/Update Phred first/);
  });

  it('refuses files that are not Phred backups', () => {
    expect(() => parseBackup('not json')).toThrow(/isn't valid JSON/);
    expect(() => parseBackup(JSON.stringify({ hello: 1 }))).toThrow(/isn't a Phred backup/);
    expect(() => parseBackup(JSON.stringify({ ...base, schemaVersion: 'x' }))).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ ...base, tables: { secrets: [] } }))).toThrow(/unknown table "secrets"/);
    expect(() => parseBackup(JSON.stringify({ ...base, tables: { waterEntries: [1, 2] } }))).toThrow(/damaged/);
    // A table that only exists in a later version is unknown to an older file.
    expect(() => parseBackup(JSON.stringify({ ...base, schemaVersion: 4, tables: { drinks: [] } }))).toThrow(/unknown table "drinks"/);
  });

  it('an older (version 4) backup is migrated forward and restored', async () => {
    const v4: BackupFile = {
      ...base,
      schemaVersion: 4,
      tables: {
        settings: [{ key: 'water.bottles', value: [8, 16] }],
        drinkPresets: [
          { id: 1, name: 'Brewed coffee', mg: 95, oz: 8, countsAsWater: true, order: 0, note: 'edit to match your label', source: 'manual' },
          { id: 2, name: 'Espresso shot', mg: 63, oz: null, countsAsWater: false, order: 1, note: 'edit to match your label', source: 'manual' },
        ],
        caffeineEntries: [
          { id: 1, time: '2026-12-15T08:00:00-07:00', date: '2026-12-15', mg: 120, drinkId: 1, drinkName: 'Brewed coffee', oz: 10, countsAsWater: true, source: 'manual' },
        ],
        waterEntries: [{ id: 1, time: '2026-12-15T09:00:00-07:00', date: '2026-12-15', oz: 16, source: 'manual' }],
        targets: [
          { id: 1, kind: 'water', startDate: '2026-12-15', rampStart: '2026-12-15', startOz: 75, stepOz: 10, goalOz: 95, activeBonusOz: 15, activeMinutes: 45, source: 'manual' },
          { id: 2, kind: 'caffeine', startDate: '2026-12-15', capMg: 190, cutoff: '14:00', source: 'manual' },
        ],
      },
    };
    const db = new HealthDB(`old-${Math.random()}`);
    await restoreText(db, JSON.stringify(v4));
    expect((await db.drinks.toArray()).map((d) => [d.name, d.mg, d.uses])).toEqual([['Brewed coffee', 120, 1]]);
    expect((await db.caffeineEntries.toArray())[0].drinkId).toBe((await db.drinks.toArray())[0].id);
    expect(await db.waterEntries.count()).toBe(1);
    const goals = await loadGoals(db);
    expect(goals.water[0]).toMatchObject({ mode: 'ramp', stepDay: 1, startOz: 75 });
    expect(goals.sleep[0].targetMin).toBe(INITIAL_GOALS.sleep.targetMin);
    expect(await db.settings.get('water.bottles')).toBeUndefined();
  });
});

describe('backup reminder', () => {
  const now = new Date(2026, 11, 16, 12);
  it('due after more than 7 days, or never', () => {
    expect(backupIsDue(null, now)).toBe(true);
    expect(backupIsDue(new Date(2026, 11, 9, 13).toISOString(), now)).toBe(false); // 6.96 days
    expect(backupIsDue(new Date(2026, 11, 9, 11).toISOString(), now)).toBe(true); // 7.04 days
  });
  it('"Last backup" text', () => {
    expect(lastBackupText(null, now)).toBe('Never');
    expect(lastBackupText(new Date(2026, 11, 16, 8).toISOString(), now)).toBe('Today');
    expect(lastBackupText(new Date(2026, 11, 15, 23).toISOString(), now)).toBe('Yesterday');
    expect(lastBackupText(new Date(2026, 11, 13, 9).toISOString(), now)).toBe('3 days ago');
  });
});

describe('CSV export', () => {
  const lines = (csv: string) => csv.replace(/^﻿/, '').trimEnd().split('\r\n');

  it('quotes commas, quotes and line breaks', () => {
    expect(csvField('Coffee, black')).toBe('"Coffee, black"');
    expect(csvField('12" sub')).toBe('"12"" sub"');
    expect(csvField('a\nb')).toBe('"a\nb"');
    expect(csvField(null)).toBe('');
    expect(csvField(true)).toBe('yes');
    expect(csvField(8.5)).toBe('8.5');
  });

  const water: WaterEntry[] = [{ time: '2026-12-15T09:05:00-07:00', date: '2026-12-15', oz: 16, source: 'manual' }];
  const caffeine: CaffeineEntry[] = [
    { time: '2026-12-15T07:30:00-07:00', date: '2026-12-15', mg: 95, drinkId: 1, drinkName: 'Coffee, black', oz: 8, countsAsWater: true, source: 'manual' },
    { time: '2026-12-15T15:00:00-07:00', date: '2026-12-15', mg: 200, drinkId: null, drinkName: '', oz: null, countsAsWater: false, source: 'manual' },
  ];

  it('water.csv: local times, fl oz, drinks that count as water', () => {
    expect(lines(waterCsv(water, caffeine))).toEqual(['date,time,fl_oz,from_drink', '2026-12-15,07:30,8,"Coffee, black"', '2026-12-15,09:05,16,']);
    expect(waterCsv(water, caffeine).startsWith('﻿')).toBe(true);
  });

  it('caffeine.csv', () => {
    expect(lines(caffeineCsv(caffeine))).toEqual([
      'date,time,drink,mg,fl_oz,counts_as_water,linked_food',
      '2026-12-15,07:30,"Coffee, black",95,8,yes,',
      '2026-12-15,15:00,Caffeine,200,,no,',
    ]);
  });

  const night = { date: '2026-12-15', sleepScore: 84, asleepMin: 461, deepPct: 18, lightPct: 55, remPct: 20, awakePct: 7, sleepStartLocal: '2026-12-14T22:41', sleepEndLocal: '2026-12-15T06:12' } as SleepNight;

  it('sleep.csv (no-data nights left out)', () => {
    expect(lines(sleepCsv([night, { date: '2026-12-10', noData: true } as SleepNight]))).toEqual([
      'date,sleep_score,asleep_min,deep_pct,light_pct,rem_pct,awake_pct,bedtime,wake',
      '2026-12-15,84,461,18,55,20,7,2026-12-14 22:41,2026-12-15 06:12',
    ]);
  });

  it('daily.csv with the not-worn flag', () => {
    const daily = [
      { date: '2026-12-15', rhr: 60, hrvAvg: 38, hrvStatus: 'Normal', hrvBaseline: 38, stressAvg: 31, steps: 9000, exerciseMin: 50 },
      { date: '2026-12-14', rhr: null, steps: 300, stress: 20 },
    ] as DailyMetrics[];
    expect(lines(dailyCsv(daily, [night]))).toEqual([
      'date,resting_hr_bpm,hrv_avg_ms,hrv_status,hrv_baseline_ms,stress_avg,steps,exercise_min,not_worn',
      '2026-12-14,,,,,20,300,,yes',
      '2026-12-15,60,38,Normal,38,31,9000,50,no',
    ]);
  });

  it('workouts.csv: minutes, miles, sets and reps', () => {
    const run = { date: '2026-12-14', sportName: 'Run', startTs: new Date('2026-12-14T06:10:00-07:00').getTime() / 1000, durationSec: 1800, avgHr: 150, calories: 400, distanceKm: 5, sets: null, strength: null } as unknown as Workout;
    const lift = { date: '2026-12-15', sportName: 'Strength, upper', startTs: new Date('2026-12-15T17:00:00-07:00').getTime() / 1000, durationSec: 2913, avgHr: 112, calories: 300, distanceKm: null, sets: null, strength: { totalSets: 14, totalReps: 160 } } as unknown as Workout;
    expect(lines(workoutsCsv([lift, run]))).toEqual([
      'date,start_time,sport,duration_min,avg_hr_bpm,calories_kcal,distance_mi,sets,reps',
      '2026-12-14,06:10,Run,30,150,400,3.11,,',
      '2026-12-15,17:00,"Strength, upper",48.6,112,300,,14,160',
    ]);
  });

  it('goals.csv: one row per goal version', () => {
    const targets: Target[] = [
      { ...INITIAL_GOALS.water, startDate: '2026-12-15' },
      { ...INITIAL_GOALS.water, mode: 'fixed', fixedOz: 100, startDate: '2027-01-10' },
      { ...INITIAL_GOALS.caffeine, startDate: '2026-12-15' },
      { ...INITIAL_GOALS.sleep, startDate: '2026-12-15' },
    ];
    expect(lines(goalsCsv(targets))).toEqual([
      'goal,value,start_date',
      'Caffeine,190 mg a day; late at or after 14:00,2026-12-15',
      'Sleep,7h 30m asleep (450 min),2026-12-15',
      'Water,"Ramp: 75 fl oz from the week of 2026-12-15, +10 fl oz each Monday, up to 95 fl oz; +15 fl oz on days with 45+ exercise min",2026-12-15',
      'Water,100 fl oz a day; +15 fl oz on days with 45+ exercise min,2027-01-10',
    ]);
  });
});

describe('food in backups and CSV (D49, D50)', () => {
  const USDA_KEY_VALUE = 'FAKE-USDA-KEY-0000000000000000000000000';
  const at = '2026-12-16T12:30:00-07:00';
  const granolaFood = {
    name: 'Crunchy Granola Bars',
    brand: 'Nature Valley',
    kind: 'usda' as const,
    fdcId: 2560775,
    usdaDataType: 'Branded',
    basis: 'perServing' as const,
    servingGrams: 42,
    nutrients: { energy_kcal: 190, carbs: 29, fiber: 2.02, sugars: 11, added_sugars: 11, fat: 7, sat_fat: 1, protein: 3, sodium: 140 },
    portions: [
      { label: '1 serving (42 g)', grams: 42, servings: 1 },
      { label: 'g', grams: 1, servings: 1 / 42 },
    ],
    barcode: '0016000160583',
    source: 'USDA' as const,
  };

  async function withFood() {
    const db = new HealthDB(`bkf-${Math.random()}`);
    await seed(db);
    await setUsdaKey(db, USDA_KEY_VALUE);
    await logFood(db, { food: granolaFood, portion: granolaFood.portions[0], amount: 1.5, meal: 'lunch', at });
    await logEstimate(db, { name: 'Burrito, "big"', nutrients: { energy_kcal: 850, carbs: 90 }, meal: 'dinner', at: '2026-12-16T19:05:00-07:00', saveToLibrary: false });
    return db;
  }

  it('foods and food logs round-trip; the USDA key is never in a backup and never restored', async () => {
    const db = await withFood();
    const json = backupToJson(await createBackup(db));
    expect(json).not.toContain(USDA_KEY_VALUE);
    expect(json).not.toContain(`"${USDA_KEY_SETTING}"`);
    const before = await dump(db);
    // A file that has the key anyway (hand-edited) doesn't bring it back.
    const file = JSON.parse(json) as BackupFile;
    file.tables.settings.push({ key: USDA_KEY_SETTING, value: 'SNEAKED-IN' });
    const fresh = new HealthDB(`bkf2-${Math.random()}`);
    await restoreText(fresh, JSON.stringify(file));
    const after = await dump(fresh);
    expect(after.foods).toEqual(before.foods);
    expect(after.foodLogs).toEqual(before.foodLogs);
    expect(await fresh.settings.get(USDA_KEY_SETTING)).toBeUndefined();
    expect(previewRows(await migrateBackup(parseBackup(json))).map((r) => r.label)).toEqual(expect.arrayContaining(['Food log entries', 'Food library']));
  });

  it('an older (version 9) backup with no food tables restores with none, plus the food goals', async () => {
    const v9: BackupFile = {
      format: BACKUP_FORMAT,
      schemaVersion: 9,
      appVersion: '0.1.0',
      exportedAt: '2026-12-16T16:00:00.000Z',
      tables: { waterEntries: [{ id: 1, time: '2026-12-15T09:00:00-07:00', date: '2026-12-15', oz: 16, source: 'manual' }] },
    };
    const db = new HealthDB(`old9-${Math.random()}`);
    await restoreText(db, JSON.stringify(v9));
    expect(await db.foods.count()).toBe(0);
    expect(await db.foodLogs.count()).toBe(0);
    const goals = await loadGoals(db);
    // The food targets added by the v10 upgrade became nutrient goals in v12 (D58).
    expect(goals.nutrients.map((g) => [g.key, g.period, g.type, g.min, g.max])).toEqual([
      ['carbs', 'meal', 'max', null, 50],
      ['carbs', 'day', 'max', null, 150],
      ['fiber', 'day', 'min', 35, null],
    ]);
    expect(await db.targets.where('kind').equals('food').count()).toBe(0);
    expect(goals.eatingWindow[0].enabled).toBe(false);
  });

  it('food logs count as hand-logged data for the reminder', async () => {
    const db = new HealthDB(`bkf3-${Math.random()}`);
    expect(await hasManualData(db)).toBe(false);
    await logEstimate(db, { name: 'Snack', nutrients: {}, meal: 'snack', at, saveToLibrary: false });
    expect(await hasManualData(db)).toBe(true);
  });

  it('food_log.csv and food_library.csv', async () => {
    const db = await withFood();
    const lines = (csv: string) => csv.replace(/^﻿/, '').trimEnd().split('\r\n');
    expect(lines(foodLogCsv(await db.foodLogs.toArray(), await db.foods.toArray()))).toEqual([
      'date,time,meal,food,display_name,amount,portion,grams,kcal,protein_g,carbs_g,fiber_g,sugars_g,added_sugars_g,fat_g,sat_fat_g,sodium_mg,linked_caffeine_mg,source',
      '2026-12-16,12:30,lunch,Crunchy Granola Bars,Crunchy Granola Bars,1.5,1 serving (42 g),63,285,4.5,43.5,3,16.5,16.5,10.5,1.5,210,,manual',
      '2026-12-16,19:05,dinner,"Burrito, ""big""","Burrito, ""big""",1,serving,,850,,90,,,,,,,,manual',
    ]);
    expect(lines(foodLibraryCsv(await db.foods.toArray()))).toEqual([
      'name,display_name,brand,kind,usda_fdc_id,usda_data_type,basis,serving_grams,portions,kcal,protein_g,carbs_g,fiber_g,sugars_g,added_sugars_g,fat_g,sat_fat_g,sodium_mg,uses,last_used,hidden',
      'Crunchy Granola Bars,Crunchy Granola Bars,Nature Valley,usda,2560775,Branded,per serving,42,1 serving (42 g) = 42 g; g,190,3,29,2,11,11,7,1,140,1,2026-12-16 12:30,no',
    ]);
    const files = allCsvFiles({ water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [] });
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(['food_log.csv', 'food_library.csv']));
  });

  it('goals.csv includes the food targets and the eating window', () => {
    const text = goalsCsv([
      { ...INITIAL_GOALS.food, startDate: '2026-12-15' },
      { ...INITIAL_GOALS.eatingWindow, startDate: '2026-12-15' },
      { ...INITIAL_GOALS.eatingWindow, enabled: true, startDate: '2026-12-20' },
    ]);
    expect(text).toContain('Eating window,Off,2026-12-15');
    expect(text).toContain('Eating window,On: 10:30–18:30,2026-12-20');
    expect(text).toContain('Food,Carbs ≤ 50 g per meal and ≤ 150 g per day; fiber 35 g a day,2026-12-15');
  });
});
