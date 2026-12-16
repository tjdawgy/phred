// Formats seen in the first real sync (Dec 2026).
import { describe, expect, it } from 'vitest';
import { HRV_TIME_SERIES_OMITTED, extractText, parseSleepHrv, parseSleepOverview, stripHrvTimeSeries } from '../coros/parsers';
import { groupWarnings, warningsToText } from '../coros/warnings';
import { hasSleep } from '../util/display';
import { isoWithOffset, localToIso } from '../util/time';
import type { SleepNight } from '../db';

import { HRV_TWO_SECTIONS } from './fixtures';

const asToolResult = (text: string) => ({ content: [{ type: 'text', text: JSON.stringify(text) }] });



describe('querySleepHrv: two sections', () => {
  it('reads only the Assessment section, with no warnings', () => {
    const r = parseSleepHrv(extractText(asToolResult(HRV_TWO_SECTIONS)));
    expect(r.warnings).toEqual([]);
    expect(r.records).toEqual([{ date: '2026-12-15', hrvAvg: 27, hrvStatus: 'Below', hrvLow: 33, hrvHigh: 43, hrvBaseline: 38 }]);
    expect(r.noData).toEqual(['2026-12-13', '2026-12-12']);
  });

  it('never keeps the time series', () => {
    const kept = stripHrvTimeSeries(JSON.stringify(HRV_TWO_SECTIONS));
    expect(kept).not.toMatch(/timestamp=|Time Series/);
    expect(kept).toContain('HRV Avg: 27 ms');
    expect(kept.endsWith(HRV_TIME_SERIES_OMITTED)).toBe(true);
    expect(stripHrvTimeSeries('2026-12-15:\n  No data')).toBe('2026-12-15:\n  No data'); // nothing to strip
  });
});

describe('querySleepHrv: no-data formats', () => {
  it('treats "  No data" on the next line as no data', () => {
    expect(parseSleepHrv('2026-09-17:\n  No data')).toEqual({ records: [], warnings: [], noData: ['2026-09-17'] });
  });
  it('treats "no official sleep HRV value…" as no data', () => {
    const r = parseSleepHrv('2026-12-12: no official sleep HRV value for this day; raw HRV points omitted.');
    expect(r).toEqual({ records: [], warnings: [], noData: ['2026-12-12'] });
  });
});

describe('querySleepOverview: not available yet', () => {
  it('is no data, not a warning', () => {
    const r = parseSleepOverview('Sleep Overview\n\n2026-10-17\nSleep detail for this day is not available yet.');
    expect(r).toEqual({ records: [], warnings: [], noData: ['2026-10-17'] });
  });
  it('still reads real nights next to it', () => {
    const r = parseSleepOverview('2026-12-15\nSleep detail for this day is not available yet.\n\n2026-12-14\nSleep Score: 80');
    expect(r.noData).toEqual(['2026-12-15']);
    expect(r.records.map((n) => [n.date, n.sleepScore])).toEqual([['2026-12-14', 80]]);
  });
});

describe('display', () => {
  const night = (p: Partial<SleepNight>) => ({ date: '2026-12-15', sleepScore: 75, asleepMin: 461, ...p }) as SleepNight;
  it('shows "—" for score 0, no-data nights and missing nights', () => {
    expect(hasSleep(night({}))).toBe(true);
    expect(hasSleep(night({ sleepScore: 0 }))).toBe(false);
    expect(hasSleep(night({ sleepScore: 0, asleepMin: 0 }))).toBe(false);
    expect(hasSleep(night({ noData: true, sleepScore: null, asleepMin: null }))).toBe(false);
    expect(hasSleep(undefined)).toBe(false);
    expect(hasSleep(night({ sleepScore: null }))).toBe(true); // time asleep but no score
  });
});

describe('time zones (tests run in America/Denver)', () => {
  it('uses the offset for that date, so daylight saving is right', () => {
    expect(localToIso('2026-09-15T23:25')).toBe('2026-09-15T23:25:00-06:00'); // MDT, COROS timezone=-24
    expect(localToIso('2026-12-14T23:25')).toBe('2026-12-14T23:25:00-07:00'); // MST, COROS timezone=-28
    expect(localToIso('nonsense')).toBeNull();
  });
  it('workout timestamps get their own date\'s offset', () => {
    expect(isoWithOffset(new Date(1789500000 * 1000))).toMatch(/-06:00$/); // Sept 2026
    expect(isoWithOffset(new Date(1797290027 * 1000))).toMatch(/-07:00$/); // Dec 2026
  });
});

describe('warnings box', () => {
  const ws = [
    { tool: 'querySleepHrv', date: '2026-12-01', reason: "Couldn't read this HRV entry", raw: 'a' },
    { tool: 'querySleepHrv', date: '2026-12-02', reason: "Couldn't read this HRV entry", raw: 'b' },
    { tool: 'querySleepOverview', date: '2026-12-02', reason: 'Couldn\'t read "Sleep Score"', raw: 'Sleep Score: x' },
  ];
  it('groups identical types with a count', () => {
    expect(groupWarnings(ws).map((g) => [g.label, g.count])).toEqual([
      ["HRV: Couldn't read this HRV entry", 2],
      ['Sleep: Couldn\'t read "Sleep Score"', 1],
    ]);
  });
  it('makes copyable text with every warning', () => {
    const t = warningsToText(ws);
    expect(t).toContain('Phred sync warnings (3)');
    expect(t).toContain("== HRV: Couldn't read this HRV entry ×2 (querySleepHrv)");
    expect(t).toContain('-- 2026-12-02\nSleep Score: x');
  });
});
