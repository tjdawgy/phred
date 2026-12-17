import 'fake-indexeddb/auto';
import { isoWithOffset } from '../util/time';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { DB_VERSION, HealthDB, STORES, type Dose, type SupplementItem, type SupplementLog, type SupplementSchedule, type Taper } from '../db';
import { BACKUP_FORMAT, backupToJson, createBackup, hasManualData, migrateBackup, parseBackup, previewRows, restoreRows, type BackupFile } from '../backup/backup';
import { allCsvFiles, supplementLogCsv, supplementsCsv } from '../backup/csv';
import { checkinStatusText } from '../checkins/checkins';
import {
  deleteImpact,
  deleteItem,
  loadSupplements,
  refillItem,
  restoreDeletedItem,
  restoreDoseLog,
  restoreDoseLogAt,
  saveItem,
  setDoseLog,
  setDoseLogTime,
  stopItem,
  takeAll,
  undoTakeAll,
  type ItemInput,
} from '../supplements/store';
import {
  addDays,
  adherence,
  amountText,
  daySummary,
  daysLeft,
  doseGroups,
  dueOn,
  groupIsLate,
  isTaperDay,
  lastWeekStart,
  refillState,
  repeatWeek,
  scheduleSummary,
  shouldAskStopReplaced,
  taperKey,
  taperStatusText,
  taperWeekdays,
  taperWeekIndex,
  weekdayOf,
  type SupplementCtx,
} from '../supplements/supplements';

// Tests run in America/Denver (vite.config.ts).

const item = (id: number, name: string, extra: Partial<SupplementItem> = {}): SupplementItem => ({
  id,
  name,
  brand: '',
  kind: 'supplement',
  strength: '',
  unit: 'cap',
  startDate: '2026-12-01',
  stopDate: null,
  onHand: null,
  refillAlertDays: 7,
  notes: '',
  ingredients: [],
  source: 'manual',
  createdAt: '',
  updatedAt: '',
  ...extra,
});

const dose = (id: string, extra: Partial<Dose> = {}): Dose => ({
  id,
  label: 'With breakfast',
  time: '08:00',
  amount: 1,
  weekdays: 'daily',
  asNeeded: false,
  ...extra,
});

let sid = 1;
const sched = (itemId: number, effectiveFrom: string, doses: Dose[], taper: Taper | null = null): SupplementSchedule => ({
  id: sid++,
  itemId,
  effectiveFrom,
  doses,
  taper,
  source: 'manual',
  createdAt: '',
});

const log = (date: string, itemId: number, doseId: string, status: 'taken' | 'skipped', amount = 1): SupplementLog => ({
  date,
  itemId,
  doseId,
  status,
  amount,
  at: `${date}T08:05:00-07:00`,
  source: 'manual',
});

/** Names of the items due on a date. */
const dueNames = (ctx: SupplementCtx, date: string) => [...new Set(dueOn(ctx, date).map((d) => d.item.name))];

// ---- what's due
describe("what's due on a date", () => {
  it('start and stop dates (stop = first day not taken); a future start', () => {
    const ctx: SupplementCtx = {
      items: [item(1, 'Fish oil', { startDate: '2026-12-10', stopDate: '2026-12-20' }), item(2, 'Vitamin D', { startDate: '2027-02-15' })],
      schedules: [sched(1, '2026-12-10', [dose('a')]), sched(2, '2027-02-15', [dose('b')])],
    };
    expect(dueNames(ctx, '2026-12-09')).toEqual([]);
    expect(dueNames(ctx, '2026-12-10')).toEqual(['Fish oil']);
    expect(dueNames(ctx, '2026-12-19')).toEqual(['Fish oil']);
    expect(dueNames(ctx, '2026-12-20')).toEqual([]);
    expect(dueNames(ctx, '2027-02-14')).toEqual([]);
    expect(dueNames(ctx, '2027-02-15')).toEqual(['Vitamin D']);
  });

  it('weekday doses (0 = Sun … 6 = Sat)', () => {
    expect(weekdayOf('2026-12-21')).toBe(1); // Monday
    const ctx: SupplementCtx = {
      items: [item(1, 'B12')],
      schedules: [sched(1, '2026-12-01', [dose('mwf', { weekdays: [1, 3, 5] }), dose('sun', { weekdays: [0], label: 'Bedtime', time: '21:30' })])],
    };
    const ids = (date: string) => dueOn(ctx, date).map((d) => d.dose.id);
    expect(ids('2026-12-14')).toEqual(['mwf']); // Mon
    expect(ids('2026-12-15')).toEqual([]); // Tue
    expect(ids('2026-12-18')).toEqual(['mwf']); // Fri
    expect(ids('2026-12-20')).toEqual(['sun']); // Sun
  });

  it('schedule versions changing mid-history: past dates keep the old schedule', () => {
    const ctx: SupplementCtx = {
      items: [item(1, 'Magnesium')],
      schedules: [
        sched(1, '2026-12-01', [dose('am', { amount: 1 })]),
        sched(1, '2026-12-10', [dose('am', { amount: 2, weekdays: [1] }), dose('pm', { label: 'Bedtime', time: '21:00' })]),
      ],
    };
    expect(dueOn(ctx, '2026-11-30')).toEqual([]); // before the first version: nothing
    expect(dueOn(ctx, '2026-12-05').map((d) => [d.dose.id, d.dose.amount])).toEqual([['am', 1]]); // Sat, v1 daily
    expect(dueOn(ctx, '2026-12-12').map((d) => d.dose.id)).toEqual(['pm']); // Sat, v2: am only Mondays
    expect(dueOn(ctx, '2026-12-14').map((d) => [d.dose.id, d.dose.amount])).toEqual([['am', 2], ['pm', 1]]);
  });

  it('groups by label in time order; late (amber) only today after its time', () => {
    const ctx: SupplementCtx = {
      items: [item(1, 'Zinc'), item(2, 'Fish oil'), item(3, 'Melatonin')],
      schedules: [
        sched(1, '2026-12-01', [dose('z', { label: 'With dinner', time: '18:00' })]),
        sched(2, '2026-12-01', [dose('f', { label: 'with breakfast', time: '08:30' }), dose('f2', { label: 'With dinner', time: '18:30' })]),
        sched(3, '2026-12-01', [dose('m', { label: 'As needed', time: '', asNeeded: true })]),
      ],
    };
    const groups = doseGroups(ctx, [log('2026-12-16', 2, 'f', 'taken')], '2026-12-16', '2026-12-16');
    expect(groups.map((g) => [g.label, g.time, g.rows.map((r) => `${r.item.name}:${r.status}`)])).toEqual([
      ['with breakfast', '08:30', ['Fish oil:taken']],
      ['With dinner', '18:00', ['Zinc:pending', 'Fish oil:pending']],
      ['As needed', '', ['Melatonin:pending']],
    ]);
    expect(groupIsLate(groups[0], '2026-12-16', '2026-12-16', '09:00')).toBe(false); // all taken
    expect(groupIsLate(groups[1], '2026-12-16', '2026-12-16', '17:59')).toBe(false);
    expect(groupIsLate(groups[1], '2026-12-16', '2026-12-16', '18:00')).toBe(true);
    expect(groupIsLate(groups[2], '2026-12-16', '2026-12-16', '23:00')).toBe(false); // as needed
    expect(daySummary(groups)).toMatchObject({ taken: 1, total: 3 });
    expect(daySummary(groups).next?.label).toBe('With dinner');
    // a past day: unlogged doses are missed (as-needed never)
    const past = doseGroups(ctx, [], '2026-12-15', '2026-12-16');
    expect(past.flatMap((g) => g.rows.map((r) => r.status))).toEqual(['missed', 'missed', 'missed', 'pending']);
  });
});

// ---- tapers
// The real Betaine taper, starting Mon 2026-12-21. Replaces Prilosec (daily) on taper days.
const SUN = 0, MON = 1, TUE = 2, WED = 3, FRI = 5, SAT = 6;
const REAL_WEEKS = [
  [MON],
  [MON, FRI],
  [MON, FRI, SUN],
  [MON, WED, FRI, SUN],
  [MON, WED, FRI, SAT, SUN],
  [SUN, MON, TUE, WED, FRI, SAT], // all but Thu
  [0, 1, 2, 3, 4, 5, 6],
];
const BETAINE: Taper = { startDate: '2026-12-21', weeks: REAL_WEEKS, replacesItemId: 1 };
const taperCtx = (taper = BETAINE, betaineStop: string | null = null): SupplementCtx => ({
  items: [item(1, 'Prilosec', { kind: 'med' }), item(2, 'Betaine', { startDate: '2026-12-21', stopDate: betaineStop })],
  schedules: [
    sched(1, '2026-12-01', [dose('p', { label: 'Before breakfast', time: '07:00' })]),
    sched(2, '2026-12-21', [dose('b', { label: 'With dinner', time: '18:00' })], taper),
  ],
});

describe('tapers', () => {
  it('week index from the start date; after the last week the last set continues', () => {
    expect(taperWeekIndex(BETAINE, '2026-12-20')).toBeNull();
    expect(taperWeekIndex(BETAINE, '2026-12-21')).toBe(0);
    expect(taperWeekIndex(BETAINE, '2026-12-27')).toBe(0);
    expect(taperWeekIndex(BETAINE, '2026-12-28')).toBe(1);
    expect(taperWeekIndex(BETAINE, '2027-02-01')).toBe(6);
    expect(taperWeekIndex(BETAINE, '2027-03-01')).toBe(10);
    expect(taperWeekdays(BETAINE, '2027-03-04')).toEqual(REAL_WEEKS[6]);
    expect(isTaperDay(BETAINE, '2027-03-04')).toBe(true);
    expect(lastWeekStart(BETAINE)).toBe('2027-02-01');
  });

  it('the real schedule: Betaine on taper days, Prilosec only on the others', () => {
    const ctx = taperCtx();
    const betaineDays: number[] = [];
    for (let w = 0; w < 7; w++) {
      let count = 0;
      for (let d = 0; d < 7; d++) {
        const date = addDays('2026-12-21', w * 7 + d);
        const names = dueNames(ctx, date);
        expect(names.length, date).toBe(1); // exactly one of the two, every day
        if (names[0] === 'Betaine') count++;
      }
      betaineDays.push(count);
    }
    expect(betaineDays).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(dueNames(ctx, '2026-12-20')).toEqual(['Prilosec']); // before the taper
    expect(dueNames(ctx, '2026-12-21')).toEqual(['Betaine']); // wk1 Mon
    expect(dueNames(ctx, '2026-12-22')).toEqual(['Prilosec']);
    expect(dueNames(ctx, '2027-01-01')).toEqual(['Betaine']); // wk2 Fri
    expect(dueNames(ctx, '2027-01-03')).toEqual(['Prilosec']); // wk2 Sun
    expect(dueNames(ctx, '2027-01-10')).toEqual(['Betaine']); // wk3 Sun
    expect(dueNames(ctx, '2027-01-28')).toEqual(['Prilosec']); // wk6 Thu
    expect(dueNames(ctx, '2027-02-04')).toEqual(['Betaine']); // wk7 Thu
    expect(dueNames(ctx, '2027-03-11')).toEqual(['Betaine']); // after the last week: every day continues
  });

  it('status text and the one-time "stop the replaced item?" question', () => {
    const ctx = taperCtx();
    const [prilosec, betaine] = ctx.items;
    expect(taperStatusText(BETAINE, betaine, prilosec, '2026-12-18')).toBe('Taper starts Dec 21');
    expect(taperStatusText(BETAINE, betaine, prilosec, '2027-01-06')).toBe('Week 3 of 7 · Prilosec today');
    expect(taperStatusText(BETAINE, betaine, prilosec, '2027-01-08')).toBe('Week 3 of 7 · Betaine today');
    expect(taperStatusText(BETAINE, betaine, null, '2027-01-06')).toBe('Week 3 of 7 · No Betaine today');
    expect(taperStatusText(BETAINE, betaine, prilosec, '2027-02-10')).toBe('After week 7 · Betaine today');
    expect(shouldAskStopReplaced(ctx, betaine, '2027-01-31')).toBeNull();
    expect(shouldAskStopReplaced(ctx, betaine, '2027-02-01')?.name).toBe('Prilosec');
    const asked = { ...ctx, items: [prilosec, { ...betaine, taperAsked: taperKey(BETAINE) }] };
    expect(shouldAskStopReplaced(asked, asked.items[1], '2027-02-02')).toBeNull();
    const stopped = { ...ctx, items: [{ ...prilosec, stopDate: '2027-02-01' }, betaine] };
    expect(shouldAskStopReplaced(stopped, betaine, '2027-02-02')).toBeNull();
  });

  it('"Repeat this week" inserts a copy after the current week; past weeks are unchanged', () => {
    const today = '2027-01-06'; // week 3
    const repeated = repeatWeek(BETAINE, today);
    expect(repeated.weeks).toHaveLength(8);
    expect(repeated.weeks.slice(0, 3)).toEqual(REAL_WEEKS.slice(0, 3));
    expect(repeated.weeks[3]).toEqual(REAL_WEEKS[2]);
    expect(repeated.weeks.slice(4)).toEqual(REAL_WEEKS.slice(3));
    expect(BETAINE.weeks).toHaveLength(7); // not changed in place
    const before = taperCtx();
    const after = taperCtx(repeated);
    for (let date = '2026-12-21'; date <= '2027-01-10'; date = addDays(date, 1)) expect(dueNames(after, date), date).toEqual(dueNames(before, date));
    expect(dueNames(before, '2027-01-13')).toEqual(['Betaine']); // old wk4 has Wed
    expect(dueNames(after, '2027-01-13')).toEqual(['Prilosec']); // the repeated wk3 doesn't
    expect(lastWeekStart(repeated)).toBe('2027-02-08');
    // past the end: repeats the last week
    expect(repeatWeek(BETAINE, '2027-03-01').weeks).toHaveLength(8);
  });

  it('"Stop taper": the replaced item is back to normal from the stop date', () => {
    const ctx = taperCtx(BETAINE, '2027-01-06');
    expect(dueNames(ctx, '2027-01-04')).toEqual(['Betaine']); // before the stop: still the taper
    expect(dueNames(ctx, '2027-01-05')).toEqual(['Prilosec']);
    for (let date = '2027-01-06'; date <= '2027-02-20'; date = addDays(date, 1)) expect(dueNames(ctx, date), date).toEqual(['Prilosec']);
  });

  it('a DST week: weeks and weekdays follow the calendar, not the clock', () => {
    // US daylight saving starts Sun 2027-03-14 (Denver).
    const taper: Taper = { startDate: '2027-03-08', weeks: [[MON], [MON, SUN]], replacesItemId: null };
    expect(weekdayOf('2027-03-14')).toBe(0);
    expect(taperWeekIndex(taper, '2027-03-14')).toBe(0);
    expect(taperWeekIndex(taper, '2027-03-15')).toBe(1);
    expect(isTaperDay(taper, '2027-03-14')).toBe(false); // week 1 has only Mon
    expect(isTaperDay(taper, '2027-03-21')).toBe(true); // week 2 Sun
    expect(addDays('2027-03-13', 2)).toBe('2027-03-15');
    const ctx: SupplementCtx = { items: [item(1, 'Fish oil')], schedules: [sched(1, '2026-12-01', [dose('a')])] };
    expect(adherence(ctx, [log('2027-03-13', 1, 'a', 'taken'), log('2027-03-14', 1, 'a', 'taken')], '2027-03-13', '2027-03-15', '2027-03-16')).toMatchObject({
      taken: 2,
      missed: 1,
    });
    // Fall back (Sun 2027-11-07) too.
    expect(taperWeekIndex({ startDate: '2027-11-01' }, '2027-11-08')).toBe(1);
  });
});

// ---- adherence
describe('adherence', () => {
  const ctx: SupplementCtx = {
    items: [item(1, 'Vitamin D')],
    schedules: [sched(1, '2026-12-01', [dose('a'), dose('prn', { asNeeded: true, label: 'For headache', time: '' })])],
  };
  it('taken ÷ (taken + skipped + missed); as-needed excluded; today not yet missed', () => {
    const logs = [log('2026-12-13', 1, 'a', 'taken'), log('2026-12-14', 1, 'a', 'skipped'), log('2026-12-14', 1, 'prn', 'taken')];
    const a = adherence(ctx, logs, '2026-12-13', '2026-12-16', '2026-12-16');
    expect(a).toEqual({ taken: 1, skipped: 1, missed: 1, rate: 1 / 3 }); // 12-15 missed, 12-16 not yet
    const b = adherence(ctx, [...logs, log('2026-12-16', 1, 'a', 'taken')], '2026-12-13', '2026-12-16', '2026-12-16');
    expect(b).toEqual({ taken: 2, skipped: 1, missed: 1, rate: 0.5 });
    expect(adherence(ctx, [], '2026-12-16', '2026-12-16', '2026-12-16').rate).toBeNull();
  });
});

// ---- on hand and refills
describe('on hand and refills', () => {
  const twice: SupplementCtx = {
    items: [],
    schedules: [sched(1, '2026-12-01', [dose('a', { weekdays: [MON, 4] })])], // Mon and Thu
  };
  const withItem = (onHand: number | null) => {
    const it = item(1, 'B12', { onHand });
    return { ctx: { ...twice, items: [it] }, it };
  };

  it('days left on a 2×/week schedule, and the alert', () => {
    // Today Tue 12-15. Doses Thu 12-17, Mon 12-21, Thu 12-24, Mon 12-28, Thu 12-31…
    const cases: [number, number, ReturnType<typeof refillState>][] = [
      [4, 16, null],
      [2, 9, null],
      [1, 6, 'low'],
      [0, 0, 'empty'],
    ];
    for (const [onHand, left, state] of cases) {
      const { ctx, it } = withItem(onHand);
      const d = daysLeft(ctx, [], it, '2026-12-15');
      expect(d, `onHand ${onHand}`).toBe(left);
      expect(refillState(it, d)).toBe(state);
    }
    // Today's dose already taken doesn't count again.
    const { ctx, it } = withItem(1);
    expect(daysLeft(ctx, [log('2026-12-21', 1, 'a', 'taken')], it, '2026-12-21')).toBe(7); // Thu 12-24 uses it, Mon 12-28 is short
    expect(refillState({ ...it, refillAlertDays: 5 }, 7)).toBeNull();
    expect(daysLeft(ctx, [], { ...it, onHand: null }, '2026-12-15')).toBeNull();
  });

  it('Taken subtracts, undo adds back, Skip and Take all; Refill adds', async () => {
    const db = new HealthDB(`supp-${Math.random()}`);
    const input: ItemInput = { ...item(0, 'Fish oil', { onHand: 10 }) } as ItemInput;
    delete (input as Partial<SupplementItem>).id;
    const id = await saveItem(db, input, { effectiveFrom: '2026-12-01', doses: [dose('a', { amount: 1 }), dose('b', { amount: 2 })], taper: null });
    const onHand = async () => (await db.supplementItems.get(id))!.onHand;

    const before = await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 1 }, 'taken');
    expect(before).toBeNull();
    expect(await onHand()).toBe(9);
    await restoreDoseLog(db, '2026-12-16', id, 'a', before); // Undo
    expect(await onHand()).toBe(10);
    expect(await db.supplementLogs.count()).toBe(0);

    await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 1 }, 'taken');
    await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 1 }, 'skipped'); // switching to Skip adds back
    expect(await onHand()).toBe(10);
    expect((await db.supplementLogs.toArray()).map((l) => l.status)).toEqual(['skipped']);
    await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 1 }, null); // tap again: cleared
    expect(await db.supplementLogs.count()).toBe(0);

    const all = await takeAll(db, '2026-12-16', [
      { itemId: id, dose: { id: 'a', amount: 1 } },
      { itemId: id, dose: { id: 'b', amount: 2 } },
    ]);
    expect(await onHand()).toBe(7);
    await undoTakeAll(db, '2026-12-16', all);
    expect(await onHand()).toBe(10);
    expect(await db.supplementLogs.count()).toBe(0);

    await refillItem(db, id, 30);
    expect(await onHand()).toBe(40);
    expect(await hasManualData(db)).toBe(false);
    await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 1 }, 'taken');
    expect(await hasManualData(db)).toBe(true); // supplement logs count for the backup reminder
  });

  it('editing a log time changes only `at` (status, amount and on hand stay)', async () => {
    const db = new HealthDB(`supp-${Math.random()}`);
    const { id: _id, ...rest } = item(0, 'Fish oil', { onHand: 10 });
    const id = await saveItem(db, rest, { effectiveFrom: '2026-12-01', doses: [dose('a', { amount: 2 })], taper: null });
    await setDoseLog(db, '2026-12-15', id, { id: 'a', amount: 2 }, 'taken', new Date(2026, 11, 16, 9, 30));
    expect((await db.supplementItems.get(id))!.onHand).toBe(8);
    const tappedAt = (await db.supplementLogs.toArray())[0].at;
    expect(tappedAt).toBe(isoWithOffset(new Date(2026, 11, 16, 9, 30))); // default = when it was tapped

    const old = await setDoseLogTime(db, '2026-12-15', id, 'a', '07:45');
    expect(old).toBe(tappedAt);
    const [log] = await db.supplementLogs.toArray();
    expect(log.at).toBe(isoWithOffset(new Date(2026, 11, 15, 7, 45))); // on the log's own date
    expect(log.status).toBe('taken');
    expect(log.amount).toBe(2);
    expect(log.date).toBe('2026-12-15');
    expect(await db.supplementLogs.count()).toBe(1);
    expect((await db.supplementItems.get(id))!.onHand).toBe(8);

    await restoreDoseLogAt(db, '2026-12-15', id, 'a', old!); // Undo
    expect((await db.supplementLogs.toArray())[0].at).toBe(tappedAt);

    // Skipped doses too; bad times and missing logs change nothing.
    await setDoseLog(db, '2026-12-15', id, { id: 'a', amount: 2 }, 'skipped');
    expect(await setDoseLogTime(db, '2026-12-15', id, 'a', '21:05')).not.toBeNull();
    expect((await db.supplementLogs.toArray())[0].at).toBe(isoWithOffset(new Date(2026, 11, 15, 21, 5)));
    expect(await setDoseLogTime(db, '2026-12-15', id, 'a', 'nope')).toBeNull();
    expect(await setDoseLogTime(db, '2026-12-14', id, 'a', '08:00')).toBeNull();
    expect((await db.supplementItems.get(id))!.onHand).toBe(10);
  });

  it('uncounted items are left alone', async () => {
    const db = new HealthDB(`supp-${Math.random()}`);
    const { id: _id, ...rest } = item(0, 'Creatine', { onHand: null });
    const id = await saveItem(db, rest, { effectiveFrom: '2026-12-01', doses: [dose('a')], taper: null });
    await setDoseLog(db, '2026-12-16', id, { id: 'a', amount: 1 }, 'taken');
    expect((await db.supplementItems.get(id))!.onHand).toBeNull();
  });
});

// ---- saving schedule versions
describe('saving items and schedule versions', () => {
  it('a change creates a new version; the same day updates it; no change adds nothing', async () => {
    const db = new HealthDB(`supp-${Math.random()}`);
    const { id: _id, ...rest } = item(0, 'Magnesium');
    const id = await saveItem(db, rest, { effectiveFrom: '2026-12-01', doses: [dose('a')], taper: null });
    await saveItem(db, rest, { effectiveFrom: '2026-12-16', doses: [dose('a')], taper: null }, id); // unchanged
    expect(await db.supplementSchedules.count()).toBe(1);
    await saveItem(db, rest, { effectiveFrom: '2026-12-16', doses: [dose('a', { amount: 2 })], taper: null }, id);
    await saveItem(db, rest, { effectiveFrom: '2026-12-16', doses: [dose('a', { amount: 3 })], taper: null }, id);
    const versions = await db.supplementSchedules.orderBy('id').toArray();
    expect(versions.map((v) => [v.effectiveFrom, v.doses[0].amount])).toEqual([
      ['2026-12-01', 1],
      ['2026-12-16', 3],
    ]);
    await stopItem(db, id, '2026-12-20');
    expect((await db.supplementItems.get(id))!.stopDate).toBe('2026-12-20');
    expect(await db.supplementItems.count()).toBe(1); // never deleted
  });
});

// ---- Today's check-in status row
describe('check-in status row', () => {
  const at = (h: number) => new Date(2026, 11, 16, h);
  it('text for each state (null while a prompt card is due)', () => {
    expect(checkinStatusText(at(14), false, false)).toBe('Morning — · Night opens 6 PM'); // none done
    expect(checkinStatusText(at(9), true, false)).toBe('Morning ✓ · Night opens 6 PM'); // morning done
    expect(checkinStatusText(at(9), false, false)).toBeNull(); // morning card due
    expect(checkinStatusText(at(20), true, false)).toBeNull(); // night open: night card
    expect(checkinStatusText(at(20), true, true)).toBe('Morning ✓ · Night ✓'); // both done
    expect(checkinStatusText(at(21), false, true)).toBe('Morning — · Night ✓');
    expect(checkinStatusText(at(2), false, true)).toBe('Morning opens 4 AM · Night ✓');
  });
});

// ---- words
describe('words', () => {
  it('amounts and schedule summaries', () => {
    expect(amountText(1, 'cap')).toBe('1 cap');
    expect(amountText(2, 'cap')).toBe('2 caps');
    expect(amountText(2, 'gummy')).toBe('2 gummies');
    expect(amountText(5, 'mL')).toBe('5 mL');
    expect(amountText(0.5, 'tab')).toBe('0.5 tabs');
    expect(scheduleSummary(sched(1, '2026-12-01', [dose('a'), dose('b', { label: 'Bedtime', time: '21:30', weekdays: [1, 5] })]), 'cap')).toBe(
      'With breakfast 8:00 AM: 1 cap, every day; Bedtime 9:30 PM: 1 cap, Mon, Fri',
    );
    expect(scheduleSummary(sched(2, '2026-12-21', [dose('b')], BETAINE), 'cap')).toBe('With breakfast 8:00 AM: 1 cap, every day; taper from 2026-12-21 (7 weeks)');
  });
});

// ---- database, backup, CSV
describe('migration from version 7', () => {
  it('adds the three empty supplement tables, keeping existing data', async () => {
    const name = `mig8-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 7; v++) old.version(v).stores(STORES[v]);
    await old.open();
    await old.table('weights').add({ date: '2026-12-16', lb: 190, time: '2026-12-16T07:00:00-07:00', source: 'manual', createdAt: 'x', updatedAt: 'x' });
    await old.table('waterEntries').add({ time: '2026-12-16T09:00:00-07:00', date: '2026-12-16', oz: 16, source: 'manual' });
    old.close();

    const db = new HealthDB(name);
    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    expect(await db.weights.count()).toBe(1);
    expect(await db.waterEntries.count()).toBe(1);
    expect(await db.supplementItems.count()).toBe(0);
    expect(await db.supplementSchedules.count()).toBe(0);
    expect(await db.supplementLogs.count()).toBe(0);
  });
});

async function seedSupplements(db: HealthDB) {
  const { id: _a, ...prilosec } = item(0, 'Prilosec', { kind: 'med', strength: '20 mg', onHand: 30 });
  const pId = await saveItem(db, prilosec, { effectiveFrom: '2026-12-01', doses: [dose('p', { label: 'Before breakfast', time: '07:00' })], taper: null });
  const { id: _b, ...betaine } = item(0, 'Betaine, HCl', { startDate: '2026-12-21', notes: 'with "pepsin"' });
  const bId = await saveItem(db, betaine, {
    effectiveFrom: '2026-12-21',
    doses: [dose('b', { label: 'With dinner', time: '18:00' })],
    taper: { ...BETAINE, replacesItemId: pId },
  });
  await setDoseLog(db, '2026-12-16', pId, { id: 'p', amount: 1 }, 'taken', new Date(2026, 11, 16, 7, 5));
  await setDoseLog(db, '2026-12-17', pId, { id: 'p', amount: 1 }, 'skipped', new Date(2026, 11, 17, 7, 10));
  return { pId, bId };
}

describe('backup with supplements', () => {
  it('round trip: backup → wipe → restore keeps items, schedules and logs', async () => {
    const db = new HealthDB(`bk8-${Math.random()}`);
    await seedSupplements(db);
    const before = {
      items: await db.supplementItems.toArray(),
      schedules: await db.supplementSchedules.toArray(),
      logs: await db.supplementLogs.toArray(),
    };
    const file = parseBackup(backupToJson(await createBackup(db)));
    expect(file.tables.supplementItems).toHaveLength(2);
    const rows = await migrateBackup(file);
    const preview = Object.fromEntries(previewRows(rows).map((p) => [p.table, p]));
    expect(preview.supplementItems).toMatchObject({ label: 'Supplements & meds', count: 2 });
    expect(preview.supplementLogs).toMatchObject({ count: 2, from: '2026-12-16', to: '2026-12-17' });

    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    await restoreRows(db, rows, file.exportedAt);
    expect(await db.supplementItems.toArray()).toEqual(before.items);
    expect(await db.supplementSchedules.toArray()).toEqual(before.schedules);
    expect(await db.supplementLogs.toArray()).toEqual(before.logs);
  });

  it('an old (version 7) backup without them restores with empty tables', async () => {
    const v7: BackupFile = {
      format: BACKUP_FORMAT,
      schemaVersion: 7,
      appVersion: '0.1.0',
      exportedAt: '2026-12-16T16:00:00.000Z',
      tables: { weights: [{ id: 1, date: '2026-12-15', lb: 190, time: '2026-12-15T07:00:00-07:00', source: 'manual', createdAt: 'x', updatedAt: 'x' }] },
    };
    expect(() => parseBackup(JSON.stringify({ ...v7, tables: { supplementLogs: [] } }))).toThrow(/unknown table "supplementLogs"/);
    const db = new HealthDB(`old8-${Math.random()}`);
    await seedSupplements(db); // replaced by the restore
    const file = parseBackup(JSON.stringify(v7));
    await restoreRows(db, await migrateBackup(file), file.exportedAt);
    expect(await db.weights.count()).toBe(1);
    expect(await db.supplementItems.count()).toBe(0);
    expect(await db.supplementSchedules.count()).toBe(0);
    expect(await db.supplementLogs.count()).toBe(0);
  });
});

describe('supplement CSVs', () => {
  const lines = (csv: string) => csv.replace(/^﻿/, '').trimEnd().split('\r\n');

  it('supplements.csv: items with the current schedule; supplement_log.csv: date, item, dose, status, time', async () => {
    const db = new HealthDB(`csv8-${Math.random()}`);
    await seedSupplements(db);
    const [items, schedules, logs] = await Promise.all([db.supplementItems.toArray(), db.supplementSchedules.toArray(), db.supplementLogs.toArray()]);
    expect(lines(supplementsCsv(items, schedules, '2026-12-16'))).toEqual([
      'name,brand,kind,strength,ingredients,unit,start_date,stop_date,on_hand,refill_alert_days,schedule,notes,barcode',
      '"Betaine, HCl",,Supplement,,,cap,2026-12-21,,,7,"With dinner 6:00 PM: 1 cap, every day; taper from 2026-12-21 (7 weeks)","with ""pepsin""",',
      'Prilosec,,Med,20 mg,,cap,2026-12-01,,29,7,"Before breakfast 7:00 AM: 1 cap, every day",,',
    ]);
    expect(lines(supplementLogCsv(logs, items, schedules))).toEqual([
      'date,item,dose,status,time',
      '2026-12-16,Prilosec,Before breakfast,taken,2026-12-16 07:05',
      '2026-12-17,Prilosec,Before breakfast,skipped,2026-12-17 07:10',
    ]);
    const files = allCsvFiles({ water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [], supplementItems: items, supplementSchedules: schedules, supplementLogs: logs });
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(['supplements.csv', 'supplement_log.csv']));
  });
});

// ---- delete
describe('deleting an item', () => {
  async function dumpSupp(db: HealthDB) {
    return {
      items: await db.supplementItems.toArray(),
      schedules: await db.supplementSchedules.toArray(),
      logs: await db.supplementLogs.toArray(),
    };
  }

  it('without logs: removes the item and its schedules', async () => {
    const db = new HealthDB(`del-${Math.random()}`);
    const { id: _id, ...rest } = item(0, 'Zinc');
    const id = await saveItem(db, rest, { effectiveFrom: '2026-12-01', doses: [dose('z')], taper: null });
    await saveItem(db, rest, { effectiveFrom: '2026-12-10', doses: [dose('z', { amount: 2 })], taper: null }, id);
    expect(await deleteImpact(db, id)).toEqual({ logs: 0, taperItems: [] });
    const d = await deleteItem(db, id);
    expect(d?.schedules).toHaveLength(2);
    expect(await dumpSupp(db)).toEqual({ items: [], schedules: [], logs: [] });
  });

  it('with logs: deletes them too; Undo restores item, schedules and logs exactly', async () => {
    const db = new HealthDB(`del-${Math.random()}`);
    const { pId } = await seedSupplements(db);
    const before = await dumpSupp(db);
    expect((await deleteImpact(db, pId)).logs).toBe(2);
    const d = await deleteItem(db, pId);
    expect(d!.logs).toHaveLength(2);
    expect(await db.supplementLogs.count()).toBe(0);
    expect((await db.supplementItems.toArray()).map((i) => i.name)).toEqual(['Betaine, HCl']);
    await restoreDeletedItem(db, d!);
    expect(await dumpSupp(db)).toEqual(before);
  });

  it("deleting a replaced item clears the taper's link; Undo restores it", async () => {
    const db = new HealthDB(`del-${Math.random()}`);
    const { pId, bId } = await seedSupplements(db);
    const impact = await deleteImpact(db, pId);
    expect(impact.taperItems.map((i) => i.id)).toEqual([bId]);
    const d = await deleteItem(db, pId);
    const taper = async () => (await db.supplementSchedules.where('itemId').equals(bId).first())!.taper;
    expect((await taper())!.replacesItemId).toBeNull();
    expect((await taper())!.weeks).toEqual(REAL_WEEKS.map((w) => [...w].sort((a, b) => a - b))); // the taper itself stays
    await restoreDeletedItem(db, d!);
    expect((await taper())!.replacesItemId).toBe(pId);
  });

  it('adherence and due-today no longer include it; a backup no longer contains it', async () => {
    const db = new HealthDB(`del-${Math.random()}`);
    const { pId } = await seedSupplements(db);
    const { id: _id, ...rest } = item(0, 'Fish oil');
    await saveItem(db, rest, { effectiveFrom: '2026-12-01', doses: [dose('f')], taper: null });
    await deleteItem(db, pId);
    const data = await loadSupplements(db);
    expect(dueNames(data, '2026-12-16')).toEqual(['Fish oil']);
    expect(dueNames(data, '2026-12-22')).toEqual(['Fish oil']); // Prilosec's normal day: gone
    expect(adherence(data, data.logs, '2026-12-16', '2026-12-17', '2026-12-18')).toMatchObject({ taken: 0, skipped: 0, missed: 2 }); // Fish oil only
    const json = backupToJson(await createBackup(db));
    expect(json).not.toContain('Prilosec');
    const file = parseBackup(json);
    expect(file.tables.supplementLogs).toHaveLength(0);
    expect(file.tables.supplementSchedules.every((s) => s.itemId !== pId)).toBe(true);
  });
});
