import { describe, expect, it } from 'vitest';
import { dedupeKey, parsePayload, parseValue } from '../parser';

function ok(text: string) {
  const r = parsePayload(text);
  if (!r.ok) throw new Error('expected ok, got: ' + r.error);
  return r;
}

describe('parsePayload', () => {
  it('parses a basic payload', () => {
    const r = ok(
      'HSYNC1\n' +
        'weight|2026-12-15T06:42:00-07:00||182.4|lb|Withings\n' +
        'sleep|2026-12-14T23:00:00-07:00|2026-12-15T01:00:00-07:00|Core||Apple Watch',
    );
    expect(r.lineCount).toBe(2);
    expect(r.badLines).toEqual([]);
    expect(r.samples[0]).toEqual({
      type: 'weight',
      start: '2026-12-15T06:42:00-07:00',
      end: null,
      value: 182.4,
      unit: 'lb',
      source: 'Withings',
      extra: [],
    });
    expect(r.samples[1].value).toBe('Core');
    expect(r.samples[1].unit).toBe('');
  });

  it('rejects a payload whose first line is not HSYNC1', () => {
    const r = parsePayload('hello world\nweight|2026-12-15|||lb|x');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/HSYNC1/);
  });

  it('rejects empty text', () => {
    const r = parsePayload('   \n\n ');
    expect(r.ok).toBe(false);
  });

  it('handles CRLF, CR, blank lines, spaces and a BOM', () => {
    const r = ok(
      '﻿  HSYNC1  \r\n\r\n rhr | 2026-12-15T07:00:00-07:00 |  | 52 | bpm | Apple Watch \r' +
        'hrv|2026-12-15T07:00:00-07:00||41.5|ms|Apple Watch\n\n',
    );
    expect(r.lineCount).toBe(2);
    expect(r.samples.map((s) => s.type)).toEqual(['rhr', 'hrv']);
    expect(r.samples[0].value).toBe(52);
    expect(r.samples[0].source).toBe('Apple Watch');
  });

  it('keeps fields beyond 6 in extra', () => {
    const r = ok('HSYNC1\nworkout|2026-12-15T06:00:00Z|2026-12-15T06:30:00Z|30|min|Watch|Running| 3.1 ');
    expect(r.samples[0].extra).toEqual(['Running', '3.1']);
  });

  it('lowercases the type', () => {
    expect(ok('HSYNC1\nWeight|2026-12-15|||lb|Scale').samples[0].type).toBe('weight');
  });

  it('lists bad lines with reasons without failing the import', () => {
    const r = ok(
      'HSYNC1\n' +
        'weight|2026-12-15T06:42:00-07:00||182|lb|Scale\n' +
        'too|few|fields\n' +
        'two words|2026-12-15|||x|y\n' +
        'rhr|yesterday||50|bpm|Watch\n' +
        'rhr|2026-12-15T07:00:00Z|nope|50|bpm|Watch\n' +
        'sleep|2026-12-15T07:00:00Z|2026-12-15T06:00:00Z|Core||Watch\n' +
        'rhr||||bpm|Watch\n',
    );
    expect(r.samples).toHaveLength(1);
    expect(r.lineCount).toBe(7);
    expect(r.badLines.map((b) => b.lineNumber)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(r.badLines[0].reason).toMatch(/6 fields/);
    expect(r.badLines[1].reason).toMatch(/single word/);
    expect(r.badLines[2].reason).toMatch(/Start/);
    expect(r.badLines[3].reason).toMatch(/End/);
    expect(r.badLines[4].reason).toMatch(/before start/);
    expect(r.badLines[5].reason).toMatch(/Missing start/);
  });

  it('keeps rows with a blank source and stores the source as "unknown"', () => {
    const r = ok('HSYNC1\nrhr|2026-12-15T07:00:00Z||50|bpm|\nhrv|2026-12-15T07:00:00Z||41|ms|   |extra');
    expect(r.badLines).toEqual([]);
    expect(r.samples.map((s) => s.source)).toEqual(['unknown', 'unknown']);
    expect(r.samples[1].extra).toEqual(['extra']);
    expect(dedupeKey(r.samples[0])).toBe('rhr|2026-12-15T07:00:00Z||50|unknown');
  });

  it('accepts offsets without a colon and fractional seconds', () => {
    const r = ok('HSYNC1\nrhr|2026-12-15T07:00:00.123-0700||50|bpm|Watch');
    expect(r.badLines).toEqual([]);
  });
});

describe('parseValue', () => {
  it('stores numbers as numbers', () => {
    expect(parseValue('42')).toBe(42);
    expect(parseValue('-1.5')).toBe(-1.5);
    expect(parseValue('.5')).toBe(0.5);
  });
  it('keeps text as text and blank as null', () => {
    expect(parseValue('In Bed')).toBe('In Bed');
    expect(parseValue('1,234')).toBe('1,234');
    expect(parseValue('')).toBeNull();
  });
});

describe('dedupeKey', () => {
  it('is type|start|end|value|source', () => {
    expect(
      dedupeKey({ type: 'sleep', start: 'a', end: 'b', value: 'Core', source: 'Watch' }),
    ).toBe('sleep|a|b|Core|Watch');
    expect(dedupeKey({ type: 'weight', start: 'a', end: null, value: 182, source: 'S' })).toBe(
      'weight|a||182|S',
    );
  });
  it('treats 60 and 60.0 as the same value', () => {
    const a = ok('HSYNC1\nrhr|2026-12-15||60|bpm|W').samples[0];
    const b = ok('HSYNC1\nrhr|2026-12-15||60.0|bpm|W').samples[0];
    expect(dedupeKey(a)).toBe(dedupeKey(b));
  });
});
