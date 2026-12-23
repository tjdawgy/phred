import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, type ManualWorkout, type Workout, type WorkoutSession, type WorkoutSet } from '../db';
import { backupToJson, createBackup, hasManualData, migrateBackup, parseBackup, previewRows, restoreRows } from '../backup/backup';
import { allCsvFiles, manualWorkoutsCsv, sessionsCsv } from '../backup/csv';
import { hrefFor, parseHash } from '../router';
import { entriesTile, entryFilters, gymDaySources, manualZone2, trainingEntries, unionMs, weeklyEntryTotals } from '../training/entries';
import { loadTraining } from '../training/useTraining';
import { weeklyZone2, zone2Between } from '../training/zones';
import { LINK_WINDOW_MIN, linkCandidates, linkSuggestions, timesMatch } from '../workouts/links';
import { dismissSuggestion, linkWorkout, undismiss, unlinkWorkout } from '../workouts/linkStore';
import { checkManual, customTypes, defaultGymDay, tidyType } from '../workouts/manual';
import { addManual, deleteManual, restoreManual, updateManual } from '../workouts/manualStore';
import { workoutDate } from '../training/training';
import { consistencyProgress, DEFAULT_CONSISTENCY, gymDaysByWeek } from '../workouts/tests';

const ts = (iso: string) => Date.parse(iso) / 1000;

/** A COROS workout from ISO times (any offset; stored as Unix seconds like the sync does). */
function coros(labelId: string, start: string, end: string, extra: Partial<Workout> = {}): Workout {
  const s = ts(start);
  const e = ts(end);
  return {
    labelId,
    date: start.slice(0, 10),
    sportName: 'Strength',
    sportType: 402,
    location: null,
    startTs: s,
    endTs: e,
    start,
    end,
    durationSec: e - s,
    distanceKm: null,
    sets: null,
    avgHr: 110,
    calories: 300,
    listFields: {},
    isStrength: true,
    detailFields: null,
    detailRawId: null,
    lapRaw: null,
    lapRawId: null,
    source: 'COROS',
    updatedAt: start,
    ...extra,
  } as Workout;
}

function session(id: number, startedAt: string, endedAt: string | null, extra: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id,
    date: new Date(startedAt).toLocaleDateString('en-CA'),
    status: endedAt ? 'done' : 'active',
    startedAt,
    endedAt,
    programId: 1,
    programName: 'Plan v1',
    week: 1,
    phase: 'Phase 1',
    dayName: 'Leg Day 1',
    weekday: 1,
    weekNotes: [],
    items: [],
    source: 'manual',
    createdAt: startedAt,
    updatedAt: startedAt,
    ...extra,
  };
}

function manual(id: number, start: string, extra: Partial<ManualWorkout> = {}): ManualWorkout {
  return { id, date: new Date(start).toLocaleDateString('en-CA'), start, type: 'Basketball', durationMin: 60, distanceMi: null, effort: null, notes: '', zone2Min: null, gymDay: false, source: 'manual', createdAt: start, updatedAt: start, ...extra };
}

const set = (sessionId: number, weightLb: number, reps: number, done = true): WorkoutSet => ({
  sessionId,
  date: '2026-12-21',
  itemId: 'a',
  exercise: 'Back squat',
  exerciseKey: 'back squat',
  idx: 0,
  weightLb,
  reps,
  repsLeft: null,
  unit: 'reps',
  load: 'barbell',
  perSide: false,
  done,
  loggedAt: null,
  source: 'manual',
});

describe('matching COROS workouts to a session (D81)', () => {
  const s = session(1, '2026-12-21T12:00:00-07:00', '2026-12-21T13:00:00-07:00');

  it('matches overlapping times and workouts starting within 30 minutes', () => {
    expect(LINK_WINDOW_MIN).toBe(30);
    expect(timesMatch(s, coros('a', '2026-12-21T12:05:00-07:00', '2026-12-21T13:10:00-07:00'))).toBe(true); // overlap
    expect(timesMatch(s, coros('b', '2026-12-21T13:25:00-07:00', '2026-12-21T13:55:00-07:00'))).toBe(true); // the bike afterward
    expect(timesMatch(s, coros('c', '2026-12-21T13:30:00-07:00', '2026-12-21T14:00:00-07:00'))).toBe(true); // exactly 30 min after
    expect(timesMatch(s, coros('d', '2026-12-21T13:31:00-07:00', '2026-12-21T14:00:00-07:00'))).toBe(false); // 31 min after
    expect(timesMatch(s, coros('e', '2026-12-21T11:30:00-07:00', '2026-12-21T11:45:00-07:00'))).toBe(true); // 30 min before
    expect(timesMatch(s, coros('f', '2026-12-21T11:20:00-07:00', '2026-12-21T11:25:00-07:00'))).toBe(false); // 40 min before, ended before
    expect(timesMatch(s, coros('g', '2026-12-21T10:00:00-07:00', '2026-12-21T12:10:00-07:00'))).toBe(true); // long walk still going at the start
    expect(timesMatch(s, { startTs: null, endTs: null, durationSec: 600 })).toBe(false);
    // No end: start + duration.
    expect(timesMatch(s, { startTs: ts('2026-12-21T11:00:00-07:00'), endTs: null, durationSec: 3900 })).toBe(true);
  });

  it('compares absolute times, whatever offset each side was written in', () => {
    // The same instant written in UTC and in another zone.
    expect(timesMatch(s, coros('a', '2026-12-21T19:10:00Z', '2026-12-21T20:00:00Z'))).toBe(true);
    expect(timesMatch(s, coros('b', '2026-12-21T15:20:00-04:00', '2026-12-21T15:40:00-04:00'))).toBe(true); // 1:20 PM MST
    expect(timesMatch(s, coros('c', '2026-12-21T14:10:00-06:00', '2026-12-21T14:40:00-06:00'))).toBe(true); // 2:10 PM CST = 1:10 PM MST
    expect(timesMatch(s, coros('d', '2026-12-21T14:40:00-06:00', '2026-12-21T15:00:00-06:00'))).toBe(false); // 1:40 PM MST: 40 min after
  });

  it('works across a DST change (session written −07:00, COROS start after the clocks moved to −06:00)', () => {
    // US clocks jump at 2:00 AM on Mar 14 2027 in Denver. Session 1:20–1:50 AM MST.
    const night = session(2, '2027-03-14T01:20:00-07:00', '2027-03-14T01:50:00-07:00');
    // 3:15 AM MDT = 2:15 AM MST: 25 min after the end.
    expect(timesMatch(night, coros('x', '2027-03-14T03:15:00-06:00', '2027-03-14T03:45:00-06:00'))).toBe(true);
    // 3:25 AM MDT = 35 min after the end (a naive clock comparison would call it 95 min).
    expect(timesMatch(night, coros('y', '2027-03-14T03:25:00-06:00', '2027-03-14T03:45:00-06:00'))).toBe(false);
    // Fall back: Nov 7 2027, 1:30 AM happens twice. Session at the first 1:30 (MDT); COROS at the second (MST) = 1 h later.
    const fall = session(3, '2027-11-07T01:00:00-06:00', '2027-11-07T01:30:00-06:00');
    expect(timesMatch(fall, coros('z', '2027-11-07T01:30:00-07:00', '2027-11-07T02:00:00-07:00'))).toBe(false);
    expect(timesMatch(fall, coros('w', '2027-11-07T01:45:00-06:00', '2027-11-07T02:00:00-06:00'))).toBe(true);
  });

  it('suggests only for finished sessions, never a linked or dismissed workout', () => {
    const lift = coros('L', '2026-12-21T12:05:00-07:00', '2026-12-21T13:10:00-07:00');
    const bike = coros('B', '2026-12-21T13:15:00-07:00', '2026-12-21T13:45:00-07:00', { sportName: 'Indoor Bike', isStrength: false });
    const far = coros('F', '2026-12-21T18:00:00-07:00', '2026-12-21T18:30:00-07:00');
    const active = session(9, '2026-12-21T12:00:00-07:00', null);
    expect(linkSuggestions([active], [lift], [])).toEqual([]);
    expect(linkSuggestions([s], [lift, bike, far], [])).toEqual([
      { sessionId: 1, labelId: 'L' },
      { sessionId: 1, labelId: 'B' },
    ]);
    const linked = { ...s, corosIds: ['L'] };
    expect(linkSuggestions([linked], [lift, bike, far], [{ sessionId: 1, labelId: 'B' }])).toEqual([]);
    // A workout linked to one session isn't suggested for another nearby session either.
    const other = session(4, '2026-12-21T12:30:00-07:00', '2026-12-21T13:00:00-07:00');
    expect(linkSuggestions([linked, other], [lift], [])).toEqual([]);
    // Manual linking: that day's unlinked workouts.
    expect(linkCandidates(linked, [linked], [lift, bike, far], workoutDate).map((w) => w.labelId)).toEqual(['B', 'F']);
  });
});

describe('one list: linked sets count once (D81), manual workouts and sessions show (D74)', () => {
  const lift = coros('L', '2026-12-21T12:05:00-07:00', '2026-12-21T13:10:00-07:00', { detailFields: { 'Training Load': '45' } });
  const bike = coros('B', '2026-12-21T13:15:00-07:00', '2026-12-21T13:45:00-07:00', { sportName: 'Indoor Bike', isStrength: false, detailFields: { 'Training Load': '20' } });
  const walk = coros('W', '2026-12-19T08:00:00-07:00', '2026-12-19T08:40:00-07:00', { sportName: 'Walk', isStrength: false });
  const s1 = session(1, '2026-12-21T12:00:00-07:00', '2026-12-21T13:00:00-07:00', { corosIds: ['L', 'B'] });
  const s2 = session(2, '2026-12-17T17:00:00-07:00', '2026-12-17T18:00:00-07:00'); // unlinked
  const active = session(3, '2026-12-21T18:00:00-07:00', null);
  const hoops = manual(1, '2026-12-20T19:00:00-07:00', { durationMin: 90 });
  const sets = [set(1, 185, 8), set(1, 185, 8), set(1, 195, 6, false), set(2, 135, 10)];
  const entries = trainingEntries([lift, bike, walk], [hoops], [s1, s2, active], sets);

  it('a session and its COROS workouts are one entry; in-progress sessions are left out', () => {
    expect(entries.map((e) => e.key)).toEqual(['s:1', 'm:1', 'c:W', 's:2']);
    const e = entries[0];
    expect(e.kind).toBe('session');
    if (e.kind !== 'session') return;
    expect(e.linked.map((w) => w.labelId)).toEqual(['L', 'B']);
    expect(e.setsDone).toBe(2);
    expect(e.lb).toBe(185 * 8 * 2);
    // 12:00–1:10 (session ∪ strength) + 1:15–1:45 (bike) = 70 + 30 min; the 5 min gap isn't counted.
    expect(e.durationSec).toBe(100 * 60);
    expect(e.load).toBe(65); // training load still from COROS
    expect(entries.find((x) => x.key === 's:2')).toMatchObject({ setsDone: 1, lb: 1350, durationSec: 3600, load: null });
    expect(entries.find((x) => x.key === 'm:1')).toMatchObject({ kind: 'manual', durationSec: 5400, sport: 'Basketball', load: null });
    expect(entryFilters(entries)).toEqual([
      { sport: 'Strength', count: 2 },
      { sport: 'Basketball', count: 1 },
      { sport: 'Walk', count: 1 },
    ]);
  });

  it('unionMs joins overlaps and skips gaps', () => {
    expect(unionMs([{ start: 0, end: 10 }, { start: 5, end: 20 }, { start: 30, end: 40 }])).toBe(30);
    expect(unionMs([])).toBe(0);
  });

  it('weekly chart counts the linked set once, by minutes; manual workouts count by their minutes', () => {
    const weeks = weeklyEntryTotals(entries, '2026-12-21', 2);
    expect(weeks).toEqual([
      { weekStart: '2026-12-14', count: 3, minutes: 60 + 40 + 90, load: null },
      { weekStart: '2026-12-21', count: 1, minutes: 100, load: 65 },
    ]);
  });

  it('Today tile and days since count the linked set once and include manual workouts and sessions', () => {
    const today = entriesTile(entries, new Date('2026-12-21T20:00:00-07:00'));
    expect(today.kind).toBe('today');
    if (today.kind === 'today') expect(today.entries.map((e) => e.key)).toEqual(['s:1']);
    const next = entriesTile(entries, new Date('2026-12-23T09:00:00-07:00'));
    expect(next).toMatchObject({ kind: 'last', daysSince: 2 });
    if (next.kind === 'last') expect(next.entry.key).toBe('s:1');
    // Only a manual workout yesterday.
    const onlyManual = entriesTile(trainingEntries([], [hoops], [], []), new Date('2026-12-21T09:00:00-07:00'));
    expect(onlyManual).toMatchObject({ kind: 'last', daysSince: 1 });
    // A finished Phred session (no COROS) is a workout too.
    const onlySession = entriesTile(trainingEntries([], [], [s2], sets), new Date('2026-12-18T09:00:00-07:00'));
    expect(onlySession).toMatchObject({ kind: 'last', daysSince: 1 });
  });

  it('gym days: a date counts once (session + manual gym-day workout on the same day), the toggle decides', () => {
    const start = '2026-12-14';
    const rows = [manual(5, '2026-12-17T07:00:00-07:00', { type: 'Bike', gymDay: true }), manual(6, '2026-12-18T07:00:00-07:00', { type: 'Row', gymDay: true }), manual(7, '2026-12-19T07:00:00-07:00', { type: 'Bike', gymDay: false })];
    const weeks = gymDaysByWeek(gymDaySources([s1, s2, active], rows), start, 2, '2026-12-21');
    expect(weeks.map((w) => w.gymDays)).toEqual([2, 1]); // Dec 17 (session + bike) and Dec 18; Dec 21 in week 2
    const four = [...rows, manual(8, '2026-12-15T07:00:00-07:00', { type: 'Basketball', gymDay: true }), manual(9, '2026-12-16T07:00:00-07:00', { type: 'Elliptical', gymDay: true })];
    const w4 = gymDaysByWeek(gymDaySources([s2], four), start, 2, '2026-12-21');
    expect(w4[0].gymDays).toBe(4);
    expect(consistencyProgress(w4, DEFAULT_CONSISTENCY, '2026-12-21').met).toBe(1);
  });
});

describe('manual Zone 2 estimates (D74)', () => {
  const max = 200; // zone 2 = 120–139 bpm
  const run = coros('R', '2026-12-16T07:00:00-07:00', '2026-12-16T08:00:00-07:00', { isStrength: false, sportName: 'Run', fit: { hrSeconds: { 125: 1200 } } as unknown as Workout['fit'] });
  const hand = manualZone2([manual(1, '2026-12-17T19:00:00-07:00', { zone2Min: 25 }), manual(2, '2026-12-22T19:00:00-07:00', { zone2Min: 15 }), manual(3, '2026-12-18T19:00:00-07:00', { zone2Min: null })]);

  it('adds to the weekly Zone 2 card and says how much was entered by hand', () => {
    const weeks = weeklyZone2([run], '2026-12-22', max, 2, hand);
    expect(weeks).toEqual([
      { weekStart: '2026-12-14', minutes: 45, workouts: 1, withHr: 1, manualMin: 25 },
      { weekStart: '2026-12-21', minutes: 15, workouts: 0, withHr: 0, manualMin: 15 },
    ]);
  });

  it('adds to the consistency Zone 2 minutes per program week', () => {
    expect(zone2Between([run], '2026-12-14', '2026-12-20', max, hand)).toEqual({ minutes: 45, workouts: 1, withHr: 1, manualMin: 25 });
    expect(zone2Between([], '2026-12-21', '2026-12-27', max, hand)).toEqual({ minutes: 15, workouts: 0, withHr: 0, manualMin: 15 });
    expect(zone2Between([], '2026-12-28', '2027-01-03', max, hand)).toEqual({ minutes: null, workouts: 0, withHr: 0, manualMin: 0 });
  });
});

describe('manual workout form (D74)', () => {
  it('gym day defaults on for Bike, Row, Elliptical, Stair stepper, Strength', () => {
    for (const t of ['Bike', 'Row', 'Elliptical', 'Stair stepper', 'Strength', 'stair  stepper']) expect(defaultGymDay(t)).toBe(true);
    for (const t of ['Basketball', 'Walk', 'Run', 'Hike', 'Other', 'Pickleball']) expect(defaultGymDay(t)).toBe(false);
  });

  it('custom types typed before are offered (newest first, one per spelling, not built-ins)', () => {
    expect(tidyType('  bike ')).toBe('Bike');
    const rows = [
      { type: 'Pickleball', start: '2026-12-10T10:00:00-07:00' },
      { type: 'pickleball', start: '2026-12-01T10:00:00-07:00' },
      { type: 'Yoga', start: '2026-12-12T10:00:00-07:00' },
      { type: 'Walk', start: '2026-12-13T10:00:00-07:00' },
    ];
    expect(customTypes(rows)).toEqual(['Yoga', 'Pickleball']);
  });

  it('checks the values', () => {
    expect(checkManual({ type: 'Walk', minutes: '45', miles: '2.5', effort: 4, zone2: '' })).toEqual({ values: { type: 'Walk', durationMin: 45, distanceMi: 2.5, effort: 4, zone2Min: null } });
    expect(checkManual({ type: '', minutes: '45', miles: '', effort: null, zone2: '' })).toHaveProperty('error');
    expect(checkManual({ type: 'Walk', minutes: '', miles: '', effort: null, zone2: '' })).toHaveProperty('error');
    expect(checkManual({ type: 'Walk', minutes: '30', miles: 'far', effort: null, zone2: '' })).toHaveProperty('error');
    expect(checkManual({ type: 'Walk', minutes: '30', miles: '', effort: null, zone2: '40' })).toHaveProperty('error');
    expect(checkManual({ type: 'Walk', minutes: '30', miles: '', effort: 11, zone2: '' })).toHaveProperty('error');
  });
});

describe('store: manual workouts, links, dismissals, backup', () => {
  let db: HealthDB;
  let n = 0;
  beforeEach(async () => {
    db = new HealthDB(`linking-${n++}`);
    await db.open();
  });

  const lift = coros('L', '2026-12-21T12:05:00-07:00', '2026-12-21T13:10:00-07:00');
  const bike = coros('B', '2026-12-21T13:15:00-07:00', '2026-12-21T13:45:00-07:00', { sportName: 'Indoor Bike', isStrength: false });

  async function twoSessions() {
    const a = (await db.workoutSessions.add(session(undefined as unknown as number, '2026-12-21T12:00:00-07:00', '2026-12-21T13:00:00-07:00'))) as number;
    const b = (await db.workoutSessions.add(session(undefined as unknown as number, '2026-12-21T12:30:00-07:00', '2026-12-21T13:05:00-07:00'))) as number;
    await db.workouts.bulkPut([lift, bike]);
    return { a, b };
  }

  it('links several COROS workouts to one session; each COROS workout to at most one session; unlink', async () => {
    const { a, b } = await twoSessions();
    expect(await linkWorkout(db, a, 'L')).toBe('linked');
    expect(await linkWorkout(db, a, 'B')).toBe('linked');
    expect(await linkWorkout(db, a, 'B')).toBe('already');
    expect(await linkWorkout(db, b, 'L')).toBe('linked-elsewhere');
    expect((await db.workoutSessions.get(a))!.corosIds).toEqual(['L', 'B']);
    expect((await db.workoutSessions.get(b))!.corosIds).toBeUndefined();
    let t = await loadTraining(db);
    expect(t.entries.filter((e) => e.kind === 'session').map((e) => (e.kind === 'session' ? e.linked.length : 0))).toEqual([0, 2]);
    expect(t.entries.some((e) => e.kind === 'coros')).toBe(false);
    expect(t.suggestions).toEqual([]);
    await unlinkWorkout(db, a, 'L');
    expect(await linkWorkout(db, b, 'L')).toBe('linked');
    t = await loadTraining(db);
    expect(t.entries).toHaveLength(2);
  });

  it('"Not this one" stays dismissed (also after a re-sync rewrites the workout); Undo brings it back', async () => {
    const { a, b } = await twoSessions();
    let t = await loadTraining(db);
    expect(t.suggestions).toHaveLength(4); // both workouts × both sessions
    const id = await dismissSuggestion(db, a, 'L');
    expect(await dismissSuggestion(db, a, 'L')).toBeNull(); // once
    await db.workouts.put({ ...lift, updatedAt: '2026-12-22T08:00:00-07:00' }); // the next sync
    t = await loadTraining(db);
    expect(t.suggestions).toEqual([
      { sessionId: b, labelId: 'B' },
      { sessionId: b, labelId: 'L' },
      { sessionId: a, labelId: 'B' },
    ]);
    // Still linkable by hand.
    expect(await linkWorkout(db, a, 'L')).toBe('linked');
    await unlinkWorkout(db, a, 'L');
    await undismiss(db, id!);
    expect((await loadTraining(db)).suggestions).toHaveLength(4);
  });

  it('manual workouts: add, edit, delete with Undo; they count as hand-logged data', async () => {
    const input = { type: 'Bike', durationMin: 40, distanceMi: 10, effort: 6, zone2Min: 30, start: '2026-12-20T07:00:00-07:00', notes: ' easy ', gymDay: true };
    const id = await addManual(db, input, new Date('2026-12-20T08:00:00-07:00'));
    expect(await db.manualWorkouts.get(id)).toMatchObject({ date: '2026-12-20', notes: 'easy', source: 'manual', gymDay: true });
    expect(await hasManualData(db)).toBe(true);
    const before = await updateManual(db, id, { ...input, start: '2026-12-19T23:30:00-07:00', type: 'Row' });
    expect(await db.manualWorkouts.get(id)).toMatchObject({ date: '2026-12-19', type: 'Row' });
    await restoreManual(db, before!);
    expect(await db.manualWorkouts.get(id)).toMatchObject({ date: '2026-12-20', type: 'Bike' });
    const gone = await deleteManual(db, id);
    expect(await db.manualWorkouts.count()).toBe(0);
    await restoreManual(db, gone!);
    expect((await db.manualWorkouts.get(id))!.type).toBe('Bike');
  });

  it('backup round trip with manual workouts, links and dismissals; CSVs; an older (v17) backup restores with none', async () => {
    const { a, b } = await twoSessions();
    await linkWorkout(db, a, 'L');
    await linkWorkout(db, a, 'B');
    await dismissSuggestion(db, b, 'L', new Date('2026-12-21T14:00:00-07:00'));
    await addManual(db, { type: 'Pickleball', durationMin: 75, distanceMi: null, effort: 7, zone2Min: 20, start: '2026-12-19T18:00:00-07:00', notes: 'with Sam, "fun"', gymDay: false });

    const file = await createBackup(db, new Date('2026-12-22T08:00:00Z'));
    expect(file.schemaVersion).toBe(19);
    const rows = await migrateBackup(parseBackup(backupToJson(file)));
    const fresh = new HealthDB(`linking-restore-${n++}`);
    await fresh.open();
    await restoreRows(fresh, rows, file.exportedAt);
    expect(await fresh.manualWorkouts.toArray()).toEqual(await db.manualWorkouts.toArray());
    expect(await fresh.linkDismissals.toArray()).toEqual(await db.linkDismissals.toArray());
    expect((await fresh.workoutSessions.get(a))!.corosIds).toEqual(['L', 'B']);
    expect((await loadTraining(fresh)).entries.map((e) => e.key)).toEqual((await loadTraining(db)).entries.map((e) => e.key));
    expect(previewRows(rows).find((r) => r.table === 'manualWorkouts')).toMatchObject({ label: 'Manual workouts', count: 1, from: '2026-12-19', to: '2026-12-19' });
    fresh.close();

    const old = { ...file, schemaVersion: 17, tables: Object.fromEntries(Object.entries(file.tables).filter(([k]) => !['manualWorkouts', 'linkDismissals', 'savedMeals'].includes(k))) };
    const oldRows = await migrateBackup(parseBackup(JSON.stringify(old)));
    expect(oldRows.manualWorkouts).toEqual([]);
    expect(oldRows.linkDismissals).toEqual([]);

    const csv = manualWorkoutsCsv(await db.manualWorkouts.toArray()).split('\r\n');
    expect(csv[0].replace(/^\uFEFF/, '')).toBe('date,start,type,minutes,miles,effort,zone2_min_estimate,gym_day,notes');
    expect(csv[1]).toBe('2026-12-19,2026-12-19 18:00,Pickleball,75,,7,20,no,"with Sam, ""fun"""');
    const sess = sessionsCsv(await db.workoutSessions.toArray(), []).split('\r\n');
    expect(sess[0].endsWith(',notes,coros_ids,cardio,stretch')).toBe(true);
    expect(sess[1].endsWith(',L; B,,')).toBe(true);
    expect(sess[2].endsWith(',')).toBe(true);
    expect(allCsvFiles({ water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [] }).map((f) => f.name)).toContain('manual_workouts.csv');
  });
});

describe('route', () => {
  it('manual workouts live in Training', () => {
    expect(parseHash('#/training/manual/new').page).toEqual({ name: 'manualWorkout', id: 'new' });
    expect(parseHash('#/training/manual/12').page).toEqual({ name: 'manualWorkout', id: '12' });
    expect(hrefFor({ tab: 'training', page: { name: 'manualWorkout', id: '3' } })).toBe('#/training/manual/3');
  });
});
