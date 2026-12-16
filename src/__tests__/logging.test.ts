import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, type CaffeineEntry, type SleepNight, type WaterTarget } from '../db';
import { activeAt, anyLate, bedtimeOn, capStatus, isLate, lastTime, totalMg, usualBedtimeMinutes } from '../logging/caffeine';
import { atLocal, dayOf, mondayOnOrBefore } from '../logging/day';
import {
  addCaffeine,
  addDrink,
  addWater,
  caffeineOn,
  ensureDefaults,
  getBottles,
  listDrinks,
  moveDrink,
  saveDrink,
  saveTarget,
  updateWater,
  waterOn,
  waterTargets,
  waterTotal,
} from '../logging/store';
import { caffeineDay, waterDay } from '../logging/summary';
import { DEFAULT_WATER, targetFor, waterGoal } from '../logging/targets';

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

describe('water target ramp', () => {
  it('75 the week of 12-15, 85 on 12-22, 95 from 12-29, stays at 95', () => {
    const t = DEFAULT_WATER;
    expect(waterGoal(t, '2026-12-15', null).totalOz).toBe(75);
    expect(waterGoal(t, '2026-12-20', null).totalOz).toBe(75); // Sunday, same week
    expect(waterGoal(t, '2026-12-21', null).totalOz).toBe(85); // Monday
    expect(waterGoal(t, '2026-12-22', null).totalOz).toBe(85);
    expect(waterGoal(t, '2026-12-28', null).totalOz).toBe(95); // Monday
    expect(waterGoal(t, '2026-12-29', null).totalOz).toBe(95);
    expect(waterGoal(t, '2027-01-05', null).totalOz).toBe(95);
    expect(waterGoal(t, '2027-06-01', null).totalOz).toBe(95);
    expect(waterGoal(t, '2026-12-10', null).totalOz).toBe(75); // before the start
  });

  it('Monday of a week', () => {
    expect(mondayOnOrBefore('2026-12-15')).toBe('2026-12-14');
    expect(mondayOnOrBefore('2026-12-21')).toBe('2026-12-21');
    expect(mondayOnOrBefore('2026-12-20')).toBe('2026-12-14');
  });

  it('+15 oz on days with ≥ 45 COROS exercise minutes', () => {
    expect(waterGoal(DEFAULT_WATER, '2026-12-15', 45)).toEqual({ baseOz: 75, bonusOz: 15, totalOz: 90 });
    expect(waterGoal(DEFAULT_WATER, '2026-12-15', 44).bonusOz).toBe(0);
    expect(waterGoal(DEFAULT_WATER, '2026-12-29', 90).totalOz).toBe(110);
    expect(waterGoal(DEFAULT_WATER, '2026-12-15', null).bonusOz).toBe(0);
  });

  it('uses the target version in effect on each date', () => {
    const v1: WaterTarget = { ...DEFAULT_WATER, id: 1 };
    const v2: WaterTarget = { ...DEFAULT_WATER, id: 2, startDate: '2027-01-10', goalOz: 100, startOz: 100 };
    expect(targetFor([v2, v1], '2027-01-09')?.id).toBe(1);
    expect(targetFor([v2, v1], '2027-01-10')?.id).toBe(2);
    expect(targetFor([v2, v1], '2026-01-01')?.id).toBe(1); // before any version → the first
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
    const d = caffeineDay('2026-12-16', [...entries, caf('2026-12-15T20:00:00-07:00', 100)], []);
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

describe('stored logs', () => {
  let db: HealthDB;
  beforeEach(async () => {
    db = new HealthDB(`log-${Math.random()}`);
    await ensureDefaults(db);
  });

  it('seeds three example drinks, bottles and targets once', async () => {
    await ensureDefaults(db);
    const drinks = await listDrinks(db);
    expect(drinks.map((d) => [d.name, d.mg, d.oz])).toEqual([
      ['Brewed coffee', 95, 8],
      ['Espresso shot', 63, null],
      ['Energy drink', 160, 16],
    ]);
    expect(drinks.every((d) => d.note === 'edit to match your label')).toBe(true);
    expect(await getBottles(db)).toEqual([8, 16, 20, 32]);
    expect(await db.targets.count()).toBe(2);
  });

  it('a drink that counts as water adds to the water total; source is manual', async () => {
    const [coffee] = await listDrinks(db);
    await addDrink(db, coffee, '2026-12-16T08:00:00-07:00');
    await addWater(db, 16, '2026-12-16T09:00:00-07:00');
    await addWater(db, 20, '2026-12-16T23:59:00-07:00');
    await addWater(db, 32, '2026-12-17T00:00:00-07:00'); // next day
    const water = await waterOn(db, ['2026-12-16']);
    const caffeine = await caffeineOn(db, ['2026-12-16']);
    expect(waterTotal('2026-12-16', water, caffeine)).toBe(8 + 16 + 20);
    expect([...water, ...caffeine].every((e) => e.source === 'manual')).toBe(true);
    const day = waterDay('2026-12-16', water, caffeine, await waterTargets(db), 50);
    expect(day.goal).toEqual({ baseOz: 75, bonusOz: 15, totalOz: 90 });
  });

  it('editing an entry time moves it to the right day', async () => {
    const id = await addWater(db, 8, '2026-12-16T23:30:00-07:00');
    await updateWater(db, id, 10, '2026-12-17T00:15:00-07:00');
    const e = await db.waterEntries.get(id);
    expect(e).toMatchObject({ oz: 10, date: '2026-12-17' });
  });

  it('a pill-style entry with just mg', async () => {
    await addCaffeine(db, { mg: 200, drinkName: 'Caffeine pill / pre-workout' }, '2026-12-16T06:00:00-07:00');
    const [e] = await caffeineOn(db, ['2026-12-16']);
    expect(e).toMatchObject({ mg: 200, oz: null, countsAsWater: false, drinkId: null });
  });

  it('editing a drink clears its example note; reordering works', async () => {
    const drinks = await listDrinks(db);
    await saveDrink(db, { ...drinks[0], mg: 120 });
    await moveDrink(db, drinks[2].id!, -1);
    const after = await listDrinks(db);
    expect(after.map((d) => d.name)).toEqual(['Brewed coffee', 'Energy drink', 'Espresso shot']);
    expect(after[0]).toMatchObject({ mg: 120 });
    expect(after[0].note).toBeUndefined();
  });

  it('saving a target adds a version starting today (same-day saves update it)', async () => {
    const base = { ...DEFAULT_WATER };
    await saveTarget(db, { ...base, goalOz: 100 }, '2027-01-10');
    await saveTarget(db, { ...base, goalOz: 110 }, '2027-01-10');
    const versions = await waterTargets(db);
    expect(versions).toHaveLength(2);
    expect(targetFor(versions, '2027-01-09')?.goalOz).toBe(95);
    expect(targetFor(versions, '2027-01-10')?.goalOz).toBe(110);
  });
});
