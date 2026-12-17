import { describe, expect, it } from 'vitest';
import { latestRawReport } from '../coros/rawReport';
import type { CorosRaw } from '../db';

const row = (id: number, tool: string, rawText: string, args: Record<string, unknown> = {}, isError = false): CorosRaw => ({
  id, tool, args, rawText, isError, fetchedAt: `2026-12-17T08:0${id}:00-07:00`,
});

describe('latest raw replies report', () => {
  it('keeps the newest good reply per tool (EvoLab per section), skips errors and per-workout tools', () => {
    const text = latestRawReport([
      row(1, 'queryDailyHealthData', 'old daily', { days: 7 }),
      row(2, 'queryDailyHealthData', 'new daily', { days: 7 }),
      row(3, 'queryDailyHealthData', 'broken', { days: 7 }, true),
      row(4, 'queryEvoLab', 'recovery text', { section: 'recovery' }),
      row(5, 'queryEvoLab', 'load text', { section: 'trainingLoad', days: 90 }),
      row(6, 'queryActivityLapData', '{"lapGroups":[]}', { labelId: '1' }),
      row(7, 'querySportRecords', 'records'),
    ]);
    expect(text).toContain('=== queryDailyHealthData (days=7) · 2026-12-17T08:02:00-07:00 ===\nnew daily');
    expect(text).not.toContain('old daily');
    expect(text).not.toContain('broken');
    expect(text).toContain('=== queryEvoLab (section=recovery)');
    expect(text).toContain('=== queryEvoLab (section=trainingLoad, days=90)');
    expect(text).not.toContain('lapGroups');
    expect(text).not.toContain('records');
  });

  it('says so when nothing is stored', () => {
    expect(latestRawReport([row(1, 'queryEvoLab', 'x', {}, true)])).toBe('No COROS replies stored yet. Sync first.');
  });
});
