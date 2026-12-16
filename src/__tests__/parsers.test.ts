import { describe, expect, it } from 'vitest';
import {
  decodeText,
  extractText,
  isStrengthWorkout,
  parseDailyFields,
  parseKeyValueText,
  parseRestingHr,
  parseSleepHrv,
  parseSleepOverview,
  parseSportRecords,
  readClockDuration,
  readHoursMinutes,
} from '../coros/parsers';

// Real COROS formats. Responses arrive as a JSON string inside "text"
// (escaped \n), so each fixture is wrapped the same way.
const asToolResult = (text: string) => ({ content: [{ type: 'text', text: JSON.stringify(text) }] });

const SLEEP = [
  'Sleep Overview',
  '',
  '2026-12-15',
  'Sleep Score: 75',
  'Daily Sleep: 7h 41min (incl. naps)',
  'Main Sleep (asleep): 7h 41min',
  'Main Sleep Period (incl. awake): 8h 2min',
  'Deep Sleep Ratio: 19%',
  'Light Sleep Ratio: 66%',
  'REM Ratio: 11%',
  'Awake Ratio: 4%',
  'Awake Time: 21 min',
  'Awake Count (>5 min): 0',
  'Main Sleep Window: 2026-12-14 23:25 - 2026-12-15 07:27',
  'Naps Total: 0 min',
  '',
  '2026-12-14',
  'Sleep Score: 82',
  'Main Sleep (asleep): 6h 5min',
  'Main Sleep Period (incl. awake): 6h 40min',
  'Deep Sleep Ratio: 22%',
  'Light Sleep Ratio: 50%',
  'REM Ratio: 20%',
  'Awake Ratio: 8%',
  'Awake Time: 35 min',
  'Awake Count (>5 min): 2',
  'Main Sleep Window: 2026-12-14 00:50 - 2026-12-14 07:30',
  'Naps Total: 1h 5min',
].join('\n');

const RHR = 'Resting Heart Rate\n\n2026-12-15: 69 bpm\n2026-12-14: 71 bpm\n2026-12-13: 70 bpm\n2026-12-12: No data';

const HRV = [
  'Sleep HRV',
  '',
  '2026-12-15:',
  '  HRV Avg: 27 ms — Below normal',
  '  Normal Range: 33 - 43 ms',
  '  Baseline: 38 ms',
  '2026-12-14:',
  '  HRV Avg: 40 ms — Normal',
  '  Normal Range: 33 - 43 ms',
  '  Baseline: 38 ms',
  '2026-12-13:',
  '  HRV Avg: 47 ms — Above normal',
  '  Normal Range: 33 - 43 ms',
  '  Baseline: 38 ms',
  '2026-12-12: no official sleep HRV value for this day; raw HRV points omitted.',
].join('\n');

const SPORT = [
  'Sport Records — 2026-12-08 to 2026-12-15 (2 records)',
  '',
  '1. Walk — 2026-12-15',
  '   Location: Denver',
  '   Time Window: startTimestamp=1797350000 | endTimestamp=1797352613',
  '   Duration: 43:33 | Distance: 2.85 km',
  '   Average Pace: 15:18 /km | Avg HR: 127 bpm | Calories: 377 kcal',
  '   LabelId: 482457443641622600 | SportType: 900',
  '',
  '2. Strength — 2026-12-14',
  '   Location: Strength',
  '   Time Window: startTimestamp=1797290027 | endTimestamp=1797292992',
  '   Duration: 49:26 | Sets: 14',
  ' | Avg HR: 123 bpm | Calories: 202 kcal',
  '   LabelId: 482457443641622531 | SportType: 402',
].join('\n');

describe('text decoding', () => {
  it('decodes a JSON string inside "text"', () => {
    expect(decodeText(JSON.stringify('a\nb'))).toBe('a\nb');
    expect(extractText(asToolResult('2026-12-15: 69 bpm'))).toBe('2026-12-15: 69 bpm');
  });
  it('leaves ordinary text alone and normalizes line endings', () => {
    expect(decodeText('a\r\nb')).toBe('a\nb');
    expect(decodeText('"quoted" text')).toBe('"quoted" text');
  });
  it('reads durations', () => {
    expect(readHoursMinutes('7h 41min')).toBe(461);
    expect(readHoursMinutes('8h')).toBe(480);
    expect(readHoursMinutes('21 min')).toBe(21);
    expect(readHoursMinutes('soon')).toBeNull();
    expect(readClockDuration('49:26')).toBe(2966);
    expect(readClockDuration('1:02:03')).toBe(3723);
  });
});

describe('parseSleepOverview', () => {
  it('reads every field for each wake-up date', () => {
    const { records, warnings } = parseSleepOverview(extractText(asToolResult(SLEEP)));
    expect(warnings).toEqual([]);
    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      date: '2026-12-15',
      sleepScore: 75,
      asleepMin: 461,
      periodMin: 482,
      deepPct: 19,
      lightPct: 66,
      remPct: 11,
      awakePct: 4,
      awakeMin: 21,
      awakeCount: 0,
      sleepStartLocal: '2026-12-14T23:25',
      sleepEndLocal: '2026-12-15T07:27',
      napsMin: 0,
    });
    expect(records[1]).toMatchObject({ date: '2026-12-14', awakeCount: 2, napsMin: 65 });
  });

  it('warns instead of guessing when a value is unreadable', () => {
    const { records, warnings } = parseSleepOverview('2026-12-15\nSleep Score: high\nREM Ratio: 11%');
    expect(records[0].sleepScore).toBeNull();
    expect(records[0].remPct).toBe(11);
    expect(warnings).toEqual([{ date: '2026-12-15', reason: 'Couldn\'t read "Sleep Score"', raw: 'Sleep Score: high' }]);
  });

  it('warns about a block it cannot read at all, but not "no data"', () => {
    expect(parseSleepOverview('2026-12-15\nsomething new').warnings[0].raw).toContain('something new');
    expect(parseSleepOverview('2026-12-15\nNo sleep data').warnings).toEqual([]);
  });
});

describe('parseRestingHr', () => {
  it('reads bpm and "No data"', () => {
    const { records, warnings } = parseRestingHr(extractText(asToolResult(RHR)));
    expect(warnings).toEqual([]);
    expect(records).toEqual([
      { date: '2026-12-15', rhr: 69 },
      { date: '2026-12-14', rhr: 71 },
      { date: '2026-12-13', rhr: 70 },
      { date: '2026-12-12', rhr: null },
    ]);
  });
  it('warns on an unreadable line', () => {
    const { records, warnings } = parseRestingHr('2026-12-15: about 70');
    expect(records).toEqual([]);
    expect(warnings[0].raw).toBe('2026-12-15: about 70');
  });
});

describe('parseSleepHrv', () => {
  it('reads the daily assessment and skips days without a value', () => {
    const { records, warnings } = parseSleepHrv(extractText(asToolResult(HRV)));
    expect(warnings).toEqual([]);
    expect(records).toEqual([
      { date: '2026-12-15', hrvAvg: 27, hrvStatus: 'Below', hrvLow: 33, hrvHigh: 43, hrvBaseline: 38 },
      { date: '2026-12-14', hrvAvg: 40, hrvStatus: 'Normal', hrvLow: 33, hrvHigh: 43, hrvBaseline: 38 },
      { date: '2026-12-13', hrvAvg: 47, hrvStatus: 'Above', hrvLow: 33, hrvHigh: 43, hrvBaseline: 38 },
    ]);
  });
  it('ignores raw time-series lines', () => {
    const { records } = parseSleepHrv('2026-12-15:\n  HRV Avg: 30 ms — Normal\n  Points: 23:00 31, 23:05 29');
    expect(records[0]).toMatchObject({ hrvAvg: 30, hrvStatus: 'Normal' });
  });
  it('keeps the number but warns on an unknown status', () => {
    const { records, warnings } = parseSleepHrv('2026-12-15:\n  HRV Avg: 30 ms — Unbalanced');
    expect(records[0]).toMatchObject({ hrvAvg: 30, hrvStatus: null });
    expect(warnings[0].reason).toMatch(/Unknown HRV status/);
  });
});

describe('parseSportRecords', () => {
  const { records, warnings } = parseSportRecords(extractText(asToolResult(SPORT)));

  it('reads both records with no warnings', () => {
    expect(warnings).toEqual([]);
    expect(records).toHaveLength(2);
  });

  it('reads a distance workout', () => {
    expect(records[0]).toMatchObject({
      labelId: '482457443641622600',
      date: '2026-12-15',
      sportName: 'Walk',
      sportType: 900,
      location: 'Denver',
      startTs: 1797350000,
      endTs: 1797352613,
      durationSec: 2613,
      distanceKm: 2.85,
      sets: null,
      avgHr: 127,
      calories: 377,
    });
    expect(records[0].listFields['Average Pace']).toBe('15:18 /km');
    expect(isStrengthWorkout(records[0])).toBe(false);
  });

  it('reads a strength workout despite the odd line break before "| Avg HR"', () => {
    expect(records[1]).toMatchObject({
      labelId: '482457443641622531', // kept exactly (too big for a JS number)
      date: '2026-12-14',
      sportName: 'Strength',
      sportType: 402,
      location: 'Strength',
      startTs: 1797290027,
      endTs: 1797292992,
      durationSec: 2966,
      distanceKm: null,
      sets: 14,
      avgHr: 123,
      calories: 202,
    });
    expect(isStrengthWorkout(records[1])).toBe(true);
  });

  it('treats custom-coded workouts named Strength or with Sets as strength', () => {
    expect(isStrengthWorkout({ sportType: 10001, sportName: 'Upper body', sets: 8 })).toBe(true);
    expect(isStrengthWorkout({ sportType: 10002, sportName: 'Strength (custom)', sets: null })).toBe(true);
    expect(isStrengthWorkout({ sportType: 100, sportName: 'Run', sets: null })).toBe(false);
  });

  it('skips a record without a LabelId and warns with its raw text', () => {
    const r = parseSportRecords('1. Run — 2026-12-15\n   Duration: 30:00');
    expect(r.records).toEqual([]);
    expect(r.warnings[0]).toMatchObject({ date: '2026-12-15', reason: "Couldn't find this workout's LabelId" });
    expect(r.warnings[0].raw).toContain('Duration: 30:00');
  });

  it('warns about unreadable values', () => {
    const r = parseSportRecords('1. Run — 2026-12-15\n   Avg HR: -- | LabelId: 1 | SportType: 100');
    expect(r.records[0].avgHr).toBeNull();
    expect(r.warnings).toEqual([{ date: '2026-12-15', reason: 'Couldn\'t read "Avg HR"', raw: 'Avg HR: --' }]);
  });

  it('does not warn for an empty list', () => {
    expect(parseSportRecords('Sport Records — 2026-12-08 to 2026-12-15 (0 records)').warnings).toEqual([]);
  });
});

describe('generic parsers', () => {
  it('reads key/value detail text', () => {
    expect(parseKeyValueText('Sport(402) Activity Details\n\nWorkout Time: 49:26\nTraining Load: 45')).toEqual({
      'Workout Time': '49:26',
      'Training Load': '45',
    });
  });

  it('reads clearly labeled daily numbers and keeps all fields as text', () => {
    const { records, warnings } = parseDailyFields('Daily Health\n\n2026-12-15\nSteps: 8,412\nCalories: 2,210 kcal\nStress: 32 (Low)');
    expect(warnings).toEqual([]);
    expect(records[0]).toEqual({
      date: '2026-12-15',
      fields: { Steps: '8,412', Calories: '2,210 kcal', Stress: '32 (Low)' },
      steps: 8412,
      calories: 2210,
      stress: 32,
    });
  });

  it('reads stress from "date: value" lines', () => {
    const { records } = parseDailyFields('2026-12-15: 28 (Low)', { valueIsStress: true });
    expect(records[0]).toMatchObject({ stress: 28, fields: { value: '28 (Low)' } });
    // Without that hint a bare number isn't assumed to be stress.
    expect(parseDailyFields('2026-12-15: 28 (Low)').records[0].stress).toBeNull();
  });

  it('warns when there are no dated entries', () => {
    expect(parseDailyFields('Something unexpected').warnings[0].raw).toBe('Something unexpected');
  });
});
