// Logging and editing on any past day (D70). Tests run in America/Denver (vite.config.ts).
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthDB, type NutrientGoal, type SupplementItem } from '../db';
import { hasManualData } from '../backup/backup';
import { hadLateCaffeine } from '../checkins/checkins';
import { foodDay, outsideWindow, overnightFast } from '../food/food';
import { dayNutrition } from '../food/panel';
import { ensureFood, loadFood, logFood, restoreLog, updateLog } from '../food/store';
import type { FoodData } from '../food/usda';
import { INITIAL_GOALS, loadGoals, saveGoal } from '../goals';
import { addCaffeine, addWater, caffeineOn, setDrinkLink, updateCaffeine, updateWater, waterOn } from '../logging/store';
import { caffeineDay, waterDay } from '../logging/summary';
import { loadLogs } from '../logging/useLogs';
import { dayText, defaultWhen, isRealDate, LATE_NIGHT_TIME, onDay, revealBy, viewDay, whenIso, whenProblem, whenText } from '../logging/when';
import { goBack, goTab, hrefFor, navigate, parseHash, setDay, tapTab } from '../router';
import { moveDoseLog, restoreMovedDoseLog, saveItem, setDoseLog } from '../supplements/store';
import { adherence } from '../supplements/supplements';
import { saveWeight, updateWeight } from '../weight/store';
import { db as appDb } from '../db';

const at = (hhmm: string, date: string) => `${date}T${hhmm}:00-07:00`;
const local = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min);

// ---------------------------------------------------------------- default date + time
describe('default date and time (D70)', () => {
  it('the day shown at the current time', () => {
    const now = local(2026, 12, 20, 9, 5);
    expect(defaultWhen(undefined, now)).toEqual({ date: '2026-12-20', time: '09:05', lateNight: false });
    expect(defaultWhen('2026-12-15', now)).toEqual({ date: '2026-12-15', time: '09:05', lateNight: false }); // a past day on the Food tab
  });

  it('no future day: a later date (or nonsense) means today', () => {
    const now = local(2026, 12, 20, 9, 5);
    expect(defaultWhen('2026-12-25', now).date).toBe('2026-12-20');
    expect(defaultWhen('2026-02-30', now).date).toBe('2026-12-20');
    expect(viewDay('2026-12-19', now)).toBe('2026-12-19');
    expect(viewDay('2026-12-20', now)).toBe('2026-12-20');
    expect(viewDay('2026-12-21', now)).toBe('2026-12-20');
    expect(viewDay(undefined, now)).toBe('2026-12-20');
    expect(isRealDate('2026-02-29')).toBe(false);
    expect(isRealDate('2028-02-29')).toBe(true);
  });

  it('midnight to 4 AM: yesterday at 23:59, flagged so the sheet says so', () => {
    expect(defaultWhen(undefined, local(2026, 12, 20, 0, 0))).toEqual({ date: '2026-12-19', time: LATE_NIGHT_TIME, lateNight: true });
    expect(defaultWhen(undefined, local(2026, 12, 20, 3, 59))).toEqual({ date: '2026-12-19', time: '23:59', lateNight: true });
    expect(defaultWhen(undefined, local(2026, 12, 20, 4, 0))).toEqual({ date: '2026-12-20', time: '04:00', lateNight: false });
    // Viewing yesterday on purpose: the same 23:59, no note needed.
    expect(defaultWhen('2026-12-19', local(2026, 12, 20, 1, 30))).toEqual({ date: '2026-12-19', time: '23:59', lateNight: false });
    // An older day keeps the clock time.
    expect(defaultWhen('2026-12-10', local(2026, 12, 20, 1, 30))).toEqual({ date: '2026-12-10', time: '01:30', lateNight: false });
    // New Year's night: the day before is in the old year.
    expect(defaultWhen(undefined, local(2027, 1, 1, 0, 30)).date).toBe('2026-12-31');
  });

  it('DST nights: yesterday 23:59 gets that date’s own offset', () => {
    // Spring forward (Mar 14 2027, 2 AM → 3 AM): 3:30 AM is still before 4.
    const spring = defaultWhen(undefined, local(2027, 3, 14, 3, 30));
    expect(spring).toMatchObject({ date: '2027-03-13', time: '23:59', lateNight: true });
    expect(whenIso(spring)).toBe('2027-03-13T23:59:00-07:00');
    expect(whenIso({ date: '2027-03-14', time: '12:00' })).toBe('2027-03-14T12:00:00-06:00');
    // Fall back (Nov 7 2027, 2 AM → 1 AM): 1:30 happens twice; either way it's yesterday 23:59 MDT.
    const fall = defaultWhen(undefined, local(2027, 11, 7, 1, 30));
    expect(whenIso(fall)).toBe('2027-11-06T23:59:00-06:00');
    expect(whenIso({ date: '2027-11-07', time: '12:00' })).toBe('2027-11-07T12:00:00-07:00');
  });

  it('no future dates or times', () => {
    const now = local(2026, 12, 20, 9, 5);
    expect(whenProblem({ date: '2026-12-20', time: '09:05' }, now)).toBeNull();
    expect(whenProblem({ date: '2026-12-19', time: '23:59' }, now)).toBeNull();
    expect(whenProblem({ date: '2026-12-20', time: '09:06' }, now)).toBe("That's later than now.");
    expect(whenProblem({ date: '2026-12-21', time: '08:00' }, now)).toBe("That's in the future.");
    expect(whenProblem({ date: '2026-12-20', time: '' }, now)).toBe('Pick a date and time.');
    expect(whenProblem({ date: '2026-13-01', time: '08:00' }, now)).toBe('Pick a date and time.');
  });

  it('words', () => {
    expect(dayText('2026-12-20', '2026-12-20')).toBe('Today');
    expect(dayText('2026-12-19', '2026-12-20')).toBe('Yesterday');
    expect(dayText('2026-12-18', '2026-12-20')).toBe('Fri, Dec 18');
    expect(dayText('2025-12-18', '2026-12-20')).toBe('Dec 18, 2025');
    expect(whenText({ date: '2026-12-19', time: '23:59' }, '2026-12-20')).toBe('Yesterday · 11:59 PM');
    expect(onDay('2026-12-20', '2026-12-20')).toBe('');
    expect(onDay('2026-12-19', '2026-12-20')).toBe(' · Yesterday');
  });
});

// ---------------------------------------------------------------- day switcher routing
function fakeBrowser(startHash: string) {
  const stack: { hash: string; state: unknown }[] = [{ hash: startHash, state: null }];
  let i = 0;
  const set = (url: string) => url.replace(/^[^#]*/, '');
  vi.stubGlobal('location', {
    get hash() {
      return stack[i].hash;
    },
  });
  vi.stubGlobal('history', {
    get state() {
      return stack[i].state;
    },
    pushState(state: unknown, _t: string, url: string) {
      stack.splice(i + 1);
      stack.push({ hash: set(url), state });
      i++;
    },
    replaceState(state: unknown, _t: string, url: string) {
      stack[i] = { hash: set(url), state };
    },
    back() {
      if (i > 0) i--;
    },
  });
  vi.stubGlobal('window', { dispatchEvent: vi.fn(), scrollTo: vi.fn() });
  return { stack, hash: () => stack[i].hash, depth: () => stack.length };
}

describe('Food day switcher routing (D70)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('/on/<date> parses and round-trips, on the tab and its sub-pages', () => {
    expect(parseHash('#/food/on/2026-12-18')).toEqual({ tab: 'food', day: '2026-12-18' });
    expect(parseHash('#/food/add/lunch/on/2026-12-18')).toEqual({ tab: 'food', page: { name: 'foodAdd', meal: 'lunch' }, day: '2026-12-18' });
    expect(parseHash('#/food/water/on/2026-12-18')).toEqual({ tab: 'food', page: { name: 'water' }, day: '2026-12-18' });
    expect(parseHash('#/food')).toEqual({ tab: 'food' });
    for (const h of ['#/food/on/2026-12-18', '#/food/add/lunch/on/2026-12-18', '#/food/estimate/on/2026-12-18', '#/food/caffeine/on/2026-12-01', '#/food'])
      expect(hrefFor(parseHash(h))).toBe(h);
    // A checkin's own date is not a day switch.
    expect(parseHash('#/health/checkin/night/2026-12-18')).toEqual({ tab: 'health', page: { name: 'checkin', kind: 'night', date: '2026-12-18' } });
  });

  it('switching days replaces the address (Back still leaves the tab); Back to today drops the day', () => {
    const b = fakeBrowser('#/food');
    setDay('2026-12-18');
    expect(b.hash()).toBe('#/food/on/2026-12-18');
    setDay('2026-12-17');
    expect(b.hash()).toBe('#/food/on/2026-12-17');
    expect(b.depth()).toBe(1);
    setDay(null); // "Back to today"
    expect(b.hash()).toBe('#/food');
  });

  it("sub-pages opened from a past day keep it; back returns to that day; other tabs open on today", () => {
    const b = fakeBrowser('#/food/on/2026-12-18');
    navigate({ name: 'foodAdd', meal: 'dinner' });
    expect(b.hash()).toBe('#/food/add/dinner/on/2026-12-18');
    navigate({ name: 'estimate', meal: 'dinner' });
    expect(b.hash()).toBe('#/food/estimate/dinner/on/2026-12-18');
    goBack();
    goBack();
    expect(b.hash()).toBe('#/food/on/2026-12-18');
    navigate({ name: 'water' });
    expect(tapTab('food')).toBe('top'); // active tab from a sub-page: its top page, same day
    expect(b.hash()).toBe('#/food/on/2026-12-18');
    goTab('today');
    expect(b.hash()).toBe('#/today');
    goTab('food');
    expect(b.hash()).toBe('#/food');
    navigate({ name: 'weight' }, 'health');
    expect(b.hash()).toBe('#/health/weight');
  });

  it('back from a deep-linked sub-page goes to that day', () => {
    const b = fakeBrowser('#/food/add/lunch/on/2026-12-18');
    goBack();
    expect(b.hash()).toBe('#/food/on/2026-12-18');
  });
});

// ---------------------------------------------------------------- moving entries across days
const oats: FoodData = {
  name: 'Oats',
  brand: null,
  kind: 'custom',
  fdcId: null,
  usdaDataType: null,
  basis: 'perServing',
  servingGrams: 40,
  nutrients: { energy_kcal: 150, carbs: 60, fiber: 4, vitamin_c: 1500 },
  portions: [{ label: '1 bowl', grams: 40, servings: 1 }],
  barcode: null,
  source: 'manual',
};
const BOWL = oats.portions[0];

let db: HealthDB;
beforeEach(() => {
  db = new HealthDB(`past-${Math.random()}`);
});

const logsOn = async (dates: string[]) => db.foodLogs.where('date').anyOf(dates).toArray();

describe('moving food entries re-files them (D70)', () => {
  it('logging on a past day lands on that day', async () => {
    const r = await logFood(db, { food: oats, portion: BOWL, amount: 1, meal: 'lunch', at: at('12:00', '2026-12-16') });
    expect((await db.foodLogs.get(r.logId))!.date).toBe('2026-12-16');
    const d = await loadFood(db, local(2026, 12, 20, 9), '2026-12-16');
    expect(d.day).toBe('2026-12-16');
    expect(d.logs.map((l) => l.date)).toEqual(['2026-12-16']);
    expect((await loadFood(db, local(2026, 12, 20, 9), '2026-12-25')).day).toBe('2026-12-20'); // no future days
  });

  it('per-meal and per-day carb goals (versions by date) follow the entry', async () => {
    // From Dec 17 the per-day carbs goal is ≤ 50 g (Dec 16 keeps the starting 150 g).
    await loadGoals(db);
    const v: NutrientGoal = { goalId: 'carbs-day', startDate: '2026-12-17', key: 'carbs', period: 'day', type: 'max', min: null, max: 50, ended: false, source: 'manual', createdAt: at('08:00', '2026-12-17') };
    await db.nutrientGoals.add(v);
    const goals = await loadGoals(db);
    const r = await logFood(db, { food: oats, portion: BOWL, amount: 1, meal: 'lunch', at: at('12:00', '2026-12-17') });

    let logs = await logsOn(['2026-12-16', '2026-12-17']);
    let d17 = foodDay('2026-12-17', logs, goals);
    expect(d17.meals.lunch.goals.find((p) => p.goal.goalId === 'carbs-meal')!.status).toBe('over'); // 60 > 50 a meal
    expect(d17.dayGoals.find((p) => p.goal.goalId === 'carbs-day')).toMatchObject({ value: 60, status: 'over' });

    const log = (await db.foodLogs.get(r.logId))!;
    await updateLog(db, r.logId, { at: at('19:00', '2026-12-16'), meal: 'dinner' });
    logs = await logsOn(['2026-12-16', '2026-12-17']);
    d17 = foodDay('2026-12-17', logs, goals);
    const d16 = foodDay('2026-12-16', logs, goals);
    expect(d17.totals.carbs).toBeUndefined();
    expect(d17.dayGoals.find((p) => p.goal.goalId === 'carbs-day')!.value).toBeNull();
    expect(d16.meals.dinner.logs).toHaveLength(1);
    expect(d16.meals.dinner.goals.find((p) => p.goal.goalId === 'carbs-meal')!.status).toBe('over');
    expect(d16.dayGoals.find((p) => p.goal.goalId === 'carbs-day')).toMatchObject({ value: 60, status: 'ok' }); // Dec 16's goal: 150 g

    await restoreLog(db, { log }); // Undo puts it back on its old day
    expect((await db.foodLogs.get(r.logId))!).toMatchObject({ date: '2026-12-17', meal: 'lunch' });
  });

  it('eating window and overnight fast use the entry’s own day', async () => {
    await loadGoals(db); // the starting versions (window off)
    await saveGoal(db, { ...INITIAL_GOALS.eatingWindow, enabled: true }, '2026-12-17'); // on from Dec 17
    const goals = await loadGoals(db);
    const a = await logFood(db, { food: oats, portion: BOWL, amount: 1, meal: 'breakfast', at: at('08:00', '2026-12-17') });
    await logFood(db, { food: oats, portion: BOWL, amount: 1, meal: 'dinner', at: at('18:00', '2026-12-16') });
    let log = (await db.foodLogs.get(a.logId))!;
    expect(outsideWindow(goals, log)).toBe(true);
    expect(overnightFast(await logsOn(['2026-12-16', '2026-12-17']), '2026-12-17', local(2026, 12, 20, 9))).toEqual({ minutes: 14 * 60, ongoing: false });

    await updateLog(db, a.logId, { at: at('08:00', '2026-12-16') });
    log = (await db.foodLogs.get(a.logId))!;
    expect(log.date).toBe('2026-12-16');
    expect(outsideWindow(goals, log)).toBe(false); // the window was off on Dec 16
    // Dec 17 now has nothing: a past day shows no fast at all (not "so far").
    expect(overnightFast(await logsOn(['2026-12-16', '2026-12-17']), '2026-12-17', local(2026, 12, 20, 9))).toBeNull();
    // Today with nothing yet: still the fast so far.
    expect(overnightFast([{ date: '2026-12-19', at: at('20:00', '2026-12-19') }], '2026-12-20', local(2026, 12, 20, 9))).toEqual({ minutes: 13 * 60, ongoing: true });
  });

  it('upper limits are per day', async () => {
    const a = await logFood(db, { food: oats, portion: BOWL, amount: 1, meal: 'lunch', at: at('12:00', '2026-12-17') });
    await logFood(db, { food: oats, portion: BOWL, amount: 1, meal: 'dinner', at: at('18:00', '2026-12-17') });
    const above = async (date: string) => dayNutrition(await logsOn([date]), [], [], date, { includeSupplements: true }).aboveUpper.map((r) => r.key);
    expect(await above('2026-12-17')).toEqual(['vitamin_c']); // 3,000 > 2,000 mg
    await updateLog(db, a.logId, { at: at('12:00', '2026-12-16') });
    expect(await above('2026-12-17')).toEqual([]);
    expect(await above('2026-12-16')).toEqual([]);
  });
});

describe('moving water and caffeine (D70)', () => {
  it('water: totals and the active-day bonus are per day', async () => {
    const goals = await loadGoals(db);
    await db.dailyMetrics.bulkPut([
      { date: '2026-12-16', exerciseMin: 60, source: 'COROS' },
      { date: '2026-12-17', exerciseMin: 0, source: 'COROS' },
    ] as never);
    const id = await addWater(db, 50, at('10:00', '2026-12-17'));
    const day = async (date: string) => {
      const [w, c] = await Promise.all([waterOn(db, [date]), caffeineOn(db, [date])]);
      return waterDay(date, w, c, goals, (await db.dailyMetrics.get(date))?.exerciseMin);
    };
    expect((await day('2026-12-17')).totalOz).toBe(50);
    await updateWater(db, id, 50, at('10:00', '2026-12-16'));
    expect((await day('2026-12-17')).totalOz).toBe(0);
    const d16 = await day('2026-12-16');
    expect(d16.totalOz).toBe(50);
    expect(d16.goal.bonusOz).toBe(15);
    expect((await day('2026-12-17')).goal.bonusOz).toBe(0);
  });

  it('caffeine: totals, the Late tag and the night check-in suggestion follow the entry (cutoff version by date)', async () => {
    await loadGoals(db);
    await saveGoal(db, { ...INITIAL_GOALS.caffeine, cutoff: '16:00' }, '2026-12-17'); // later cutoff from Dec 17
    const goals = await loadGoals(db);
    const id = await addCaffeine(db, { drinkName: 'Cold brew', mg: 150, oz: 12, countsAsWater: true, time: at('15:00', '2026-12-17') });
    const c = async (date: string) => caffeineDay(date, await caffeineOn(db, [date]), goals);
    expect(await c('2026-12-17')).toMatchObject({ totalMg: 150, late: false });
    expect(hadLateCaffeine('2026-12-17', await caffeineOn(db, ['2026-12-17']), goals)).toBe(false);

    await updateCaffeine(db, id, 150, at('15:00', '2026-12-16'));
    expect(await c('2026-12-17')).toMatchObject({ totalMg: 0, late: false });
    expect(await c('2026-12-16')).toMatchObject({ totalMg: 150, late: true }); // 2 PM cutoff that day
    expect(hadLateCaffeine('2026-12-16', await caffeineOn(db, ['2026-12-16']), goals)).toBe(true);
    // A drink that counts as water moves its water too.
    const w16 = waterDay('2026-12-16', [], await caffeineOn(db, ['2026-12-16']), goals, 0);
    expect(w16.totalOz).toBe(12);
  });

  it('a linked drink pair moves together, either way', async () => {
    const foodId = await ensureFood(db, { ...oats, name: 'Celsius', nutrients: { energy_kcal: 10, carbs: 2, caffeine: 200 }, portions: [{ label: '1 can', grams: 473, servings: 1 }] });
    await addCaffeine(db, { drinkName: 'Celsius', mg: 200, oz: null, countsAsWater: false, time: at('08:00', '2026-12-10') });
    const drinkId = (await db.drinks.toArray())[0].id!;
    await setDrinkLink(db, drinkId, { foodId, portionLabel: '1 can', amount: 1, mg: 200 });
    const id = await addCaffeine(db, { drinkName: 'Celsius', mg: 200, oz: null, countsAsWater: false, time: at('12:30', '2026-12-17') });
    const logId = (await db.caffeineEntries.get(id))!.foodLogId!;

    // From the caffeine side.
    await updateCaffeine(db, id, 200, at('12:30', '2026-12-16'));
    expect((await db.caffeineEntries.get(id))!.date).toBe('2026-12-16');
    expect((await db.foodLogs.get(logId))!).toMatchObject({ date: '2026-12-16', at: at('12:30', '2026-12-16'), meal: 'lunch' });
    expect(foodDay('2026-12-17', await logsOn(['2026-12-17']), await loadGoals(db)).totals.energy_kcal).toBeUndefined();
    expect(foodDay('2026-12-16', await logsOn(['2026-12-16']), await loadGoals(db)).totals.energy_kcal).toBe(10);

    // From the food side.
    await updateLog(db, logId, { at: at('19:00', '2026-12-15'), meal: 'dinner' });
    expect((await db.caffeineEntries.get(id))!).toMatchObject({ date: '2026-12-15', time: at('19:00', '2026-12-15'), mg: 200 });
    expect((await caffeineOn(db, ['2026-12-16'])).length).toBe(0);
  });

  it('loadLogs loads the day shown even when it is older than 14 days', async () => {
    await addWater(appDb, 20, at('09:00', '2026-11-01'));
    const d = await loadLogs(local(2026, 12, 20, 9), '2026-11-01');
    expect(d.day).toBe('2026-11-01');
    expect(d.today).toBe('2026-12-20');
    expect(d.water.filter((w) => w.date === '2026-11-01').map((w) => w.oz)).toContain(20);
    expect((await loadLogs(local(2026, 12, 20, 9), '2027-01-01')).day).toBe('2026-12-20');
  });
});

describe('moving supplement logs and weigh-ins (D70)', () => {
  const fishOil: Omit<SupplementItem, 'id'> = {
    name: 'Fish oil',
    brand: '',
    kind: 'supplement',
    strength: '',
    unit: 'cap',
    startDate: '2026-12-01',
    stopDate: null,
    onHand: 10,
    refillAlertDays: 7,
    notes: '',
    ingredients: [],
    taperAsked: null,
    source: 'manual',
    createdAt: '',
    updatedAt: '',
  } as unknown as Omit<SupplementItem, 'id'>;

  it('a dose log re-files to the new day: adherence follows, on hand stays, conflicts refused, Undo', async () => {
    const id = await saveItem(db, fishOil, {
      effectiveFrom: '2026-12-01',
      doses: [{ id: 'a', label: 'With breakfast', time: '08:00', amount: 2, weekdays: 'daily', asNeeded: false }],
      taper: null,
    });
    await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 2 }, 'taken', local(2026, 12, 16, 8));
    expect((await db.supplementItems.get(id))!.onHand).toBe(8);
    const ctx = { items: await db.supplementItems.toArray(), schedules: await db.supplementSchedules.toArray() };
    const adh = async () => adherence(ctx, await db.supplementLogs.toArray(), '2026-12-15', '2026-12-16', '2026-12-20', id);
    expect(await adh()).toMatchObject({ taken: 1, missed: 1 });

    const res = await moveDoseLog(db, '2026-12-16', id, 'a', { date: '2026-12-15', time: '21:30' });
    expect('before' in res).toBe(true);
    const [log] = await db.supplementLogs.toArray();
    expect(log).toMatchObject({ date: '2026-12-15', at: at('21:30', '2026-12-15'), status: 'taken', amount: 2 });
    expect((await db.supplementItems.get(id))!.onHand).toBe(8);
    expect(await adh()).toMatchObject({ taken: 1, missed: 1 }); // now Dec 15 taken, Dec 16 missed
    const dates = (await db.supplementLogs.toArray()).map((l) => l.date);
    expect(dates).toEqual(['2026-12-15']);

    // That day already has this dose: refused, nothing changes.
    await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 2 }, 'skipped');
    expect(await moveDoseLog(db, '2026-12-15', id, 'a', { date: '2026-12-16', time: '08:00' })).toEqual({ error: 'That day already has this dose logged.' });
    // Same day, new time.
    const same = await moveDoseLog(db, '2026-12-15', id, 'a', { date: '2026-12-15', time: '07:00' });
    expect('before' in same).toBe(true);
    // Undo of the time change: 21:30 on Dec 15 again.
    if ('before' in same) await restoreMovedDoseLog(db, same.before);
    expect((await db.supplementLogs.where('date').equals('2026-12-15').first())!.at).toBe(at('21:30', '2026-12-15'));
    expect(await moveDoseLog(db, '2026-12-14', id, 'a', { date: '2026-12-15', time: '08:00' })).toEqual({ error: 'This dose is no longer logged.' });
  });

  it('a weigh-in keeps the picked time, and moving it moves its date', async () => {
    const id = await saveWeight(db, '2026-12-16', 190.4, local(2026, 12, 20, 9), '06:45');
    expect((await db.weights.get(id))!).toMatchObject({ date: '2026-12-16', time: at('06:45', '2026-12-16') });
    await updateWeight(db, id, '2026-12-15', 190.4, local(2026, 12, 20, 9), '07:10');
    expect((await db.weights.get(id))!).toMatchObject({ date: '2026-12-15', time: at('07:10', '2026-12-15') });
    // Without a time: as before (that date at the current clock time).
    await updateWeight(db, id, '2026-12-14', 190.4, local(2026, 12, 20, 9, 12));
    expect((await db.weights.get(id))!.time).toBe(at('09:12', '2026-12-14'));
  });

  it('past-day entries count as hand-logged data for the backup reminder', async () => {
    expect(await hasManualData(db)).toBe(false);
    await addWater(db, 8, at('22:00', '2026-11-30'));
    expect(await hasManualData(db)).toBe(true);
  });
});

describe('When row opening inside a sheet (revealBy)', () => {
  it('does not scroll when the opened controls already fit', () => {
    expect(revealBy(100, 800, 400, 600)).toBe(0);
    expect(revealBy(100, 800, 400, 788)).toBe(0);
  });
  it('scrolls down just enough to show them, with a margin', () => {
    expect(revealBy(100, 800, 600, 850)).toBe(62);
  });
  it('never pushes the top of the controls out of view', () => {
    expect(revealBy(100, 400, 200, 900)).toBe(88);
    expect(revealBy(100, 400, 105, 900)).toBe(0);
  });
});
