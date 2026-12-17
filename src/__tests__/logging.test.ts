import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, type CaffeineEntry, type Drink, type SleepNight, type WaterTarget } from '../db';
import { goalOn, INITIAL_GOALS, loadGoals, saveGoal, waterGoal, type Goals } from '../goals';
import { activeAt, anyLate, bedtimeOn, capStatus, isLate, lastTime, totalMg, usualBedtimeMinutes } from '../logging/caffeine';
import { atLocal, dayOf, weekdayOnOrBefore } from '../logging/day';
import {
  addCaffeine,
  addWater,
  caffeineFromForm,
  caffeineOn,
  deleteDrink,
  displayName,
  editDrink,
  listDrinks,
  parseAmount,
  prefillFor,
  recentAmounts,
  recentDrinks,
  suggestDrinks,
  updateWater,
  waterFromForm,
  waterOn,
  waterTotal,
} from '../logging/store';
import { caffeineDay, waterDay } from '../logging/summary';

// Tests run in America/Denver (vite.config.ts).
const caf = (time: string, mg: number, extra: Partial<CaffeineEntry> = {}): CaffeineEntry => ({
  time,
  date: dayOf(time),
  mg,
  drinkId: null,
  drinkName: 'Coffee',
  oz: null,
  countsAsWater: false,
  source: 'manual',
  ...extra,
});
const NO_GOALS: Goals = { water: [], caffeine: [], sleep: [], weight: [], eatingWindow: [], nutrients: [] };
const RAMP: WaterTarget = { ...INITIAL_GOALS.water, startDate: '2026-12-15' };

describe('water goal', () => {
  it('ramp: 75 the week of 12-15, +10 each Monday, stays at 95', () => {
    expect(waterGoal(RAMP, '2026-12-15', null).totalOz).toBe(75);
    expect(waterGoal(RAMP, '2026-12-20', null).totalOz).toBe(75); // Sunday, same week
    expect(waterGoal(RAMP, '2026-12-21', null).totalOz).toBe(85); // Monday
    expect(waterGoal(RAMP, '2026-12-22', null).totalOz).toBe(85);
    expect(waterGoal(RAMP, '2026-12-28', null).totalOz).toBe(95); // Monday
    expect(waterGoal(RAMP, '2026-12-29', null).totalOz).toBe(95);
    expect(waterGoal(RAMP, '2027-06-01', null).totalOz).toBe(95);
    expect(waterGoal(RAMP, '2026-12-10', null).totalOz).toBe(75); // before the start
  });

  it('ramp on another step day', () => {
    const thu = { ...RAMP, stepDay: 4 }; // Thursday
    expect(waterGoal(thu, '2026-12-16', null).totalOz).toBe(75); // Wed
    expect(waterGoal(thu, '2026-12-17', null).totalOz).toBe(85); // Thu
    expect(weekdayOnOrBefore('2026-12-15', 1)).toBe('2026-12-14');
    expect(weekdayOnOrBefore('2026-12-21', 1)).toBe('2026-12-21');
    expect(weekdayOnOrBefore('2026-12-15', 0)).toBe('2026-12-13');
  });

  it('fixed mode', () => {
    expect(waterGoal({ ...RAMP, mode: 'fixed', fixedOz: 80 }, '2026-12-29', null).totalOz).toBe(80);
  });

  it('active-day bonus at the exercise threshold', () => {
    expect(waterGoal(RAMP, '2026-12-15', 45)).toEqual({ baseOz: 75, bonusOz: 15, totalOz: 90 });
    expect(waterGoal(RAMP, '2026-12-15', 44).bonusOz).toBe(0);
    expect(waterGoal({ ...RAMP, activeMinutes: 30, activeBonusOz: 20 }, '2026-12-15', 30).bonusOz).toBe(20);
    expect(waterGoal(RAMP, '2026-12-15', null).bonusOz).toBe(0);
  });
});

describe('goal versions by date', () => {
  const goals: Goals = {
    water: [
      { ...RAMP, id: 1 },
      { ...RAMP, id: 2, startDate: '2027-01-10', mode: 'fixed', fixedOz: 100 },
    ],
    caffeine: [],
    sleep: [
      { kind: 'sleep', id: 3, startDate: '2026-12-15', targetMin: 450, source: 'manual' },
      { kind: 'sleep', id: 4, startDate: '2027-01-05', targetMin: 480, source: 'manual' },
    ],
    weight: [],
    nutrients: [],
    eatingWindow: [],
  };
  it('each date uses the version in effect that day', () => {
    expect(goalOn(goals, 'water', '2027-01-09').id).toBe(1);
    expect(goalOn(goals, 'water', '2027-01-10').id).toBe(2);
    expect(goalOn(goals, 'water', '2026-01-01').id).toBe(1); // before any version → the first
    expect(goalOn(goals, 'sleep', '2027-01-04').targetMin).toBe(450);
    expect(goalOn(goals, 'sleep', '2027-01-05').targetMin).toBe(480);
  });
  it('no versions → the first-run values', () => {
    expect(goalOn(NO_GOALS, 'caffeine', '2026-12-16')).toMatchObject({ capMg: 190, cutoff: '14:00' });
  });
});

describe('caffeine', () => {
  const entries = [caf('2026-12-16T07:30:00-07:00', 95), caf('2026-12-16T13:59:00-07:00', 63)];

  it('totals and the last time', () => {
    expect(totalMg(entries)).toBe(158);
    expect(lastTime(entries)).toBe('2026-12-16T13:59:00-07:00');
    expect(lastTime([])).toBeNull();
  });

  it('late flag: at or after the 2:00 PM cutoff', () => {
    expect(anyLate(entries, '14:00')).toBe(false);
    expect(isLate(caf('2026-12-16T14:00:00-07:00', 50), '14:00')).toBe(true);
    expect(anyLate([...entries, caf('2026-12-16T16:10:00-07:00', 80)], '14:00')).toBe(true);
  });

  it('bar status: amber from 80% of the cap, coral over it', () => {
    expect(capStatus(151, 190)).toBe('ok');
    expect(capStatus(152, 190)).toBe('near'); // 80%
    expect(capStatus(190, 190)).toBe('near');
    expect(capStatus(191, 190)).toBe('over');
  });

  it('day summary', () => {
    const d = caffeineDay('2026-12-16', [...entries, caf('2026-12-15T20:00:00-07:00', 100)], NO_GOALS);
    expect(d.totalMg).toBe(158);
    expect(d.capMg).toBe(190);
    expect(d.late).toBe(false);
  });
});

describe('bedtime estimate', () => {
  const night = (date: string, start: string, extra: Partial<SleepNight> = {}) =>
    ({ date, sleepScore: 80, asleepMin: 420, sleepStartLocal: start, source: 'COROS', rawId: 1, updatedAt: '' }) as SleepNight & typeof extra;

  it('median sleep start across midnight', () => {
    const nights = [
      night('2026-12-16', '2026-12-15T22:30'),
      night('2026-12-15', '2026-12-15T00:30'), // after midnight
      night('2026-12-14', '2026-12-13T23:00'),
    ];
    // minutes after noon: 630, 750, 660 → median 660 = 11:00 PM
    expect(usualBedtimeMinutes(nights)).toBe(660);
    expect(bedtimeOn('2026-12-16', 660).getHours()).toBe(23);
    expect(bedtimeOn('2026-12-16', 750).getDate()).toBe(17); // 12:30 AM is the next day
  });

  it('skips not-worn / no-data nights and uses at most 14', () => {
    const nights: (SleepNight | undefined)[] = [undefined, { ...night('x', '2026-12-15T21:00'), noData: true }];
    for (let i = 0; i < 20; i++) nights.push(night(`d${i}`, i < 14 ? '2026-12-01T22:00' : '2026-12-01T02:00'));
    expect(usualBedtimeMinutes(nights)).toBe(600); // 10:00 PM
    expect(usualBedtimeMinutes([])).toBeNull();
  });

  it('5-hour half-life summed over entries', () => {
    const bed = new Date(2026, 11, 16, 22, 0);
    expect(activeAt([caf('2026-12-16T12:00:00-07:00', 100)], bed)).toBeCloseTo(25); // 10 h = 2 half-lives
    expect(activeAt([caf('2026-12-16T17:00:00-07:00', 100), caf('2026-12-16T12:00:00-07:00', 100)], bed)).toBeCloseTo(75);
    expect(activeAt([caf('2026-12-16T23:00:00-07:00', 100)], bed)).toBe(0); // after bedtime
  });
});

describe('day boundaries (local midnight)', () => {
  it('23:59 belongs to that day, 00:00 to the next', () => {
    expect(dayOf('2026-12-16T23:59:59-07:00')).toBe('2026-12-16');
    expect(dayOf('2026-12-17T00:00:00-07:00')).toBe('2026-12-17');
    expect(dayOf('2026-12-17T06:30:00Z')).toBe('2026-12-16'); // 11:30 PM in Denver
  });

  it('uses the offset for that date (daylight saving)', () => {
    expect(atLocal('2026-07-01', '09:00')).toBe('2026-07-01T09:00:00-06:00');
    expect(atLocal('2026-12-16', '09:00')).toBe('2026-12-16T09:00:00-07:00');
  });
});

describe('add forms', () => {
  it('typed amount and edited time', () => {
    expect(waterFromForm({ amount: '12.5', time: '09:15' }, '2026-12-16')).toEqual({ oz: 12.5, time: '2026-12-16T09:15:00-07:00' });
    expect(waterFromForm({ amount: '17,5', time: '23:59' }, '2026-12-16')).toEqual({ oz: 17.5, time: '2026-12-16T23:59:00-07:00' });
    expect(waterFromForm({ amount: '', time: '09:15' }, '2026-12-16')).toBeNull();
    expect(waterFromForm({ amount: '0', time: '09:15' }, '2026-12-16')).toBeNull();
    expect(waterFromForm({ amount: '12oz', time: '09:15' }, '2026-12-16')).toBeNull();
    expect(waterFromForm({ amount: '12', time: '' }, '2026-12-16')).toBeNull();
    expect(parseAmount('.5')).toBe(0.5);
    expect(parseAmount('8.')).toBe(8);
  });

  it('mg-only caffeine entry (no name) shows as "Caffeine"', () => {
    const c = caffeineFromForm({ name: '  ', mg: '200', oz: '', countsAsWater: true, time: '06:00' }, '2026-12-16');
    expect(c).toEqual({ drinkName: '', mg: 200, oz: null, countsAsWater: false, time: '2026-12-16T06:00:00-07:00' });
    expect(displayName(c!)).toBe('Caffeine');
  });

  it('named drink with fl oz that counts as water', () => {
    const c = caffeineFromForm({ name: ' Cold  brew ', mg: '150', oz: '12', countsAsWater: true, time: '07:30' }, '2026-12-16');
    expect(c).toMatchObject({ drinkName: 'Cold brew', mg: 150, oz: 12, countsAsWater: true });
    expect(caffeineFromForm({ name: 'x', mg: '', oz: '', countsAsWater: false, time: '07:30' }, '2026-12-16')).toBeNull();
    expect(caffeineFromForm({ name: 'x', mg: '50', oz: 'abc', countsAsWater: false, time: '07:30' }, '2026-12-16')).toBeNull();
  });
});

describe('recent chips', () => {
  const now = new Date('2026-12-16T12:00:00-07:00');
  const w = (oz: number, daysAgo: number, hour = 9) => ({ oz, time: new Date(now.getTime() - daysAgo * 86400000 - hour * 60000).toISOString() });

  it('hidden until a few entries exist', () => {
    expect(recentAmounts([w(16, 0), w(16, 1)], now)).toEqual([]);
  });

  it('most used first, ties → most recent first, max 4, last 30 days only', () => {
    const entries = [
      w(16, 1), w(16, 2), w(16, 3), // 3×
      w(20, 5), w(20, 6), // 2×, older
      w(12, 0), w(12, 9), // 2×, most recent
      w(8, 4),
      w(32, 10),
      w(24, 40), w(24, 41), w(24, 42), w(24, 43), // too old
    ];
    expect(recentAmounts(entries, now)).toEqual([16, 12, 20, 8]);
  });

  it('recent drinks: 3 most recently logged', () => {
    const d = (name: string, lastUsedAt: string): Drink => ({ key: name.toLowerCase(), name, mg: 1, oz: null, countsAsWater: false, lastUsedAt, uses: 1, source: 'manual' });
    const list = [d('A', '2026-12-10T08:00:00-07:00'), d('B', '2026-12-16T08:00:00-07:00'), d('C', ''), d('D', '2026-12-14T08:00:00-07:00'), d('E', '2026-12-12T08:00:00-07:00')];
    expect(recentDrinks(list).map((x) => x.name)).toEqual(['B', 'D', 'E']);
  });
});

describe('stored logs', () => {
  let db: HealthDB;
  beforeEach(async () => {
    db = new HealthDB(`log-${Math.random()}`);
  });

  it('nothing is seeded: no drinks; goals start at the first-run values', async () => {
    expect(await listDrinks(db)).toEqual([]);
    const goals = await loadGoals(db);
    expect(goals.water).toHaveLength(1);
    expect(goals.water[0]).toMatchObject({ mode: 'ramp', startOz: 75, stepOz: 10, stepDay: 1, goalOz: 95 });
    expect(goals.sleep[0].targetMin).toBe(450);
    await loadGoals(db);
    expect(await db.targets.count()).toBe(5); // water, caffeine, sleep, weight, eating window
    expect(await db.nutrientGoals.count()).toBe(3); // the starting food goals (D58)
  });

  it('drink-name prefill comes from the last time it was logged', async () => {
    await addCaffeine(db, { drinkName: 'Cold brew', mg: 150, oz: 12, countsAsWater: true, time: '2026-12-14T08:00:00-07:00' });
    await addCaffeine(db, { drinkName: 'cold BREW', mg: 180, oz: 16, countsAsWater: false, time: '2026-12-15T08:00:00-07:00' });
    // An older entry logged later doesn't replace the newest values.
    await addCaffeine(db, { drinkName: 'Cold brew', mg: 99, oz: null, countsAsWater: false, time: '2026-12-01T08:00:00-07:00' });
    const drinks = await listDrinks(db);
    expect(drinks).toHaveLength(1);
    // A typed name in another case matches the drink and keeps its name (renaming is in the drinks list).
    expect(drinks[0]).toMatchObject({ name: 'Cold brew', mg: 180, oz: 16, countsAsWater: false, uses: 3, lastUsedAt: '2026-12-15T08:00:00-07:00' });
    expect(prefillFor('COLD brew ', drinks)).toEqual({ name: 'Cold brew', mg: '180', oz: '16', countsAsWater: false });
    expect(prefillFor('Espresso', drinks)).toBeNull();
    expect(suggestDrinks('col', drinks).map((d) => d.name)).toEqual(['Cold brew']);
    expect(suggestDrinks('cold brew', drinks)).toEqual([]); // exact match: nothing to suggest
  });

  it('mg-only entries are stored without a library drink', async () => {
    await addCaffeine(db, { drinkName: '', mg: 200, oz: null, countsAsWater: false, time: '2026-12-16T06:00:00-07:00' });
    const [e] = await caffeineOn(db, ['2026-12-16']);
    expect(e).toMatchObject({ mg: 200, drinkName: '', drinkId: null, source: 'manual' });
    expect(await listDrinks(db)).toEqual([]);
  });

  it('a drink that counts as water adds to the water total; midnight splits days', async () => {
    await addCaffeine(db, { drinkName: 'Coffee', mg: 95, oz: 8, countsAsWater: true, time: '2026-12-16T08:00:00-07:00' });
    await addWater(db, 16, '2026-12-16T09:00:00-07:00');
    await addWater(db, 20, '2026-12-16T23:59:00-07:00');
    await addWater(db, 32, '2026-12-17T00:00:00-07:00'); // next day
    const water = await waterOn(db, ['2026-12-16']);
    const caffeine = await caffeineOn(db, ['2026-12-16']);
    expect(waterTotal('2026-12-16', water, caffeine)).toBe(8 + 16 + 20);
    const day = waterDay('2026-12-16', water, caffeine, await loadGoals(db), 50);
    expect(day.goal).toEqual({ baseOz: 75, bonusOz: 15, totalOz: 90 });
  });

  it('editing an entry time moves it to the right day', async () => {
    const id = await addWater(db, 8, '2026-12-16T23:30:00-07:00');
    await updateWater(db, id, 10, '2026-12-17T00:15:00-07:00');
    expect(await db.waterEntries.get(id)).toMatchObject({ oz: 10, date: '2026-12-17' });
  });

  it('rename (also renames entries), change default mg, refuse duplicates, delete', async () => {
    await addCaffeine(db, { drinkName: 'Coffee', mg: 95, oz: null, countsAsWater: false, time: '2026-12-16T08:00:00-07:00' });
    await addCaffeine(db, { drinkName: 'Tea', mg: 40, oz: null, countsAsWater: false, time: '2026-12-16T09:00:00-07:00' });
    const [coffee] = await listDrinks(db);
    expect(await editDrink(db, coffee.id!, 'Drip coffee', 110)).toBeNull();
    expect(await editDrink(db, coffee.id!, 'tea', 110)).toMatch(/already have a drink called "Tea"/);
    const [entry] = await caffeineOn(db, ['2026-12-16']);
    expect(entry.drinkName).toBe('Drip coffee');
    expect(prefillFor('drip coffee', await listDrinks(db))?.mg).toBe('110');
    await deleteDrink(db, coffee.id!);
    expect((await listDrinks(db)).map((d) => d.name)).toEqual(['Tea']);
    expect((await caffeineOn(db, ['2026-12-16']))[0]).toMatchObject({ drinkName: 'Drip coffee', drinkId: null });
  });

  it('saving a goal adds a version starting today; past days keep theirs', async () => {
    await loadGoals(db);
    const base = { ...INITIAL_GOALS.water, mode: 'fixed' as const, fixedOz: 100 };
    await saveGoal(db, base, '2027-01-10');
    await saveGoal(db, { ...base, fixedOz: 110 }, '2027-01-10'); // same day → updates
    await saveGoal(db, { kind: 'sleep', targetMin: 480, source: 'manual' }, '2027-01-10');
    const goals = await loadGoals(db);
    expect(goals.water).toHaveLength(2);
    expect(waterGoal(goalOn(goals, 'water', '2027-01-09'), '2027-01-09', null).totalOz).toBe(95);
    expect(waterGoal(goalOn(goals, 'water', '2027-01-10'), '2027-01-10', null).totalOz).toBe(110);
    expect(goalOn(goals, 'sleep', '2027-01-09').targetMin).toBe(450);
    expect(goalOn(goals, 'sleep', '2027-01-10').targetMin).toBe(480);
  });
});

describe('migration from version 4 (old presets)', () => {
  it('keeps entries and targets, drops unused seeded drinks, builds the library from entries', async () => {
    const name = `mig-${Math.random()}`;
    // A version-4 database as the previous app left it.
    const old = new Dexie(name);
    old.version(4).stores({
      imports: '++id, importedAt',
      healthSamples: '++id, type, start, end, source, importId, &dedupeKey',
      settings: 'key',
      corosRaw: '++id, tool, fetchedAt',
      sleepNights: 'date',
      dailyMetrics: 'date',
      recoverySnapshots: '++id, syncedAt',
      workouts: 'labelId, date, sportType',
      waterEntries: '++id, date, time',
      caffeineEntries: '++id, date, time',
      drinkPresets: '++id, order',
      targets: '++id, kind, startDate',
    });
    const note = 'edit to match your label';
    await old.table('drinkPresets').bulkAdd([
      { id: 1, name: 'Brewed coffee', mg: 95, oz: 8, countsAsWater: true, order: 0, note, source: 'manual' },
      { id: 2, name: 'Espresso shot', mg: 63, oz: null, countsAsWater: false, order: 1, note, source: 'manual' },
      { id: 3, name: 'Energy drink', mg: 160, oz: 16, countsAsWater: false, order: 2, note, source: 'manual' },
      { id: 4, name: 'Matcha', mg: 70, oz: 8, countsAsWater: true, order: 3, source: 'manual' }, // user-made, unused
    ]);
    await old.table('caffeineEntries').bulkAdd([
      { time: '2026-12-15T08:00:00-07:00', date: '2026-12-15', mg: 95, drinkId: 1, drinkName: 'Brewed coffee', oz: 8, countsAsWater: true, source: 'manual' },
      { time: '2026-12-16T07:00:00-07:00', date: '2026-12-16', mg: 120, drinkId: 1, drinkName: 'Brewed coffee', oz: 10, countsAsWater: true, source: 'manual' },
      { time: '2026-12-16T15:00:00-07:00', date: '2026-12-16', mg: 200, drinkId: null, drinkName: 'Caffeine pill / pre-workout', oz: null, countsAsWater: false, source: 'manual' },
    ]);
    await old.table('waterEntries').add({ time: '2026-12-16T09:00:00-07:00', date: '2026-12-16', oz: 16, source: 'manual' });
    await old.table('targets').bulkAdd([
      { kind: 'water', startDate: '2026-12-15', rampStart: '2026-12-15', startOz: 75, stepOz: 10, goalOz: 95, activeBonusOz: 15, activeMinutes: 45, source: 'manual' },
      { kind: 'caffeine', startDate: '2026-12-15', capMg: 190, cutoff: '14:00', source: 'manual' },
      { kind: 'caffeine', startDate: '2026-12-16', capMg: 150, cutoff: '13:00', source: 'manual' },
    ]);
    await old.table('settings').bulkPut([
      { key: 'water.bottles', value: [8, 16, 20, 32] },
      { key: 'logging.seeded', value: true },
      { key: 'coros.parserVersion', value: 3 },
    ]);
    old.close();

    const db = new HealthDB(name);
    const drinks = await listDrinks(db);
    expect(drinks.map((d) => d.name)).toEqual(['Brewed coffee', 'Caffeine pill / pre-workout', 'Matcha']);
    const coffee = drinks.find((d) => d.name === 'Brewed coffee')!;
    expect(coffee).toMatchObject({ mg: 120, oz: 10, countsAsWater: true, uses: 2, lastUsedAt: '2026-12-16T07:00:00-07:00' });
    expect(drinks.find((d) => d.name === 'Matcha')).toMatchObject({ mg: 70, uses: 0, lastUsedAt: '' });
    expect(await db.drinkPresets.count()).toBe(0);

    const entries = await caffeineOn(db, ['2026-12-15', '2026-12-16']);
    expect(entries).toHaveLength(3);
    expect(entries.filter((e) => e.drinkId === coffee.id)).toHaveLength(2);
    expect(await db.waterEntries.count()).toBe(1);

    const goals = await loadGoals(db);
    expect(goals.water).toHaveLength(1);
    expect(goals.water[0]).toMatchObject({ mode: 'ramp', startOz: 75, stepOz: 10, stepDay: 1, goalOz: 95, fixedOz: 95 });
    expect(goals.caffeine).toHaveLength(2);
    expect(goalOn(goals, 'caffeine', '2026-12-15').capMg).toBe(190);
    expect(goalOn(goals, 'caffeine', '2026-12-16').capMg).toBe(150);
    expect(goals.sleep[0]).toMatchObject({ targetMin: 450 });
    expect(waterGoal(goalOn(goals, 'water', '2026-12-21'), '2026-12-21', null).totalOz).toBe(85);

    expect(await db.settings.get('water.bottles')).toBeUndefined();
    expect(await db.settings.get('logging.seeded')).toBeUndefined();
    expect((await db.settings.get('coros.parserVersion'))?.value).toBe(3);
  });

  it('an unused seed is dropped even if the user edited it, a used one is kept', async () => {
    const name = `mig2-${Math.random()}`;
    const old = new Dexie(name);
    old.version(4).stores({ caffeineEntries: '++id, date, time', drinkPresets: '++id, order', targets: '++id, kind, startDate', settings: 'key', waterEntries: '++id, date, time' });
    await old.table('drinkPresets').bulkAdd([
      { id: 1, name: 'Espresso shot', mg: 75, oz: null, countsAsWater: false, order: 0, source: 'manual' },
      { id: 2, name: 'Energy drink', mg: 200, oz: 16, countsAsWater: false, order: 1, source: 'manual' },
    ]);
    await old.table('caffeineEntries').add({ time: '2026-12-16T07:00:00-07:00', date: '2026-12-16', mg: 200, drinkId: 2, drinkName: 'Energy drink', oz: 16, countsAsWater: false, source: 'manual' });
    old.close();
    const db = new HealthDB(name);
    expect((await listDrinks(db)).map((d) => d.name)).toEqual(['Energy drink']);
  });
});
