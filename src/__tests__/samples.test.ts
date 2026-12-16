import { describe, expect, it } from 'vitest';
import { daysAgo, findActivities, isStrength, pickArgs, yyyymmdd } from '../coros/samples';

describe('COROS sample helpers', () => {
  it('formats dates as yyyyMMdd', () => {
    expect(yyyymmdd(new Date(2026, 0, 5))).toBe('20260105');
    expect(yyyymmdd(daysAgo(30, new Date(2026, 11, 16)))).toBe('20261116');
  });

  it('only passes arguments the tool accepts', () => {
    const tool = { name: 't', inputSchema: { properties: { days: {}, limit: {} } } };
    expect(pickArgs(tool, { days: 7, startDate: 'x', limit: 5 })).toEqual({ days: 7, limit: 5 });
    expect(pickArgs(undefined, { days: 7 })).toEqual({ days: 7 });
  });

  it('finds activities in structured content', () => {
    const result = {
      content: [{ type: 'text', text: 'Sport Records' }],
      structuredContent: { records: [{ labelId: '111', sportType: 100 }, { labelId: 222, sportType: '402', name: 'Strength' }] },
    };
    const found = findActivities(result);
    expect(found.map((a) => [a.labelId, a.sportType])).toEqual([
      ['111', 100],
      ['222', 402],
    ]);
    expect(isStrength(found[1])).toBe(true);
    expect(isStrength(found[0])).toBe(false);
  });

  it('finds activities in JSON text and plain text', () => {
    const json = { content: [{ type: 'text', text: '[{"labelId":"9","sportType":200}]' }] };
    expect(findActivities(json)[0]).toMatchObject({ labelId: '9', sportType: 200 });
    const text = {
      content: [
        {
          type: 'text',
          text: 'Sport Records\n\n1. Sport(100) — 2026-10-03\n   labelId: abc1\n2. Strength Sport(402) — 2026-10-04\n   labelId: abc2',
        },
      ],
    };
    const found = findActivities(text);
    expect(found.map((a) => [a.labelId, a.sportType])).toEqual([
      ['abc1', 100],
      ['abc2', 402],
    ]);
    expect(isStrength(found[1])).toBe(true);
  });
});
