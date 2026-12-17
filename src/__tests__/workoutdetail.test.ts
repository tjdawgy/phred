// The owner's real walk (Dec 14 2026): activity summary and lap data.
import { describe, expect, it } from 'vitest';
import { parseKeyValueText, parseStrengthLaps } from '../coros/parsers';
import { STRENGTH_LAPS } from './fixtures';
import { SHOWN_ABOVE, lapCell, lapHeading, lapPaceMinPerMile, parseLapTable, readPacePerKm, strengthGroupText, strengthSetText, summaryRows } from '../training/detail';

const WALK_SUMMARY = `🚶 Walk Activity Details
========================================

Workout Time: 43:33
Distance: 2.85 km
Average Pace: 15:18 /km
Moving Average Pace: 11:01 /km
Steps: 3963
Average Heart Rate: 127 bpm
Average Cadence: 100 spm
Elevation Gain: 37 m
Calories: 377 kcal
Training Load: 40`;

const WALK_LAPS = `{"source":"activityDetail","labelId":"482471867750318183","sportType":900,"mode":31,"subMode":1,"columns":[{"name":"lapIndex","label":"Lap"},{"name":"distance","label":"Distance"},{"name":"totalCadence","label":"Steps"},{"name":"time","label":"Time"},{"name":"totalLength","label":"Total Time"},{"name":"avgPace","label":"Avg. Pace"},{"name":"avgHr","label":"Avg. HR"},{"name":"avgCadence","label":"Avg. Cadence"},{"name":"avgStrideLength","label":"Avg. Stride Length"},{"name":"bodyTemperature","label":"Body Temperature"}],"lapGroups":[{"type":2,"fastLapIndexList":[],"laps":[{"lapIndex":1,"distance":100000,"totalCadence":1356,"time":693.12,"totalLength":693.12,"avgPace":693.0,"avgHr":123,"avgCadence":129,"avgStrideLength":67,"mode":0},{"lapIndex":2,"distance":100000,"totalCadence":1322,"time":739.00,"totalLength":1432.12,"avgPace":739.0,"avgHr":137,"avgCadence":119,"avgStrideLength":68,"mode":0},{"lapIndex":3,"distance":84520,"totalCadence":1285,"time":1181.03,"totalLength":2613.15,"avgPace":1397.0,"avgHr":123,"avgCadence":71,"avgStrideLength":60,"mode":0}]},{"type":-1,"lapDistance":3963,"fastLapIndexList":[],"laps":[{"lapIndex":1,"distance":284520,"totalCadence":3963,"time":2613.16,"totalLength":2613.16,"avgPace":918.0,"avgHr":127,"avgCadence":100,"avgStrideLength":65}]}],"sportDataDetails":[]}`;

describe('activity summary (walk)', () => {
  const fields = parseKeyValueText(WALK_SUMMARY);

  it('converts every field to US units', () => {
    expect(summaryRows(fields)).toEqual([
      { label: 'Workout time', value: '43:33' },
      { label: 'Distance', value: '1.77 mi' },
      { label: 'Avg pace', value: '24:37 /mi' },
      { label: 'Moving pace', value: '17:44 /mi' },
      { label: 'Steps', value: '3,963' },
      { label: 'Avg HR', value: '127 bpm' },
      { label: 'Avg cadence', value: '100 spm' },
      { label: 'Elevation gain', value: '121 ft' },
      { label: 'Calories (estimate)', value: '377 kcal' },
      { label: 'Training load', value: '40' },
    ]);
  });

  it('leaves out what the top card shows', () => {
    expect(summaryRows(fields, { skip: SHOWN_ABOVE }).map((r) => r.label)).toEqual(['Avg pace', 'Moving pace', 'Steps', 'Avg cadence', 'Elevation gain', 'Training load']);
  });

  it('shows unknown fields and unreadable values as sent, never guessed', () => {
    expect(summaryRows({ 'Average Power': '180 W', 'Elevation Gain': 'lots' })).toEqual([
      { label: 'Average Power', value: '180 W', asSent: true },
      { label: 'Elevation gain', value: 'lots', asSent: true },
    ]);
  });

  it('marks strength heart rate as low trust (D23)', () => {
    expect(summaryRows({ 'Average Heart Rate': '123 bpm' }, { strength: true })[0].label).toBe('Avg HR (low trust while lifting)');
  });

  it('reads paces', () => {
    expect(readPacePerKm('15:18 /km')).toBe(918);
    expect(readPacePerKm('1:02:03 /km')).toBe(3723);
    expect(readPacePerKm('fast')).toBeNull();
  });
});

describe('lap data (walk)', () => {
  const t = parseLapTable(WALK_LAPS)!;

  it('reads the watch laps and the total, dropping columns with no values', () => {
    expect(t.laps.map((l) => l.index)).toEqual([1, 2, 3]);
    expect(t.total?.values.distance).toBe(284520);
    expect(t.columns.map((c) => c.name)).toEqual(['distance', 'totalCadence', 'time', 'totalLength', 'avgPace', 'avgHr', 'avgCadence', 'avgStrideLength']);
  });

  it('uses the units the summary confirms (distance in cm, pace in s/km)', () => {
    // 284520 cm = 2.85 km, the summary's distance; 918 s/km = its 15:18 /km pace.
    expect(lapCell('distance', t.total!.values.distance)).toBe('1.77 mi');
    expect(lapCell('avgPace', t.total!.values.avgPace)).toBe('24:37 /mi');
    expect(lapCell('distance', 100000)).toBe('0.62 mi');
    expect(lapCell('time', 693.12)).toBe('11:33');
    expect(lapCell('avgHr', 123)).toBe('123 bpm');
    expect(lapCell('avgStrideLength', 67)).toBe('26.4 in');
    expect(lapCell('totalCadence', 3963)).toBe('3,963');
    expect(lapCell('somethingNew', 4.5)).toBe('4.5');
  });

  it('headings and the pace chart values', () => {
    expect(t.columns.map(lapHeading)).toEqual(['Distance', 'Steps', 'Time', 'Elapsed', 'Avg pace', 'Avg HR', 'Avg cadence', 'Stride']);
    expect(lapPaceMinPerMile(t.laps[0])).toBeCloseTo(18.59, 2);
  });

  it('returns null for anything that is not a lap table (strength laps, bad text)', () => {
    expect(parseLapTable('not json')).toBeNull();
    expect(parseLapTable('{"lapGroups":[{"laps":[]}]}')).toBeNull();
    expect(parseLapTable(null)).toBeNull();
  });
});

describe('strength (the real Dec 14 workout)', () => {
  const STRENGTH_SUMMARY = `🏋️ Strength Activity Details
========================================

Workout Time: 49:26
Total Time: 49:26
Sets: 14
Average Heart Rate: 123 bpm
Calories: 202 kcal
Training Load: 37
Aerobic TE: 2.1
Anaerobic TE: 0.0
Training Focus: Base`;

  it('shows every summary field, leaving out what the top card and the Sets section show', () => {
    expect(summaryRows(parseKeyValueText(STRENGTH_SUMMARY), { skip: SHOWN_ABOVE, strength: true })).toEqual([
      { label: 'Training load', value: '37' },
      { label: 'Aerobic training effect', value: '2.1' },
      { label: 'Anaerobic training effect', value: '0.0' },
      { label: 'Training focus', value: 'Base' },
    ]);
  });

  it('keeps Total time when it differs from the workout time', () => {
    expect(summaryRows({ 'Workout Time': '40:00', 'Total Time': '45:10' }).map((r) => r.value)).toEqual(['40:00', '45:10']);
  });

  it('words sets and groups', () => {
    const { summary } = parseStrengthLaps(JSON.stringify(STRENGTH_LAPS));
    expect(strengthGroupText(summary!.groups![0])).toBe('Legs/Hips · 4 sets · 17 reps · work 2:48 · rest 5:27');
    expect(strengthGroupText(summary!.groups![2])).toBe('Legs/Hips · 1 set · reps not counted · work 0:50 · rest 0:35');
    expect(strengthSetText(1, summary!.sets[0])).toBe('Set 1: 7 reps · 0:29 · avg 98 bpm · max 100 · rest 1:13');
    expect(strengthSetText(3, summary!.sets[2])).toBe('Set 3: reps not counted · 0:38 · avg 102 bpm · max 104 · rest 1:55');
  });
});
