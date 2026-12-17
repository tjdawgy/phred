import { describe, expect, it } from 'vitest';
import type { Workout } from '../db';
import {
  newestFirst,
  sportFilters,
  sportRecordBlock,
  trainingLoadOf,
  weekOf,
  weeklyTotals,
  workoutDate,
  workoutDayLabel,
  workoutRawReport,
  workoutsTile,
} from '../training/training';

// Tests run in America/Denver (vite.config.ts).
const ts = (y: number, mo: number, d: number, h = 7, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime() / 1000;

let n = 0;
const workout = (patch: Partial<Workout>): Workout => ({
  labelId: String(++n).padStart(18, '0'),
  date: '2026-12-15',
  sportName: 'Walk',
  sportType: 900,
  location: null,
  startTs: null,
  endTs: null,
  start: null,
  end: null,
  durationSec: 1800,
  distanceKm: null,
  sets: null,
  avgHr: null,
  calories: null,
  listFields: {},
  isStrength: false,
  detailFields: null,
  detailRawId: null,
  lapRaw: null,
  lapRawId: null,
  source: 'COROS',
  updatedAt: 'x',
  ...patch,
});

describe('workout dates and order', () => {
  it('uses the start time\'s local date, else the COROS date; newest first', () => {
    const late = workout({ date: '2026-12-15', startTs: ts(2026, 12, 14, 23, 30) }); // started the evening before
    expect(workoutDate(late)).toBe('2026-12-14');
    expect(workoutDate(workout({ date: '2026-12-10' }))).toBe('2026-12-10');
    const a = workout({ startTs: ts(2026, 12, 15, 6) });
    const b = workout({ startTs: ts(2026, 12, 15, 18) });
    const c = workout({ date: '2026-12-13' });
    expect([a, c, b].sort(newestFirst)).toEqual([b, a, c]);
  });
});

describe('Today Workouts tile', () => {
  it('lists every workout today, oldest first', () => {
    const now = new Date(2026, 11, 15, 20);
    const morning = workout({ sportName: 'Walk', startTs: ts(2026, 12, 15, 6, 10) });
    const noon = workout({ sportName: 'Strength', startTs: ts(2026, 12, 15, 12) });
    const evening = workout({ sportName: 'Run', startTs: ts(2026, 12, 15, 18) });
    const old = workout({ startTs: ts(2026, 12, 12) });
    const t = workoutsTile([evening, old, morning, noon], now);
    expect(t.kind).toBe('today');
    expect(t.kind === 'today' && t.workouts.map((w) => w.sportName)).toEqual(['Walk', 'Strength', 'Run']);
  });

  it('days since the last workout counts calendar days: yesterday = 1, across midnight', () => {
    const w = workout({ startTs: ts(2026, 12, 14, 23, 50) });
    expect(workoutsTile([w], new Date(2026, 11, 15, 0, 5))).toMatchObject({ kind: 'last', daysSince: 1 });
    expect(workoutsTile([w], new Date(2026, 11, 14, 23, 59))).toMatchObject({ kind: 'today' });
    expect(workoutsTile([w], new Date(2026, 11, 17, 9))).toMatchObject({ kind: 'last', daysSince: 3, workout: w });
  });

  it('days since is DST-safe (spring forward and fall back)', () => {
    // DST starts Sun 2027-03-14 and ends Sun 2026-11-01 in Denver.
    expect(workoutsTile([workout({ startTs: ts(2027, 3, 13, 23, 30) })], new Date(2027, 2, 14, 0, 30))).toMatchObject({ daysSince: 1 });
    expect(workoutsTile([workout({ startTs: ts(2027, 3, 13, 8) })], new Date(2027, 2, 15, 1))).toMatchObject({ daysSince: 2 });
    expect(workoutsTile([workout({ startTs: ts(2026, 10, 31, 22) })], new Date(2026, 10, 1, 23, 30))).toMatchObject({ daysSince: 1 });
    expect(workoutsTile([workout({ startTs: ts(2026, 10, 31, 22) })], new Date(2026, 10, 2, 0, 1))).toMatchObject({ daysSince: 2 });
  });

  it('picks the latest past workout; none synced → none', () => {
    const a = workout({ startTs: ts(2026, 12, 10) });
    const b = workout({ date: '2026-12-12' }); // no start time
    expect(workoutsTile([a, b], new Date(2026, 11, 15, 9))).toMatchObject({ kind: 'last', workout: b, daysSince: 3 });
    expect(workoutsTile([], new Date())).toEqual({ kind: 'none' });
  });

  it('day labels', () => {
    expect(workoutDayLabel('2026-12-15', '2026-12-15')).toBe('Today');
    expect(workoutDayLabel('2026-12-14', '2026-12-15')).toBe('Yesterday');
    expect(workoutDayLabel('2026-12-10', '2026-12-15')).toBe('Thu, Dec 10');
  });
});

describe('weekly totals', () => {
  it('8 Monday-start weeks ending this week; minutes, counts and training load', () => {
    expect(weekOf('2026-12-16')).toBe('2026-12-14'); // Wednesday → Monday
    expect(weekOf('2026-12-13')).toBe('2026-12-07'); // Sunday → the Monday before
    const today = '2026-12-16';
    const weeks = weeklyTotals(
      [
        workout({ startTs: ts(2026, 12, 14, 7), durationSec: 2613, detailFields: { 'Training Load': '45' } }), // this week
        workout({ startTs: ts(2026, 12, 16, 7), durationSec: 1800, detailFields: { 'Training Load': '30 (Low)' } }),
        workout({ startTs: ts(2026, 12, 13, 23), durationSec: 600 }), // Sunday night → last week
        workout({ date: '2026-10-19', durationSec: 3600 }), // 8 weeks back: the first week shown
        workout({ date: '2026-10-18', durationSec: 3600 }), // 9 weeks back: left out
        workout({ date: '2026-12-15', durationSec: null }), // no duration: counted, 0 min
      ],
      today,
    );
    expect(weeks.map((w) => w.weekStart)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14']);
    expect(weeks.at(-1)).toEqual({ weekStart: '2026-12-14', count: 3, minutes: 74, load: 75 });
    expect(weeks.at(-2)).toEqual({ weekStart: '2026-12-07', count: 1, minutes: 10, load: null });
    expect(weeks[0]).toEqual({ weekStart: '2026-10-26', count: 0, minutes: 0, load: null });
  });

  it('the week boundary across the fall-back DST change', () => {
    // 2026-11-01 (Sunday, DST ends) belongs to the week of Oct 26; Nov 2 starts a new week.
    const weeks = weeklyTotals([workout({ startTs: ts(2026, 11, 1, 23, 30) }), workout({ startTs: ts(2026, 11, 2, 0, 30) })], '2026-11-04', 2);
    expect(weeks).toEqual([
      { weekStart: '2026-10-26', count: 1, minutes: 30, load: null },
      { weekStart: '2026-11-02', count: 1, minutes: 30, load: null },
    ]);
  });

  it('training load only from a number COROS gave', () => {
    expect(trainingLoadOf({ detailFields: { 'Training Load': '45' } })).toBe(45);
    expect(trainingLoadOf({ detailFields: { 'Training Load': '--' } })).toBeNull();
    expect(trainingLoadOf({ detailFields: {} })).toBeNull();
    expect(trainingLoadOf({ detailFields: null })).toBeNull();
  });
});

describe('sport filters', () => {
  it('one chip per sport, most workouts first', () => {
    const ws = [workout({ sportName: 'Walk' }), workout({ sportName: 'Strength' }), workout({ sportName: 'Walk' }), workout({ sportName: 'Run' })];
    expect(sportFilters(ws)).toEqual([
      { sport: 'Walk', count: 2 },
      { sport: 'Run', count: 1 },
      { sport: 'Strength', count: 1 },
    ]);
    expect(sportFilters([])).toEqual([]);
  });
});

describe('raw data report', () => {
  const SPORT = [
    'Sport Records — 2026-12-08 to 2026-12-15 (2 records)',
    '',
    '1. Walk — 2026-12-15',
    '   Duration: 43:33 | Distance: 2.85 km',
    '   LabelId: 482457443641622600 | SportType: 900',
    '',
    '2. Strength — 2026-12-14',
    '   Duration: 49:26 | Sets: 14',
    ' | Avg HR: 123 bpm | Calories: 202 kcal',
    '   LabelId: 482457443641622531 | SportType: 402',
  ].join('\n');

  it('picks this workout\'s block out of the sport-records response', () => {
    expect(sportRecordBlock(SPORT, '482457443641622531')).toBe(
      ['2. Strength — 2026-12-14', '   Duration: 49:26 | Sets: 14', ' | Avg HR: 123 bpm | Calories: 202 kcal', '   LabelId: 482457443641622531 | SportType: 402'].join('\n'),
    );
    expect(sportRecordBlock(SPORT, '999')).toBeNull();
  });

  it('puts the three responses together, marking what wasn\'t fetched', () => {
    const w = workout({ labelId: '482457443641622600', sportName: 'Walk', date: '2026-12-15', lapRaw: '{"lapGroups":[]}' });
    const text = workoutRawReport(w, { sportRecord: sportRecordBlock(SPORT, w.labelId), detail: null });
    expect(text).toContain('Walk · 2026-12-15 · labelId 482457443641622600 · sportType 900');
    expect(text).toContain('=== querySportRecords (this workout) ===\n1. Walk — 2026-12-15');
    expect(text).toContain('=== queryActivityDetail ===\n(not fetched yet)');
    expect(text).toContain('=== queryActivityLapData ===\n{"lapGroups":[]}');
  });
});
